import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { DrizzleSearchRepository, sanitizeFts5Query } from '../search.repository.js';
import { DrizzleSessionRepository } from '../session.repository.js';
import { DrizzleMessageRepository } from '../message.repository.js';
import { createTestDb } from '../../../test/setup.js';
import type { TestDb } from '../../../test/setup.js';
import { buildMessage, buildSession } from '../../../test/factories.js';
import type { DB } from '../../client.js';

describe('sanitizeFts5Query', () => {
  it('returns an empty string when no usable tokens remain', () => {
    expect(sanitizeFts5Query('')).toBe('');
    expect(sanitizeFts5Query('   ')).toBe('');
    expect(sanitizeFts5Query('*')).toBe('');
    expect(sanitizeFts5Query(')))')).toBe('');
    expect(sanitizeFts5Query('AND OR NOT NEAR')).toBe('');
  });

  it('quotes tokens, escapes dangerous characters and drops reserved operators', () => {
    expect(sanitizeFts5Query('configuracion')).toBe('"configuracion"*');
    expect(sanitizeFts5Query('café')).toBe('"café"*');
    expect(sanitizeFts5Query('C++')).toBe('"C"');
    expect(sanitizeFts5Query('"sin cerrar')).toBe('"sin"* AND "cerrar"*');
    expect(sanitizeFts5Query('NEAR/3')).toBe('"3"');
    expect(sanitizeFts5Query('/api/v1/chat')).toBe('"api"* AND "v1" AND "chat"*');
    expect(sanitizeFts5Query('foo-bar')).toBe('"foo"* AND "bar"*');
    expect(sanitizeFts5Query('configuracion configuracion')).toBe('"configuracion"*');
    expect(sanitizeFts5Query('NEAR configuracion')).toBe('"configuracion"*');
  });

  it('never throws on hostile inputs', () => {
    const inputs = ['C++', '"sin cerrar', '*', 'NEAR/3', '/api/v1/chat', 'foo-bar', ')))'];
    for (const input of inputs) {
      expect(() => sanitizeFts5Query(input)).not.toThrow();
    }
  });
});

