import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DrizzleSessionRepository } from '../session.repository.js';
import { DrizzleMessageRepository } from '../message.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import type { DB } from '../../client.js';
import { buildSession, buildMessage } from '../../../test/factories.js';

describe('DrizzleMessageRepository', () => {
  let db: DB;
  let testDb: TestDb;
  let sessionRepo: DrizzleSessionRepository;
  let messageRepo: DrizzleMessageRepository;
  let sessionId: string;

  beforeEach(async () => {
    testDb = createTestDb();
    db = testDb.db;
    sessionRepo = new DrizzleSessionRepository(db);
    messageRepo = new DrizzleMessageRepository(db);

    const session = buildSession();
    await sessionRepo.create(session);
    sessionId = session.id;
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('creates and retrieves a message', async () => {
    const input = buildMessage(sessionId);
    const created = await messageRepo.create(input);
    expect(created.id).toBe(input.id);
    expect(created.sessionId).toBe(sessionId);
    expect(created.role).toBe('user');
    expect(created.content).toBe('Hello');
    expect(created.createdAt).toBeInstanceOf(Date);
  });

  it('listBySession returns messages with limit', async () => {
    for (let i = 0; i < 5; i++) {
      await messageRepo.create(buildMessage(sessionId, { content: `msg-${i}` }));
    }

    const messages = await messageRepo.listBySession(sessionId, 3);
    expect(messages).toHaveLength(3);
  });

  it('listBySessionChronological returns messages in order', async () => {
    for (let i = 0; i < 3; i++) {
      await messageRepo.create(buildMessage(sessionId, { content: `msg-${i}` }));
    }

    const messages = await messageRepo.listBySessionChronological(sessionId);
    expect(messages).toHaveLength(3);
    expect(messages.map((m) => m.content)).toEqual(['msg-0', 'msg-1', 'msg-2']);
  });

  it('listAllBySessionChronological returns all messages', async () => {
    for (let i = 0; i < 10; i++) {
      await messageRepo.create(buildMessage(sessionId, { content: `msg-${i}` }));
    }

    const all = await messageRepo.listAllBySessionChronological(sessionId);
    expect(all).toHaveLength(10);
  });

  it('listBySessionChronological returns the last N messages in chronological order', async () => {
    const base = new Date('2026-01-01T00:00:00Z').getTime();
    for (let i = 0; i < 25; i++) {
      await messageRepo.create(
        buildMessage(sessionId, {
          content: `msg-${i}`,
          createdAt: new Date(base + i * 1000),
        }),
      );
    }

    const messages = await messageRepo.listBySessionChronological(sessionId, 20);
    expect(messages.map((m) => m.content)).toEqual(
      Array.from({ length: 20 }, (_, i) => `msg-${i + 5}`),
    );
  });

  it('preserves insertion order deterministically when createdAt ties', async () => {
    const sameTime = new Date('2026-01-01T00:00:00Z');
    const roles = ['assistant', 'tool', 'assistant', 'tool', 'assistant', 'user'] as const;
    for (let i = 0; i < roles.length; i++) {
      await messageRepo.create(
        buildMessage(sessionId, {
          content: `tie-${i}`,
          role: roles[i],
          createdAt: sameTime,
        }),
      );
    }

    const expected = Array.from({ length: roles.length }, (_, i) => `tie-${i}`);
    const chronological = await messageRepo.listBySessionChronological(sessionId);
    expect(chronological.map((m) => m.content)).toEqual(expected);

    const all = await messageRepo.listAllBySessionChronological(sessionId);
    expect(all.map((m) => m.content)).toEqual(expected);
  });

  it('listBySession returns the most recent messages in deterministic descending order', async () => {
    const sameTime = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 5; i++) {
      await messageRepo.create(
        buildMessage(sessionId, {
          content: `msg-${i}`,
          createdAt: sameTime,
        }),
      );
    }

    const messages = await messageRepo.listBySession(sessionId, 3);
    expect(messages.map((m) => m.content)).toEqual(['msg-4', 'msg-3', 'msg-2']);
  });

  it('returns an empty array when limit is zero and isolates sessions', async () => {
    const otherSession = buildSession();
    await sessionRepo.create(otherSession);
    await messageRepo.create(buildMessage(sessionId, { content: 'mine' }));
    await messageRepo.create(buildMessage(otherSession.id, { content: 'theirs' }));

    expect(await messageRepo.listBySessionChronological(sessionId, 0)).toEqual([]);
    expect(await messageRepo.listBySession(sessionId, 0)).toEqual([]);

    const mine = await messageRepo.listAllBySessionChronological(sessionId);
    expect(mine.map((m) => m.content)).toEqual(['mine']);
    const theirs = await messageRepo.listAllBySessionChronological(otherSession.id);
    expect(theirs.map((m) => m.content)).toEqual(['theirs']);
  });

  it('stores assistant messages with toolCalls and parts', async () => {
    const input = buildMessage(sessionId, {
      role: 'assistant',
      content: 'Tool result',
      toolCalls: [{ type: 'tool-call', toolName: 'test_tool' }] as never,
      parts: [{ type: 'tool-call', toolName: 'test_tool' }] as never,
    });
    const created = await messageRepo.create(input);
    expect(created.role).toBe('assistant');
    expect(created.toolCalls).toEqual([{ type: 'tool-call', toolName: 'test_tool' }]);
  });
});
