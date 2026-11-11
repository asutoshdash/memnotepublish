import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('loads the pinned native driver, rolls back, searches FTS5 and reopens a backup', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memory-driver-'));
  const database = new Database(join(directory, 'source.db'));
  let backup: Database.Database | undefined;
  try {
    database.pragma('journal_mode = WAL');
    database.pragma('foreign_keys = ON');
    database.pragma('synchronous = FULL');
    expect(database.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(database.pragma('synchronous', { simple: true })).toBe(2);
    database.exec('CREATE TABLE records (id TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE VIRTUAL TABLE search USING fts5(value)');
    const insert = database.prepare('INSERT INTO records VALUES (?, ?)');
    expect(() => database.transaction(() => { insert.run('rolled-back', 'synthetic'); throw new Error('abort'); }).immediate()).toThrow('abort');
    expect(database.prepare('SELECT count(*) AS total FROM records').get()).toEqual({ total: 0 });
    database.transaction(() => { insert.run('kept', 'synthetic'); database.prepare('INSERT INTO search VALUES (?)').run('synthetic lesson'); }).immediate();
    expect(database.prepare('SELECT value FROM search WHERE search MATCH ?').all('lesson')).toEqual([{ value: 'synthetic lesson' }]);
    await database.backup(join(directory, 'backup.db'));
    backup = new Database(join(directory, 'backup.db'), { readonly: true });
    expect(backup.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(backup.prepare('SELECT id FROM records').all()).toEqual([{ id: 'kept' }]);
  } finally { backup?.close(); database.close(); await rm(directory, { recursive: true, force: true }); }
});
