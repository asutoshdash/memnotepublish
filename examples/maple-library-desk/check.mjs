import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function checkRenewal(loan) {
  if (!isRecord(loan) || !hasText(loan.readerId) || !hasText(loan.bookTitle)) {
    throw new TypeError('A loan requires a readerId and bookTitle.');
  }
  if (!Number.isSafeInteger(loan.renewalsRemaining) || loan.renewalsRemaining < 0) {
    throw new TypeError('renewalsRemaining must be a nonnegative integer.');
  }
  if (!Array.isArray(loan.holds)) throw new TypeError('holds must be an array.');
  let anotherReaderIsWaiting = false;
  for (const hold of loan.holds) {
    if (!isRecord(hold) || !hasText(hold.readerId) || !['active', 'cancelled'].includes(hold.status)) {
      throw new TypeError('Each hold requires a readerId and an active or cancelled status.');
    }
    if (hold.readerId !== loan.readerId && hold.status === 'active') anotherReaderIsWaiting = true;
  }
  if (anotherReaderIsWaiting) return { decision: 'decline', reason: 'active_hold' };
  if (loan.renewalsRemaining === 0) return { decision: 'decline', reason: 'renewal_limit' };
  return { decision: 'renew', reason: 'eligible' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node check.mjs CASE_FILE');
    const record = JSON.parse(await readFile(process.argv[2], 'utf8'));
    if (!isRecord(record) || !hasText(record.question)) throw new TypeError('A case requires a reader question.');
    console.log(JSON.stringify(checkRenewal(record.loan)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
