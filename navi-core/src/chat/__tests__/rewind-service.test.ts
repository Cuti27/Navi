import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { RewindError, RewindService } from '../rewind-service.js';
import { DrizzleSessionRepository } from '../../db/repositories/session.repository.js';
import { DrizzleMessageRepository } from '../../db/repositories/message.repository.js';
import { createTestDb } from '../../test/setup.js';
import type { TestDb } from '../../test/setup.js';
import { buildMessage, buildSession } from '../../test/factories.js';
import type { Message } from '../../db/schema.js';

describe('RewindService', () => {
  let testDb: TestDb;
  let sessionRepository: DrizzleSessionRepository;
  let messageRepository: DrizzleMessageRepository;
  let service: RewindService;
  let parentId: string;
  let messages: Message[];

  beforeEach(async () => {
    testDb = createTestDb();
    sessionRepository = new DrizzleSessionRepository(testDb.db);
    messageRepository = new DrizzleMessageRepository(testDb.db);
    service = new RewindService({ sessionRepository, messageRepository });

    const parent = buildSession({
      title: 'Conversación principal',
      modelOverride: 'openai/gpt-test',
    });
    parentId = parent.id;
    await sessionRepository.create(parent);

    const base = new Date('2026-01-01T00:00:00Z').getTime();
    const now = new Date(Date.now());
    messages = [];
    const specs: Array<Partial<Message>> = [
      {
        role: 'user',
        content: 'Primer mensaje',
        imageUrl: 'data:image/png;base64,abc',
        createdAt: new Date(base),
      },
      {
        role: 'assistant',
        content: 'Respuesta con herramienta',
        toolCalls: [{ toolCallId: 'call-1', toolName: 'demo' }],
        parts: [{ type: 'text', text: 'Hola' }],
        createdAt: new Date(base + 1000),
      },
      {
        role: 'user',
        content: 'Segundo mensaje del usuario',
        createdAt: new Date(base + 2000),
      },
      {
        role: 'assistant',
        content: 'Segunda respuesta',
        createdAt: new Date(base + 3000),
      },
    ];

    for (const spec of specs) {
      const created = await messageRepository.create(
        buildMessage(parentId, {
          ...spec,
          createdAt: spec.createdAt ?? now,
        }),
      );
      messages.push(created);
    }
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('copies the exact prefix before the target preserving fields, order and timestamps', async () => {
    const target = messages[2]!;
    const result = await service.rewind({ sessionId: parentId, messageId: target.id });

    expect(result.copiedCount).toBe(2);
    expect(result.parentSessionId).toBe(parentId);
    expect(result.branchedFromMessageId).toBe(target.id);
    expect(result.draftText).toBe('Segundo mensaje del usuario');
    expect(result.session).toMatchObject({
      title: 'Conversación principal (rama)',
      modelOverride: 'openai/gpt-test',
      branchParentSessionId: parentId,
      branchedFromMessageId: target.id,
    });
    expect(result.session.id).not.toBe(parentId);

    const copied = await messageRepository.listAllBySessionChronological(result.session.id);
    expect(copied).toHaveLength(2);
    for (let i = 0; i < copied.length; i++) {
      const source = messages[i]!;
      expect(copied[i]!.id).not.toBe(source.id);
      expect(copied[i]).toMatchObject({
        sessionId: result.session.id,
        role: source.role,
        content: source.content,
        imageUrl: source.imageUrl,
        toolCalls: source.toolCalls,
        parts: source.parts,
      });
      expect(copied[i]!.createdAt.getTime()).toBe(source.createdAt.getTime());
    }
  });

  it('returns empty draftText when rewinding to an assistant message', async () => {
    const target = messages[1]!;
    const result = await service.rewind({ sessionId: parentId, messageId: target.id });

    expect(result.draftText).toBe('');
    expect(result.copiedCount).toBe(1);
    const copied = await messageRepository.listAllBySessionChronological(result.session.id);
    expect(copied).toHaveLength(1);
    expect(copied[0]!.content).toBe('Primer mensaje');
    expect(copied[0]!.toolCalls).toBeNull();
  });

  it('supports rewinding to the first message with an empty prefix', async () => {
    const target = messages[0]!;
    const result = await service.rewind({ sessionId: parentId, messageId: target.id });

    expect(result.copiedCount).toBe(0);
    expect(result.draftText).toBe('Primer mensaje');
    expect(await messageRepository.listAllBySessionChronological(result.session.id)).toEqual([]);
  });

  it('avoids duplicating (rama) and uses an explicit title', async () => {
    const target = messages[2]!;
    const explicit = await service.rewind({
      sessionId: parentId,
      messageId: target.id,
      title: 'Título personalizado',
    });
    expect(explicit.session.title).toBe('Título personalizado');

    const renamed = buildSession({ title: 'Conversación principal (rama)' });
    await sessionRepository.create(renamed);
    const renamedMessage = await messageRepository.create(
      buildMessage(renamed.id, { content: 'Uno' }),
    );
    const secondMessage = await messageRepository.create(
      buildMessage(renamed.id, { content: 'Dos' }),
    );

    const child = await service.rewind({ sessionId: renamed.id, messageId: secondMessage.id });
    expect(child.session.title).toBe('Conversación principal (rama)');
    expect(child.copiedCount).toBe(1);
    expect(child.draftText).toBe('Dos');
    expect(renamedMessage.id).toBeDefined();
  });

  it('leaves the original session and its messages untouched', async () => {
    const target = messages[2]!;
    await service.rewind({ sessionId: parentId, messageId: target.id });

    const original = await sessionRepository.getById(parentId);
    expect(original).toMatchObject({
      title: 'Conversación principal',
      modelOverride: 'openai/gpt-test',
      branchParentSessionId: null,
      branchedFromMessageId: null,
    });
    const originalMessages = await messageRepository.listAllBySessionChronological(parentId);
    expect(originalMessages.map((m) => m.id)).toEqual(messages.map((m) => m.id));
    expect(originalMessages.map((m) => m.content)).toEqual(messages.map((m) => m.content));
  });

  it('throws not_found for a missing session', async () => {
    await expect(
      service.rewind({
        sessionId: '00000000-0000-4000-8000-000000000000',
        messageId: messages[0]!.id,
      }),
    ).rejects.toMatchObject({
      name: 'RewindError',
      code: 'not_found',
      status: 404,
    });
  });

  it('throws not_found when the message belongs to another session', async () => {
    const other = buildSession({ title: 'Otra sesión' });
    await sessionRepository.create(other);
    const otherMessage = await messageRepository.create(
      buildMessage(other.id, { content: 'Ajeno' }),
    );

    const error = await service
      .rewind({ sessionId: parentId, messageId: otherMessage.id })
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(RewindError);
    expect(error).toMatchObject({ code: 'not_found', status: 404 });

    await expect(
      service.rewind({
        sessionId: parentId,
        messageId: '00000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });

  it('throws invalid_input for an empty or too long explicit title', async () => {
    await expect(
      service.rewind({ sessionId: parentId, messageId: messages[0]!.id, title: '   ' }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 });

    await expect(
      service.rewind({
        sessionId: parentId,
        messageId: messages[0]!.id,
        title: 'x'.repeat(161),
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 });
  });
});
