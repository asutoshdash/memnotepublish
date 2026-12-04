// The private launcher carries the enrollment secret only in the fragment. Remove it
// before rendering or making requests, including when a malformed launch is opened.
function consumeFragment(): string | undefined {
  if (!location.hash.startsWith('#memnote-pair=')) return;
  const value = location.hash.slice('#memnote-pair='.length);
  history.replaceState(history.state, '', location.pathname + location.search);
  return value;
}
let launchSecret = consumeFragment();
const pairingChanges = typeof BroadcastChannel === 'function' ? new BroadcastChannel('memnote-dashboard-pairing') : null;

// Broadcast only after the IndexedDB transaction commits. Each waiting tab
// must still prove possession of the stored key to obtain its own session.
export function watchForPairing(reconnect: () => void): () => void {
  const changed = (event: MessageEvent) => { if (event.data === 'paired') reconnect(); };
  const restored = (event: PageTransitionEvent) => { if (event.persisted) reconnect(); };
  const visible = () => { if (document.visibilityState === 'visible') reconnect(); };
  pairingChanges?.addEventListener('message', changed);
  window.addEventListener('pageshow', restored);
  if (!pairingChanges) document.addEventListener('visibilitychange', visible);
  return () => {
    pairingChanges?.removeEventListener('message', changed);
    window.removeEventListener('pageshow', restored);
    document.removeEventListener('visibilitychange', visible);
  };
}

function keyStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('memnote-dashboard-pairing', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction('keys', mode);
      let request: IDBRequest<T>;
      try { request = action(transaction.objectStore('keys')); }
      catch (error) { db.close(); reject(error); return; }
      transaction.oncomplete = () => { db.close(); resolve(request.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

async function pairingRequest(path: string, body: object) {
  const response = await fetch('/v1/dashboard/' + path, {
    method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Memnote-Request': '1' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  if (path === 'enroll' && response.status === 409) throw new Error('A Windows confirmation was requested recently. Wait a moment and try again.');
  if (!response.ok) throw new Error('Could not reconnect. Open the private dashboard launcher or select a credential file.');
  return response.json();
}

export async function rememberedConnection(): Promise<string | undefined> {
  const initial = launchSecret;
  launchSecret = undefined;
  return openPairing(initial);
}

export async function enrollWithWindows(showCode: (code: string) => void): Promise<string> {
  const { id, code } = await pairingRequest('enroll', {});
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(id) ||
      typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new Error('Invalid Windows confirmation response.');
  showCode(code);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 800));
    const result = await pairingRequest('enroll-status', { id });
    if (result.state === 'pending') continue;
    if (result.state === 'denied') throw new Error('Windows declined the connection. You can try again or select a credential file.');
    if (result.state === 'expired') break;
    if (result.state !== 'approved' || typeof result.enrollmentKey !== 'string') {
      throw new Error('Invalid Windows confirmation response.');
    }
    const session = await openPairing(result.enrollmentKey);
    if (!session) throw new Error('Could not connect the confirmed browser.');
    return session;
  }
  throw new Error('Windows confirmation expired. Try connecting again.');
}

async function openPairing(initial: string | undefined): Promise<string | undefined> {
  let key: CryptoKey | undefined;
  if (initial !== undefined) {
    if (!/^[0-9a-f]{64}$/i.test(initial)) throw new Error('Invalid dashboard launcher key.');
    const bytes = Uint8Array.from(initial.match(/../g)!, pair => parseInt(pair, 16));
    try { key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); }
    finally { bytes.fill(0); }
  } else {
    // Manual connections still work when a browser disallows persistent storage.
    key = await keyStore<CryptoKey | undefined>('readonly', store => store.get('launcher')).catch(() => undefined);
  }
  if (!key) return;
  const { nonce } = await pairingRequest('challenge', {});
  if (typeof nonce !== 'string' || !nonce.length || nonce.length > 256) throw new Error('Invalid dashboard challenge.');
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(nonce));
  const proof = Array.from(new Uint8Array(signature), octet => octet.toString(16).padStart(2, '0')).join('');
  const { token } = await pairingRequest('connect', { nonce, proof });
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(token)) throw new Error('Invalid dashboard session.');
  // Preserve a working stored pairing if someone opens an invalid launcher.
  if (initial !== undefined) {
    await keyStore('readwrite', store => store.put(key, 'launcher'));
    pairingChanges?.postMessage('paired');
  }
  return token;
}

export function forgetConnection(): Promise<undefined> {
  return keyStore('readwrite', store => store.delete('launcher'));
}
