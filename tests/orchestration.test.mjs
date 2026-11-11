import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateBoard, readyTasks, taskPacket, pathsOverlap } from '../scripts/orchestration.mjs';
const original = JSON.parse(readFileSync(new URL('./fixtures/initial-board.json', import.meta.url), 'utf8'));
const fresh = () => {
  const board = structuredClone(original);
  for (const task of board.tasks) Object.assign(task, { status: 'todo', owner: null, attempt: 0, evidence: [] });
  return board;
};
const done = (board, id) => Object.assign(board.tasks.find(t => t.id === id), { status: 'done', verified_revision: 'a'.repeat(40), evidence: ['Fixture validation result, not actual product evidence.'] });
const running = (board, id) => Object.assign(board.tasks.find(t => t.id === id), { status: 'running', owner: `fixture-${id}`, attempt: 1, base_revision: 'a'.repeat(40), workspace: '/tmp/fixture', started_at: '2026-11-11T00:00:00Z' });

test('initial graph validates and exposes only foundation', () => {
  const board = fresh();
  assert.deepEqual(validateBoard(board), []);
  assert.deepEqual(readyTasks(board).map(t => t.id), ['W00']);
});
test('foundation completion releases three independent implementation tasks', () => {
  const board = fresh(); done(board, 'W00');
  assert.deepEqual(validateBoard(board), []);
  assert.deepEqual(readyTasks(board).map(t => t.id), ['W01', 'W02', 'W03']);
});
test('rejects dependency cycles and unknown references', () => {
  const board = fresh(); board.tasks[0].depends_on = ['W02', 'W99'];
  const errors = validateBoard(board).join('\n');
  assert.match(errors, /cycle/); assert.match(errors, /missing dependency/);
});
test('completion needs an exact revision and evidence', () => {
  const board = fresh(); board.tasks[0].status = 'done';
  assert.match(validateBoard(board).join('\n'), /done requires/);
});
test('running work must have satisfied dependencies and dispatch metadata', () => {
  const board = fresh(); running(board, 'W01');
  assert.match(validateBoard(board).join('\n'), /dependency W00 is not done/);
  board.tasks[1].owner = null;
  assert.match(validateBoard(board).join('\n'), /owner required/);
});
test('review keeps path ownership until root integrates', () => {
  const board = fresh(); done(board, 'W00'); running(board, 'W01');
  board.tasks[1].status = 'review'; board.tasks[2].allowed_paths = ['src/storage/'];
  assert.equal(readyTasks(board).some(t => t.id === 'W02'), false);
  running(board, 'W02');
  assert.match(validateBoard(board).join('\n'), /ownership conflict/);
});
test('worker slots cap dispatch', () => {
  const board = fresh(); done(board, 'W00'); board.max_workers = 1; running(board, 'W01');
  assert.deepEqual(readyTasks(board), []);
  running(board, 'W02');
  assert.match(validateBoard(board).join('\n'), /count exceeds/);
});
test('specialists cannot claim shared contracts or escaping paths', () => {
  const board = fresh(); board.tasks[1].allowed_paths = ['src/contracts/'];
  assert.match(validateBoard(board).join('\n'), /protected shared path/);
  board.tasks[1].allowed_paths = ['../outside'];
  assert.match(validateBoard(board).join('\n'), /invalid allowed_paths/);
});
test('packets reject blocked dependencies and include handoff controls', () => {
  const board = fresh();
  assert.throws(() => taskPacket(board, 'W01'), /not ready/);
  assert.throws(() => taskPacket(board, 'W99'), /Unknown task/);
  done(board, 'W00');
  const packet = taskPacket(board, 'W01');
  assert.equal(packet.role_instructions, '.codex/agents/storage.toml');
  assert.ok(packet.forbidden_paths.includes('package-lock.json'));
  assert.ok(packet.handoff_fields.includes('commands_and_outcomes'));
});
test('blocked tasks require a cause; cancelled dependencies do not unlock work', () => {
  const board = fresh(); board.tasks[0].status = 'blocked';
  assert.match(validateBoard(board).join('\n'), /concrete blocker/);
  board.tasks[0].status = 'cancelled';
  assert.deepEqual(readyTasks(board), []);
});
test('path conflicts use directory boundaries', () => {
  assert.equal(pathsOverlap('src/storage/', 'src/storage/git/file.ts'), true);
  assert.equal(pathsOverlap('src/storage/', 'src/storage-other/file.ts'), false);
  assert.equal(pathsOverlap('package.json', 'package.json'), true);
});

test('root packets allow bounded orchestration; worker packets forbid nested delegation', () => {
  const board = fresh();
  assert.ok(taskPacket(board, 'W00').dispatch_requirements.some(x => x.includes('delegate bounded work')));
  assert.equal(taskPacket(board, 'W00').dispatch_requirements.some(x => x.includes('no child agents')), false);
  done(board, 'W00');
  assert.ok(taskPacket(board, 'W01').dispatch_requirements.some(x => x.includes('no child agents')));
});
const addReviewer = board => {
  const task = { id: 'W13', milestone: 1, role: 'reviewer', title: 'Review SQLite', depends_on: ['W00'], review_targets: ['W01'], read_paths: ['src/storage/sqlite/', 'tests/storage/sqlite/'], allowed_paths: [], acceptance: ['Review exact frozen diff'], status: 'todo', owner: null, attempt: 0, evidence: [] };
  board.tasks.push(task); return task;
};
test('read-only reviews wait for a frozen target and can produce task packets', () => {
  const board = fresh(); done(board, 'W00'); addReviewer(board);
  assert.deepEqual(validateBoard(board), []);
  assert.equal(readyTasks(board).some(t => t.id === 'W13'), false);
  running(board, 'W01'); board.tasks[1].status = 'review';
  assert.deepEqual(validateBoard(board), []);
  assert.deepEqual(taskPacket(board, 'W13').allowed_paths, []);
  assert.deepEqual(taskPacket(board, 'W13').review_targets, ['W01']);
});
test('reviewer cannot claim writable paths and counts against worker capacity', () => {
  const board = fresh(); done(board, 'W00');
  running(board, 'W01'); board.tasks[1].status = 'review';
  const review = addReviewer(board);
  review.allowed_paths = ['src/storage/sqlite/'];
  assert.match(validateBoard(board).join('\n'), /reviewers require no writable/);
  review.allowed_paths = []; board.max_workers = 1; running(board, 'W13');
  assert.deepEqual(validateBoard(board), []);
  assert.deepEqual(readyTasks(board), []);
  running(board, 'W02');
  assert.match(validateBoard(board).join('\n'), /count exceeds/);
});
test('active reviews reject missing or unfrozen targets', () => {
  const board = fresh(); done(board, 'W00');
  const review = addReviewer(board); running(board, 'W13');
  assert.match(validateBoard(board).join('\n'), /must be frozen/);
  review.review_targets = ['W99'];
  assert.match(validateBoard(board).join('\n'), /invalid review target/);
});
