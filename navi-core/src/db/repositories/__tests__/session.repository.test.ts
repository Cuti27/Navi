import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { DrizzleSessionRepository } from '../session.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { DB } from '../../client.js';
import type { TestDb } from '../../../test/setup.js';
import { buildSession } from '../../../test/factories.js';

function applySqlFile(sqlite: Database.Database, filePath: string): void {
  const content = readFileSync(filePath, 'utf8');
  for (const statement of content.split('--> statement-breakpoint')) {
    const trimmed = statement.trim();
    if (trimmed.length > 0) {
      sqlite.exec(trimmed);
    }
  }
}

describe('DrizzleSessionRepository', () => {
  let db: DB;
  let repo: DrizzleSessionRepository;
  let testDb: TestDb;

  beforeEach(() => {
    testDb = createTestDb();
    db = testDb.db;
    repo = new DrizzleSessionRepository(db);
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('creates and retrieves a session', async () => {
    const input = buildSession();
    const created = await repo.create(input);
    expect(created.id).toBe(input.id);
    expect(created.title).toBe('Test session');
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
  });

  it('returns undefined for non-existent session', async () => {
    const result = await repo.getById('nonexistent');
    expect(result).toBeUndefined();
  });

  it('lists sessions', async () => {
    await repo.create(buildSession({ title: 'A' }));
    await repo.create(buildSession({ title: 'B' }));

    const sessions = await repo.list();
    expect(sessions).toHaveLength(2);
  });

  it('updates session title', async () => {
    const created = await repo.create(buildSession());
    await repo.update(created.id, { title: 'Updated' });
    const updated = await repo.getById(created.id);
    expect(updated!.title).toBe('Updated');
  });

  it('updates session context summary', async () => {
    const created = await repo.create(buildSession());
    await repo.update(created.id, { contextSummary: 'Summary text' });
    const updated = await repo.getById(created.id);
    expect(updated!.contextSummary).toBe('Summary text');
  });

  it('updates session lastCompactedMessageId', async () => {
    const created = await repo.create(buildSession());
    await repo.update(created.id, { lastCompactedMessageId: 'msg-1' });
    const updated = await repo.getById(created.id);
    expect(updated!.lastCompactedMessageId).toBe('msg-1');
  });

  it('updates modelOverride, compactionCheckpoint and lastAssistantMessageAt', async () => {
    const created = await repo.create(buildSession());
    const lastAssistantMessageAt = new Date('2026-01-02T03:04:05Z');
    await repo.update(created.id, {
      modelOverride: 'openai/gpt-test',
      compactionCheckpoint: '{"messages":3}',
      lastAssistantMessageAt,
    });
    const updated = await repo.getById(created.id);
    expect(updated!.modelOverride).toBe('openai/gpt-test');
    expect(updated!.compactionCheckpoint).toBe('{"messages":3}');
    expect(updated!.lastAssistantMessageAt?.getTime()).toBe(lastAssistantMessageAt.getTime());
  });

  it('increments token totals atomically and ignores non-positive values', async () => {
    const created = await repo.create(buildSession());
    await repo.incrementTokens(created.id, 10, 20);
    await repo.incrementTokens(created.id, 5, 7);
    let updated = await repo.getById(created.id);
    expect(updated!.totalInputTokens).toBe(15);
    expect(updated!.totalOutputTokens).toBe(27);

    await repo.incrementTokens(created.id, 0, 0);
    await repo.incrementTokens(created.id, -5, -3);
    updated = await repo.getById(created.id);
    expect(updated!.totalInputTokens).toBe(15);
    expect(updated!.totalOutputTokens).toBe(27);
  });

  it('incrementTokens ignores NaN, infinities and negative values', async () => {
    const created = await repo.create(buildSession());
    await repo.incrementTokens(created.id, 10, 20);

    await repo.incrementTokens(created.id, Number.NaN, Number.NaN);
    await repo.incrementTokens(created.id, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    await repo.incrementTokens(created.id, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);
    await repo.incrementTokens(created.id, -7, -9);
    await repo.incrementTokens(created.id, Number.NaN, 5);

    const updated = await repo.getById(created.id);
    expect(updated!.totalInputTokens).toBe(10);
    expect(updated!.totalOutputTokens).toBe(25);
  });

  it('incrementTokens does not change updatedAt', async () => {
    const created = await repo.create(buildSession());
    const originalUpdatedAt = created.updatedAt.getTime();
    await repo.incrementTokens(created.id, 4, 6);
    const updated = await repo.getById(created.id);
    expect(updated!.updatedAt.getTime()).toBe(originalUpdatedAt);
  });

  it('markRead updates lastReadAt without changing updatedAt', async () => {
    const created = await repo.create(buildSession());
    const originalUpdatedAt = created.updatedAt.getTime();
    const readAt = new Date('2026-02-03T04:05:06Z');
    await repo.markRead(created.id, readAt);
    const updated = await repo.getById(created.id);
    expect(updated!.lastReadAt?.getTime()).toBe(readAt.getTime());
    expect(updated!.updatedAt.getTime()).toBe(originalUpdatedAt);

    const beforeDefault = Math.floor(Date.now() / 1000) * 1000;
    await repo.markRead(created.id);
    const defaultRead = await repo.getById(created.id);
    expect(defaultRead!.lastReadAt).toBeInstanceOf(Date);
    expect(defaultRead!.lastReadAt!.getTime()).toBeGreaterThanOrEqual(beforeDefault);
  });

  it('applies migration 0005 to existing 0000-0004 data preserving rows and defaults', () => {
    const dbDir = mkdtempSync(join(tmpdir(), 'navi-migration-test-'));
    const sqlite = new Database(join(dbDir, 'legacy.db'));
    try {
      const drizzleDir = join(process.cwd(), 'drizzle');
      const migrations = readdirSync(drizzleDir)
        .filter((file) => /^000[0-4]_.*\.sql$/.test(file))
        .toSorted();
      expect(migrations).toHaveLength(5);
      for (const file of migrations) {
        applySqlFile(sqlite, join(drizzleDir, file));
      }

      sqlite
        .prepare(
          'INSERT INTO sessions (id, title, context_summary, last_compacted_message_id) VALUES (?, ?, ?, ?)',
        )
        .run('legacy-session', 'Legacy title', 'Legacy summary', 'legacy-msg');
      sqlite
        .prepare('INSERT INTO messages (id, session_id, role, content) VALUES (?, ?, ?, ?)')
        .run('legacy-message', 'legacy-session', 'user', 'Hello legacy');

      const migration0005 = readdirSync(drizzleDir).find((file) => /^0005_.*\.sql$/.test(file));
      expect(migration0005).toBeDefined();
      applySqlFile(sqlite, join(drizzleDir, migration0005!));

      const session = sqlite
        .prepare('SELECT * FROM sessions WHERE id = ?')
        .get('legacy-session') as Record<string, unknown>;
      expect(session.title).toBe('Legacy title');
      expect(session.context_summary).toBe('Legacy summary');
      expect(session.last_compacted_message_id).toBe('legacy-msg');
      expect(session.model_override).toBeNull();
      expect(session.total_input_tokens).toBe(0);
      expect(session.total_output_tokens).toBe(0);
      expect(session.last_read_at).toBeNull();
      expect(session.last_assistant_message_at).toBeNull();
      expect(session.compaction_checkpoint).toBeNull();
      expect(session.branch_parent_session_id).toBeNull();
      expect(session.branched_from_message_id).toBeNull();

      const message = sqlite
        .prepare('SELECT * FROM messages WHERE id = ?')
        .get('legacy-message') as Record<string, unknown>;
      expect(message.session_id).toBe('legacy-session');
      expect(message.content).toBe('Hello legacy');

      const tables = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const tableNames = tables.map((table) => table.name);
      expect(tableNames).toContain('user_questions');
      expect(tableNames).toContain('scheduled_tasks');
    } finally {
      sqlite.close();
      rmSync(dbDir, { recursive: true, force: true });
    }
  });

  it('deletes an existing session', async () => {
    const created = await repo.create(buildSession());
    await repo.delete(created.id);
    const found = await repo.getById(created.id);
    expect(found).toBeUndefined();
  });

  it('deleting non-existent session does not throw', async () => {
    await expect(repo.delete('nonexistent')).resolves.not.toThrow();
  });
});
