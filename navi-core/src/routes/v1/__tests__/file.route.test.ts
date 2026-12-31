import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createFileRoute } from '../file.route.js';
import { FileStore } from '../../../files/file-store.js';
import type { FileRepository } from '../../../db/repositories/file.repository.js';
import type { SessionRepository } from '../../../db/repositories/session.repository.js';

function buildForm(bytes: Buffer, fileName: string, sessionId: string): FormData {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], fileName, { type: 'image/png' }));
  form.append('sessionId', sessionId);
  return form;
}

describe('createFileRoute', () => {
  let fileRepo: FileRepository;
  let dir: string;
  let store: FileStore;
  let app: ReturnType<typeof createFileRoute>;

  beforeEach(() => {
    fileRepo = {
      create: vi.fn(),
      getById: vi.fn(),
    };
    dir = mkdtempSync(join(tmpdir(), 'navi-route-files-'));
    store = new FileStore(dir);
    app = createFileRoute(store, fileRepo);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('GET /files/:id returns file bytes with content-type and cache headers', async () => {
    const id = randomUUID();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]);
    await store.writeFile('session-1', id, bytes);

    vi.mocked(fileRepo.getById).mockResolvedValue({
      id,
      sessionId: 'session-1',
      mediaType: 'image/png',
      fileName: null,
      size: bytes.byteLength,
      createdAt: new Date(),
    });

    const res = await app.request(`/files/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');

    const body = await res.arrayBuffer();
    expect(Buffer.from(body)).toEqual(bytes);
  });

  it('GET /files/:id returns 404 for unknown file', async () => {
    vi.mocked(fileRepo.getById).mockResolvedValue(undefined);
    const res = await app.request(`/files/${randomUUID()}`);
    expect(res.status).toBe(404);
  });

  it('GET /files/:id returns 404 when blob is missing from disk', async () => {
    const id = randomUUID();
    vi.mocked(fileRepo.getById).mockResolvedValue({
      id,
      sessionId: 'session-1',
      mediaType: 'image/png',
      fileName: null,
      size: 10,
      createdAt: new Date(),
    });

    const res = await app.request(`/files/${id}`);
    expect(res.status).toBe(404);
  });

  it('GET /files/:id rejects non-uuid ids', async () => {
    const res = await app.request('/files/not-a-uuid');
    expect(res.status).toBe(400);
  });

  it('POST /files accepts PNG, JPEG, GIF and WebP magic bytes', async () => {
    const cases: Array<{ name: string; bytes: Buffer; mediaType: string }> = [
      {
        name: 'foto.png',
        bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]),
        mediaType: 'image/png',
      },
      {
        name: 'foto.jpg',
        bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
        mediaType: 'image/jpeg',
      },
      {
        name: 'anim.gif',
        bytes: Buffer.from('GIF89a\x01\x00\x01\x00', 'binary'),
        mediaType: 'image/gif',
      },
      {
        name: 'foto.webp',
        bytes: Buffer.concat([
          Buffer.from('RIFF', 'ascii'),
          Buffer.from([0x24, 0x00, 0x00, 0x00]),
          Buffer.from('WEBPVP8 ', 'ascii'),
        ]),
        mediaType: 'image/webp',
      },
    ];

    for (const testCase of cases) {
      const sessionId = randomUUID();
      const res = await app.request('/files', {
        method: 'POST',
        body: buildForm(testCase.bytes, testCase.name, sessionId),
      });
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body).toMatchObject({
        mediaType: testCase.mediaType,
        fileName: testCase.name,
        size: testCase.bytes.byteLength,
        url: `/api/v1/files/${body.id}`,
      });
      expect(typeof body.id).toBe('string');

      const written = await store.readFile(body.id);
      expect(written).toEqual(testCase.bytes);
      expect(fileRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: body.id,
          sessionId,
          mediaType: testCase.mediaType,
          fileName: testCase.name,
          size: testCase.bytes.byteLength,
        }),
      );
    }
  });

  it('POST /files sanitizes fileName basename and length', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const longName = `../../${'a'.repeat(150)}.png`;
    const res = await app.request('/files', {
      method: 'POST',
      body: buildForm(bytes, longName, randomUUID()),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.fileName).not.toContain('/');
    expect(body.fileName).not.toContain('..');
    expect(body.fileName.length).toBe(120);
  });

  it('POST /files rejects a .png with text bytes with 415', async () => {
    const res = await app.request('/files', {
      method: 'POST',
      body: buildForm(Buffer.from('no soy una imagen'), 'falso.png', randomUUID()),
    });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({
      error: 'Unsupported Media Type',
      message: 'Solo se permiten imágenes PNG, JPEG, GIF o WebP',
    });
    expect(fileRepo.create).not.toHaveBeenCalled();
  });

  it('POST /files rejects files above the configured size limit with 413', async () => {
    const original = process.env.MAX_BODY_SIZE;
    process.env.MAX_BODY_SIZE = '1024';
    try {
      const limitedApp = createFileRoute(store, fileRepo);
      const bytes = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(4096, 0x01),
      ]);
      const res = await limitedApp.request('/files', {
        method: 'POST',
        body: buildForm(bytes, 'grande.png', randomUUID()),
      });
      expect(res.status).toBe(413);
      expect(fileRepo.create).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) {
        delete process.env.MAX_BODY_SIZE;
      } else {
        process.env.MAX_BODY_SIZE = original;
      }
    }
  });

  it('POST /files validates sessionId and optional session existence', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const missingSessionId = await app.request('/files', {
      method: 'POST',
      body: buildForm(bytes, 'foto.png', 'not-a-uuid'),
    });
    expect(missingSessionId.status).toBe(400);

    const sessionRepo = {
      create: vi.fn(),
      getById: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      incrementTokens: vi.fn(),
      markRead: vi.fn(),
      delete: vi.fn(),
    } as unknown as SessionRepository;
    vi.mocked(sessionRepo.getById).mockResolvedValue(undefined);
    const appWithSessions = createFileRoute(store, fileRepo, sessionRepo);

    const missingSession = await appWithSessions.request('/files', {
      method: 'POST',
      body: buildForm(bytes, 'foto.png', randomUUID()),
    });
    expect(missingSession.status).toBe(404);

    const sessionId = randomUUID();
    vi.mocked(sessionRepo.getById).mockResolvedValue({
      id: sessionId,
      title: 'Test',
      contextSummary: null,
      lastCompactedMessageId: null,
      modelOverride: null,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      lastReadAt: null,
      lastAssistantMessageAt: null,
      compactionCheckpoint: null,
      branchParentSessionId: null,
      branchedFromMessageId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const ok = await appWithSessions.request('/files', {
      method: 'POST',
      body: buildForm(bytes, 'foto.png', sessionId),
    });
    expect(ok.status).toBe(201);
  });
});