describe('DrizzleSearchRepository', () => {
  let testDb: TestDb;
  let db: DB;
  let sessionRepository: DrizzleSessionRepository;
  let messageRepository: DrizzleMessageRepository;
  let repository: DrizzleSearchRepository;

  beforeEach(() => {
    testDb = createTestDb();
    db = testDb.db;
    sessionRepository = new DrizzleSessionRepository(db);
    messageRepository = new DrizzleMessageRepository(db);
    repository = new DrizzleSearchRepository(db);
  });

  afterEach(() => {
    testDb.destroy();
  });

  it('finds sessions by title and summary ignoring accents', async () => {
    const session = buildSession({
      title: 'Configuración del servidor',
      contextSummary: 'Detalles sobre la configuración inicial',
    });
    await sessionRepository.create(session);

    const result = repository.searchGlobal('configuracion');

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({
      sessionId: session.id,
      title: 'Configuración del servidor',
    });
    expect(result.sessions[0]!.excerpt).toContain('«Configuración»');
    expect(typeof result.sessions[0]!.score).toBe('number');
    expect(result.sessions[0]!.updatedAt).toBeInstanceOf(Date);
  });

  it('finds messages across sessions with session metadata and accents', async () => {
    const session = buildSession({ title: 'Conversación de red' });
    await sessionRepository.create(session);
    const message = buildMessage(session.id, {
      role: 'assistant',
      content: 'La configuración de la red requiere reiniciar el servicio.',
    });
    await messageRepository.create(message);

    const result = repository.searchGlobal('configuracion');

    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({
      messageId: message.id,
      sessionId: session.id,
      sessionTitle: 'Conversación de red',
      role: 'assistant',
    });
    expect(result.messages[0]!.excerpt).toContain('«configuración»');
    expect(typeof result.messages[0]!.score).toBe('number');
    expect(result.messages[0]!.createdAt).toBeInstanceOf(Date);
  });

  it('returns empty results for queries without usable tokens', async () => {
    await sessionRepository.create(buildSession({ title: 'Algo' }));
    expect(repository.searchGlobal('*')).toEqual({ sessions: [], messages: [] });
    expect(repository.searchGlobal('   ')).toEqual({ sessions: [], messages: [] });
  });

  it('handles dangerous FTS5 characters without throwing', async () => {
    const session = buildSession({ title: 'API /api/v1/chat con C++' });
    await sessionRepository.create(session);
    await messageRepository.create(
      buildMessage(session.id, { content: 'Ruta /api/v1/chat y foo-bar' }),
    );

    const inputs = ['C++', '"sin cerrar', '*', 'NEAR/3', '/api/v1/chat', 'foo-bar', ')))'];
    for (const input of inputs) {
      expect(() => repository.searchGlobal(input)).not.toThrow();
    }

    expect(repository.searchGlobal('C++').sessions).toHaveLength(1);
    expect(repository.searchGlobal('/api/v1/chat').messages).toHaveLength(1);
    expect(repository.searchGlobal('foo-bar').messages).toHaveLength(1);
  });

  it('keeps the FTS indexes in sync through insert, update and delete triggers', async () => {
    const session = buildSession({ title: 'Alpha inicial' });
    await sessionRepository.create(session);
    const message = buildMessage(session.id, { content: 'Contenido original omega' });
    await messageRepository.create(message);

    expect(repository.searchGlobal('Alpha').sessions).toHaveLength(1);
    expect(repository.searchGlobal('omega').messages).toHaveLength(1);

    await sessionRepository.update(session.id, {
      title: 'Beta actualizada',
      contextSummary: 'Resumen renovado',
    });
    await db.run(
      sql`UPDATE messages SET content = 'Contenido actualizado delta' WHERE id = ${message.id}`,
    );

    expect(repository.searchGlobal('Alpha').sessions).toHaveLength(0);
    expect(repository.searchGlobal('Beta').sessions).toHaveLength(1);
    expect(repository.searchGlobal('renovado').sessions).toHaveLength(1);
    expect(repository.searchGlobal('omega').messages).toHaveLength(0);
    expect(repository.searchGlobal('delta').messages).toHaveLength(1);

    await db.run(sql`DELETE FROM messages WHERE id = ${message.id}`);
    await sessionRepository.delete(session.id);

    expect(repository.searchGlobal('delta').messages).toHaveLength(0);
    expect(repository.searchGlobal('Beta').sessions).toHaveLength(0);
  });

  it('reindexAll rebuilds both indexes', async () => {
    const session = buildSession({
      title: 'Reindexación',
      contextSummary: 'Resumen reindexable',
    });
    await sessionRepository.create(session);
    await messageRepository.create(buildMessage(session.id, { content: 'Mensaje reindexable' }));

    db.run(sql`INSERT INTO sessions_fts(sessions_fts) VALUES('delete-all')`);
    db.run(sql`INSERT INTO messages_fts(messages_fts) VALUES('delete-all')`);
    expect(repository.searchGlobal('reindexable')).toEqual({ sessions: [], messages: [] });

    repository.reindexAll();

    const result = repository.searchGlobal('reindexable');
    expect(result.sessions).toHaveLength(1);
    expect(result.messages).toHaveLength(1);
  });

  it('backfills existing rows when the FTS tables are created after them', async () => {
    const session = buildSession({ title: 'Sesión preexistente' });
    await sessionRepository.create(session);
    await messageRepository.create(buildMessage(session.id, { content: 'Mensaje preexistente' }));

    const anotherRepository = new DrizzleSearchRepository(db);
    const result = anotherRepository.searchGlobal('preexistente');
    expect(result.sessions).toHaveLength(1);
    expect(result.messages).toHaveLength(1);
  });

  it('searchSessionMessages isolates results by session and honors the limit', async () => {
    const sessionA = buildSession({ title: 'Sesión A' });
    const sessionB = buildSession({ title: 'Sesión B' });
    await sessionRepository.create(sessionA);
    await sessionRepository.create(sessionB);

    await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        messageRepository.create(
          buildMessage(sessionA.id, { content: `configuración repetida ${i}` }),
        ),
      ),
    );
    await messageRepository.create(
      buildMessage(sessionB.id, { content: 'configuración de otra sesión' }),
    );

    const limited = repository.searchSessionMessages(sessionA.id, 'configuracion', 2);
    expect(limited).toHaveLength(2);
    expect(limited.every((hit) => hit.sessionId === sessionA.id)).toBe(true);

    const allFromA = repository.searchSessionMessages(sessionA.id, 'configuracion');
    expect(allFromA).toHaveLength(4);
    expect(allFromA.every((hit) => hit.sessionId === sessionA.id)).toBe(true);
  });

  it('filters global search by sessionId', async () => {
    const sessionA = buildSession({ title: 'Sesión de filtración A' });
    const sessionB = buildSession({ title: 'Sesión de filtración B' });
    await sessionRepository.create(sessionA);
    await sessionRepository.create(sessionB);
    await messageRepository.create(
      buildMessage(sessionA.id, { content: 'filtración en sesión A' }),
    );
    await messageRepository.create(
      buildMessage(sessionB.id, { content: 'filtración en sesión B' }),
    );

    const result = repository.searchGlobal('filtracion', { sessionId: sessionB.id });
    expect(result.sessions.map((hit) => hit.sessionId)).toEqual([sessionB.id]);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]!.sessionId).toBe(sessionB.id);
  });
});
