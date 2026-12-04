import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const lifetimeMs = 90_000;
const minimumIntervalMs = 30_000;

// The GUI-side timer also closes the dialog if the WSL interop process disconnects.
const dialogScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Connect browser to Memnote'
$form.ClientSize = New-Object System.Drawing.Size(440,170)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$label = New-Object System.Windows.Forms.Label
$label.SetBounds(16,16,405,58)
$label.Text = 'Enter the six-digit code shown in your Memnote browser tab to give that browser reviewer access to your local workspace. Cancel if you did not request this.'
$inputBox = New-Object System.Windows.Forms.TextBox
$inputBox.SetBounds(16,80,150,24)
$inputBox.MaxLength = 6
$allow = New-Object System.Windows.Forms.Button
$allow.Text = 'Connect'
$allow.SetBounds(235,120,90,30)
$allow.DialogResult = [System.Windows.Forms.DialogResult]::OK
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'
$cancel.SetBounds(333,120,90,30)
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.Controls.AddRange(@($label,$inputBox,$allow,$cancel))
$form.AcceptButton = $allow
$form.CancelButton = $cancel
$form.Add_Shown({ $form.Activate(); [void]$inputBox.Focus() })
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 90000
$timer.Add_Tick({ $timer.Stop(); $form.Close() })
try {
  $timer.Start()
  if ($form.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($inputBox.Text)
  }
} finally { $timer.Dispose(); $form.Dispose() }
`;
async function windowsPrompt(signal: AbortSignal): Promise<string> {
  const { stdout } = await execute('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(dialogScript, 'utf16le').toString('base64'),
  ], { signal, windowsHide: true, timeout: lifetimeMs, maxBuffer: 8_192 });
  return stdout;
}

type Attempt = {
  id: string; code: string; state: 'pending' | 'approved' | 'denied';
  controller: AbortController; expires: number; timer: NodeJS.Timeout;
};
type PollResult = { state: 'pending' | 'denied' | 'expired' } | { state: 'approved'; enrollmentKey: string };

export class WindowsEnrollment {
  readonly #key: Buffer;
  readonly #prompt: (signal: AbortSignal) => Promise<string>;
  #attempt: Attempt | undefined;
  #nextAllowed = 0;
  #closed = false;

  constructor(key: Buffer, prompt = windowsPrompt) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Invalid enrollment configuration');
    this.#key = Buffer.from(key);
    this.#prompt = prompt;
  }

  begin(): { id: string; code: string } {
    const now = Date.now();
    if (this.#attempt && this.#attempt.expires <= now) this.#discard();
    if (this.#closed || now < this.#nextAllowed || (this.#attempt && this.#attempt.state !== 'denied')) {
      throw new Error('Browser confirmation is temporarily unavailable');
    }
    this.#discard();
    const id = randomBytes(32).toString('base64url');
    const code = randomInt(1_000_000).toString().padStart(6, '0');
    const timer = setTimeout(() => this.#discard(), lifetimeMs);
    timer.unref();
    const attempt: Attempt = {
      id, code, timer, state: 'pending', controller: new AbortController(), expires: now + lifetimeMs,
    };
    this.#attempt = attempt;
    this.#nextAllowed = now + minimumIntervalMs;
    void this.#confirm(attempt);
    return { id, code };
  }

  async #confirm(attempt: Attempt) {
    try {
      const response = await this.#prompt(attempt.controller.signal);
      if (this.#attempt === attempt) attempt.state = response === attempt.code ? 'approved' : 'denied';
    } catch {
      if (this.#attempt === attempt) attempt.state = 'denied';
    }
  }

  poll(id: string): PollResult {
    const current = this.#attempt;
    if (!current || current.id !== id) return { state: 'expired' };
    if (current.expires <= Date.now()) {
      this.#discard();
      return { state: 'expired' };
    }
    if (current.state !== 'approved') return { state: current.state };
    this.#discard();
    return { state: 'approved', enrollmentKey: this.#key.toString('hex') };
  }

  #discard() {
    const old = this.#attempt;
    this.#attempt = undefined;
    if (old) {
      clearTimeout(old.timer);
      old.controller.abort();
    }
  }

  close() {
    this.#closed = true;
    this.#discard();
    this.#key.fill(0);
  }
}
