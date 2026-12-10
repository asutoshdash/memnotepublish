import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkRenewal } from './check.mjs';

const loan = { readerId: 'reader-elm', bookTitle: 'The Winter Orchard', renewalsRemaining: 1, holds: [] };
const otherActive = { readerId: 'reader-oak', status: 'active' };
const otherCancelled = { readerId: 'reader-ash', status: 'cancelled' };
const ownActive = { readerId: loan.readerId, status: 'active' };
const eligible = { decision: 'renew', reason: 'eligible' };
const activeHold = { decision: 'decline', reason: 'active_hold' };
const renewalLimit = { decision: 'decline', reason: 'renewal_limit' };

for (const [file, expected] of [
  ['cancelled-hold.json', eligible],
  ['active-hold.json', activeHold],
  ['renewal-limit.json', renewalLimit],
]) {
  test('checks the development case ' + file, () => {
    const record = JSON.parse(readFileSync(new URL('./cases/' + file, import.meta.url), 'utf8'));
    assert.deepEqual(Object.keys(record).sort(), ['loan', 'question']);
    assert.equal(typeof record.question, 'string');
    assert.deepEqual(checkRenewal(record.loan), expected);
  });
}

test('reports a waiting reader first, even when all renewals have been used', () => {
  assert.deepEqual(checkRenewal({ ...loan, renewalsRemaining: 0, holds: [otherActive] }), activeHold);
});

test('checks the remaining allowance when holds are absent or belong to the borrower', () => {
  assert.deepEqual(checkRenewal(loan), eligible);
  assert.deepEqual(checkRenewal({ ...loan, holds: [ownActive] }), eligible);
  assert.deepEqual(checkRenewal({ ...loan, holds: [ownActive], renewalsRemaining: 0 }), renewalLimit);
});

test('checks all holds regardless of their order', () => {
  const mixed = [ownActive, otherCancelled, otherActive];
  assert.deepEqual(checkRenewal({ ...loan, holds: mixed }), activeHold);
  assert.deepEqual(checkRenewal({ ...loan, holds: mixed.toReversed() }), activeHold);
  assert.deepEqual(checkRenewal({ ...loan, holds: [ownActive, otherCancelled] }), eligible);
});

test('rejects malformed loans and hold records, even after a valid blocking hold', () => {
  for (const invalid of [
    null, {}, { ...loan, readerId: ' ' }, { ...loan, bookTitle: '' },
    { ...loan, renewalsRemaining: -1 }, { ...loan, renewalsRemaining: 0.5 },
    { ...loan, renewalsRemaining: '1' }, { ...loan, holds: {} },
    { ...loan, holds: [otherActive, null] }, { ...loan, holds: [{ readerId: '', status: 'active' }] },
    { ...loan, holds: [{ readerId: 'reader-ash', status: 'pending' }] },
  ]) assert.throws(() => checkRenewal(invalid), TypeError);
});
