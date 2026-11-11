#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = new Set(['orchestrator', 'storage', 'service', 'dashboard', 'evaluation', 'automation', 'reviewer']);
const STATES = new Set(['todo', 'running', 'review', 'done', 'blocked', 'cancelled']);
const owns = task => ['running', 'review'].includes(task.status);
const strings = value => Array.isArray(value) && value.every(x => typeof x === 'string' && x.trim().length > 0);
const validPath = value => typeof value === 'string' && value.length > 0 && !value.startsWith('/') && !value.includes('\\') && !value.includes(':') && !/[?*\[\]]/.test(value) && value.replace(/\/$/, '').split('/').every(x => x && x !== '.' && x !== '..');

export function pathsOverlap(a, b) {
  const left = a.replace(/\/$/, '');
  const right = b.replace(/\/$/, '');
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

export function conflicts(a, b) {
  return a.allowed_paths.some(left => b.allowed_paths.some(right => pathsOverlap(left, right)));
}

export function validateBoard(board) {
  const errors = [];
  if (!board || board.schema_version !== 1) errors.push('Expected schema_version 1.');
  if (!Number.isInteger(board?.max_workers) || board.max_workers < 1 || board.max_workers > 3) errors.push('max_workers must be an integer from 1 to 3.');
  if (!strings(board?.shared_paths) || !board.shared_paths.every(validPath)) errors.push('shared_paths must contain safe, literal repository-relative paths.');
  if (!Array.isArray(board?.tasks)) return [...errors, 'tasks must be an array.'];
  const byId = new Map();
  for (const task of board.tasks) {
    if (!task || typeof task !== 'object') { errors.push('Each task must be an object.'); continue; }
    if (!/^W\d{2,}$/.test(task.id)) errors.push(`Invalid task ID: ${task.id}`);
    if (byId.has(task.id)) errors.push(`Duplicate task ID: ${task.id}`);
    byId.set(task.id, task);
    if (!ROLES.has(task.role)) errors.push(`${task.id}: unknown role.`);
    if (!STATES.has(task.status)) errors.push(`${task.id}: unknown status.`);
    if (!Number.isInteger(task.milestone) || task.milestone < 1 || task.milestone > 3) errors.push(`${task.id}: invalid milestone.`);
    if (typeof task.title !== 'string' || !task.title.trim()) errors.push(`${task.id}: missing title.`);
    if (!strings(task.depends_on) || new Set(task.depends_on).size !== task.depends_on.length) errors.push(`${task.id}: invalid or repeated dependencies.`);
    if (!strings(task.allowed_paths) || !task.allowed_paths.every(validPath)
      || (task.role === 'reviewer' ? task.allowed_paths.length !== 0 : task.allowed_paths.length === 0)) errors.push(`${task.id}: invalid allowed_paths (reviewers require no writable paths).`);
    if (task.role === 'reviewer') {
      if (!strings(task.read_paths) || task.read_paths.length === 0 || !task.read_paths.every(validPath)) errors.push(`${task.id}: reviewer requires safe read_paths.`);
      if (!strings(task.review_targets) || task.review_targets.length === 0 || new Set(task.review_targets).size !== task.review_targets.length) errors.push(`${task.id}: reviewer requires unique review_targets.`);
    }
    if (!strings(task.acceptance) || task.acceptance.length === 0) errors.push(`${task.id}: missing acceptance criteria.`);
    if (!Number.isInteger(task.attempt) || task.attempt < 0) errors.push(`${task.id}: invalid attempt.`);
    if (!strings(task.evidence)) errors.push(`${task.id}: evidence must be a string array.`);
    if (task.status === 'blocked' && (typeof task.blocker !== 'string' || !task.blocker.trim())) errors.push(`${task.id}: blocked task needs a concrete blocker.`);
    if (owns(task)) {
      for (const key of ['owner', 'workspace', 'started_at']) if (typeof task[key] !== 'string' || !task[key].trim()) errors.push(`${task.id}: ${key} required for active task.`);
      if (!/^[a-f0-9]{40}$/.test(task.base_revision ?? '')) errors.push(`${task.id}: exact base_revision required.`);
      if (task.attempt < 1) errors.push(`${task.id}: active attempt must be at least 1.`);
      if (!Number.isFinite(Date.parse(task.started_at))) errors.push(`${task.id}: invalid started_at timestamp.`);
    }
    if (task.status === 'done' && (!/^[a-f0-9]{40}$/.test(task.verified_revision ?? '') || !strings(task.evidence) || task.evidence.length === 0)) errors.push(`${task.id}: done requires verified_revision and actual verification evidence.`);
    if (task.role !== 'orchestrator' && strings(task.allowed_paths) && strings(board.shared_paths)) {
      for (const own of task.allowed_paths) if (board.shared_paths.some(shared => pathsOverlap(own, shared))) errors.push(`${task.id}: specialist owns protected shared path ${own}.`);
    }
  }
  if (errors.length) return errors;
  for (const task of board.tasks) {
    for (const id of task.review_targets ?? []) {
      if (id === task.id || !byId.has(id) || byId.get(id).role === 'reviewer') errors.push(`${task.id}: invalid review target ${id}.`);
      else if (['running', 'review', 'done'].includes(task.status) && !['review', 'done'].includes(byId.get(id).status)) errors.push(`${task.id}: review target ${id} must be frozen in review or done.`);
    }
    for (const id of task.depends_on) {
      if (!byId.has(id)) errors.push(`${task.id}: missing dependency ${id}.`);
      else if (['running', 'review', 'done'].includes(task.status) && byId.get(id).status !== 'done') errors.push(`${task.id}: dependency ${id} is not done.`);
    }
  }
  const visited = new Set(), visiting = new Set();
  function visit(id) {
    if (visiting.has(id)) { errors.push(`Dependency cycle at ${id}.`); return; }
    if (visited.has(id) || !byId.has(id)) return;
    visiting.add(id);
    for (const dep of byId.get(id).depends_on) visit(dep);
    visiting.delete(id); visited.add(id);
  }
  for (const id of byId.keys()) visit(id);
  const active = board.tasks.filter(owns);
  if (board.tasks.filter(t => t.status === 'running' && t.role !== 'orchestrator').length > board.max_workers) errors.push('Running worker count exceeds max_workers.');
  for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
    if (conflicts(active[i], active[j])) errors.push(`Active ownership conflict: ${active[i].id} and ${active[j].id}.`);
  }
  return errors;
}

