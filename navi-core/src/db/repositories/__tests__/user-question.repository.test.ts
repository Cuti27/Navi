import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { DrizzleUserQuestionRepository } from '../user-question.repository.js';
import { DrizzleSessionRepository } from '../session.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import type { DB } from '../../client.js';
import type { NewUserQuestion } from '../../schema.js';
import { buildSession } from '../../../test/factories.js';

function buildQuestion(
  sessionId: string,
  overrides: Partial<NewUserQuestion> = {},
): NewUserQuestion {
  return {
    id: randomUUID(),
    sessionId,
    title: '¿Qué opción prefieres?',
    prompt: 'Elige una opción',
    options: [
      { id: 'a', label: 'Opción A' },
      { id: 'b', label: 'Opción B', description: 'La segunda' },
    ],
    allowFreeText: true,
    requiresTap: false,
    status: 'open',
    ...overrides,
  };
}

describe('DrizzleUserQuestionRepository', () => {
  let testDb: TestDb;
  let db: DB;
  let repo: DrizzleUserQuestionRepository;
  let sessionRepo: DrizzleSessionRepository;
  let sessionId: string;

  beforeEach(async () => {
    testDb = createTestDb();
    db = testDb.db;
    repo = new DrizzleUserQuestionRepository(db);
    sessionRepo = new DrizzleSessionRepository(db);
    const session = await sessionRepo.create(buildSession());
    sessionId = session.id;
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('creates and retrieves a question', async () => {
    const input = buildQuestion(sessionId);
    const created = await repo.create(input);
    expect(created.id).toBe(input.id);
    expect(created.status).toBe('open');
    expect(created.options).toEqual(input.options);
    expect(created.allowFreeText).toBe(true);
    expect(created.requiresTap).toBe(false);
    expect(created.answeredAt).toBeNull();

    const found = await repo.getById(input.id);
    expect(found).toEqual(created);
  });

  it('getById returns undefined for a missing question', async () => {
    expect(await repo.getById(randomUUID())).toBeUndefined();
  });

  it('listOpen returns only open questions ordered by createdAt desc', async () => {
    const older = buildQuestion(sessionId, {
      title: 'Antigua',
      createdAt: new Date('2026-01-01T10:00:00Z'),
    });
    const newer = buildQuestion(sessionId, {
      title: 'Nueva',
      createdAt: new Date('2026-01-01T11:00:00Z'),
    });
    const answered = buildQuestion(sessionId, {
      title: 'Respondida',
      status: 'answered',
      createdAt: new Date('2026-01-01T12:00:00Z'),
    });
    await repo.create(older);
    await repo.create(newer);
    await repo.create(answered);

    const open = await repo.listOpen();
    expect(open.map((q) => q.title)).toEqual(['Nueva', 'Antigua']);
  });

  it('listBySession filters by session and optional status ordered by createdAt desc', async () => {
    const otherSession = await sessionRepo.create(buildSession({ title: 'Otra' }));
    const openA = buildQuestion(sessionId, {
      title: 'Abierta A',
      status: 'open',
      createdAt: new Date('2026-01-01T10:00:00Z'),
    });
    const openB = buildQuestion(sessionId, {
      title: 'Abierta B',
      status: 'open',
      createdAt: new Date('2026-01-01T11:00:00Z'),
    });
    const dismissed = buildQuestion(sessionId, {
      title: 'Descartada',
      status: 'dismissed',
      createdAt: new Date('2026-01-01T12:00:00Z'),
    });
    const foreign = buildQuestion(otherSession.id, {
      title: 'De otra sesión',
      createdAt: new Date('2026-01-01T13:00:00Z'),
    });
    await repo.create(openA);
    await repo.create(openB);
    await repo.create(dismissed);
    await repo.create(foreign);

    const all = await repo.listBySession(sessionId);
    expect(all.map((q) => q.title)).toEqual(['Descartada', 'Abierta B', 'Abierta A']);

    const onlyOpen = await repo.listBySession(sessionId, 'open');
    expect(onlyOpen.map((q) => q.title)).toEqual(['Abierta B', 'Abierta A']);

    const onlyDismissed = await repo.listBySession(sessionId, 'dismissed');
    expect(onlyDismissed.map((q) => q.title)).toEqual(['Descartada']);
  });

  it('answer atomically sets status, option, text and answeredAt', async () => {
    const input = buildQuestion(sessionId);
    await repo.create(input);

    const answered = await repo.answer(input.id, {
      selectedOptionId: 'a',
      answerText: 'Con texto extra',
    });
    expect(answered.status).toBe('answered');
    expect(answered.selectedOptionId).toBe('a');
    expect(answered.answerText).toBe('Con texto extra');
    expect(answered.answeredAt).toBeInstanceOf(Date);
  });

  it('answer defaults missing fields to null', async () => {
    const input = buildQuestion(sessionId);
    await repo.create(input);

    const answered = await repo.answer(input.id, { answerText: 'Solo texto' });
    expect(answered.selectedOptionId).toBeNull();
    expect(answered.answerText).toBe('Solo texto');
  });

  it('answer throws distinguishing not found from already answered', async () => {
    await expect(repo.answer('missing-id', { answerText: 'x' })).rejects.toThrow(
      'UserQuestion not found: missing-id',
    );

    const input = buildQuestion(sessionId);
    await repo.create(input);
    await repo.answer(input.id, { answerText: 'primera' });

    await expect(repo.answer(input.id, { answerText: 'segunda' })).rejects.toThrow(
      `UserQuestion ${input.id} is already answered`,
    );
  });

  it('answer is atomic under concurrent calls', async () => {
    const input = buildQuestion(sessionId);
    await repo.create(input);

    const results = await Promise.allSettled([
      repo.answer(input.id, { selectedOptionId: 'a' }),
      repo.answer(input.id, { selectedOptionId: 'b' }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('dismiss marks an open question as dismissed', async () => {
    const input = buildQuestion(sessionId);
    await repo.create(input);

    const dismissed = await repo.dismiss(input.id);
    expect(dismissed.status).toBe('dismissed');
    expect(dismissed.answeredAt).toBeInstanceOf(Date);
  });

  it('dismiss throws distinguishing not found from already dismissed', async () => {
    await expect(repo.dismiss('missing-id')).rejects.toThrow('UserQuestion not found: missing-id');

    const input = buildQuestion(sessionId);
    await repo.create(input);
    await repo.dismiss(input.id);

    await expect(repo.dismiss(input.id)).rejects.toThrow(
      `UserQuestion ${input.id} is already dismissed`,
    );
  });

  it('withdrawOpenBySession withdraws only open questions of that session', async () => {
    const otherSession = await sessionRepo.create(buildSession({ title: 'Otra' }));
    const open1 = buildQuestion(sessionId, { status: 'open' });
    const open2 = buildQuestion(sessionId, { status: 'open' });
    const answered = buildQuestion(sessionId, { status: 'answered' });
    const foreign = buildQuestion(otherSession.id, { status: 'open' });
    await repo.create(open1);
    await repo.create(open2);
    await repo.create(answered);
    await repo.create(foreign);

    const count = await repo.withdrawOpenBySession(sessionId);
    expect(count).toBe(2);

    const withdrawn1 = await repo.getById(open1.id);
    const withdrawn2 = await repo.getById(open2.id);
    expect(withdrawn1?.status).toBe('withdrawn');
    expect(withdrawn1?.answeredAt).toBeInstanceOf(Date);
    expect(withdrawn2?.status).toBe('withdrawn');

    expect((await repo.getById(answered.id))?.status).toBe('answered');
    expect((await repo.getById(foreign.id))?.status).toBe('open');
  });
});