export function readyTasks(board) {
  const byId = new Map(board.tasks.map(task => [task.id, task]));
  const active = board.tasks.filter(owns);
  const workerSlots = board.max_workers - board.tasks.filter(t => t.status === 'running' && t.role !== 'orchestrator').length;
  return board.tasks.filter(task => task.status === 'todo'
    && (task.role === 'orchestrator' || workerSlots > 0)
    && task.depends_on.every(id => byId.get(id)?.status === 'done')
    && (task.review_targets ?? []).every(id => ['review', 'done'].includes(byId.get(id)?.status))
    && !active.some(other => conflicts(task, other)));
}

export function taskPacket(board, id) {
  const task = board.tasks.find(item => item.id === id);
  if (!task) throw new Error(`Unknown task ${id}.`);
  if (task.status !== 'running' && !readyTasks(board).some(item => item.id === id)) throw new Error(`${id} is not ready or running.`);
  return {
    ...task,
    role_instructions: task.role === 'orchestrator' ? 'WORKFLOW.md' : `.codex/agents/${task.role}.toml`,
    forbidden_paths: task.role === 'orchestrator' ? [] : board.shared_paths,
    dispatch_requirements: ['Root must supply exact base/dependency revisions and checkout path.', 'Root must record running ownership before spawn.', 'Root must supply real validation commands and a bounded checkpoint.', task.role === 'orchestrator' ? 'Root follows WORKFLOW.md: delegate bounded work, integrate reviewed changes, and perform GitHub operations only within task authorization.' : 'Only assigned paths may change; no child agents, pushes or global account changes.'],
    handoff_fields: ['task_id', 'status: review|blocked', 'base_revision', 'changed_files', 'implementation_revision_if_any', 'acceptance_results', 'commands_and_outcomes', 'limitations', 'shared_change_requests']
  };
}

function main() {
  const [command = 'status', id] = process.argv.slice(2);
  const board = JSON.parse(readFileSync(path.join(ROOT, 'orchestration/tasks.json'), 'utf8'));
  const errors = validateBoard(board);
  for (const role of new Set(board.tasks?.map(task => task.role) ?? [])) if (role !== 'orchestrator' && !existsSync(path.join(ROOT, `.codex/agents/${role}.toml`))) errors.push(`Missing role file: ${role}`);
  for (const file of ['AGENTS.md', 'PLAN.md', 'WORKFLOW.md', 'docs/orchestration.md', '.codex/agents/reviewer.toml']) if (!existsSync(path.join(ROOT, file))) errors.push(`Missing ${file}`);
  if (errors.length) throw new Error(errors.join('\n'));
  if (command === 'validate') console.log(`Valid board: ${board.tasks.length} tasks, maximum ${board.max_workers} workers. No agents launched.`);
  else if (command === 'packet') console.log(JSON.stringify(taskPacket(board, id), null, 2));
  else if (command === 'ready') console.log(JSON.stringify(readyTasks(board).map(({ id, title, role, allowed_paths }) => ({ id, title, role, allowed_paths })), null, 2));
  else if (command === 'status') {
    const ready = new Set(readyTasks(board).map(task => task.id));
    console.table(board.tasks.map(task => ({ id: task.id, milestone: task.milestone, role: task.role, state: ready.has(task.id) ? 'ready' : task.status, dependencies: task.depends_on.join(', '), title: task.title })));
    console.log('Ready means dependency-eligible, not authorization to start. Root must claim tasks and recheck ownership before dispatch.');
  } else throw new Error('Usage: node scripts/orchestration.mjs validate|status|ready|packet TASK_ID');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
