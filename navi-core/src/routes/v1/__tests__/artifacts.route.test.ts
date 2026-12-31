import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createArtifactsRoute } from '../artifacts.route.js';
import type { SessionPrototypeArtifact } from '../artifacts.route.js';
import type { SessionRepository } from '../../../db/repositories/session.repository.js';
import type { FileRepository } from '../../../db/repositories/file.repository.js';
import type { Session } from '../../../db/schema.js';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';

function buildSession(overrides: Partial<Session> = {}): Session {
  return {
    id: SESSION_ID,
    title: 'Sesión de prueba',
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
    createdAt: new Date('2026-01-01T10:00:00Z'),
    updatedAt: new Date('2026-01-01T10:00:00Z'),
    ...overrides,
  };
}

describe('createArtifactsRoute', () => {
  let sessionRepo: SessionRepository;
  let fileRepo: FileRepository;

  beforeEach(() => {
    sessionRepo = {
      create: vi.fn(),
      getById: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      incrementTokens: vi.fn(),
      markRead: vi.fn(),
      delete: vi.fn(),
    };
    fileRepo = {
      create: vi.fn(),
      getById: vi.fn(),
      listBySession: vi.fn(),
    };
  });

  it('returns 404 when the session does not exist', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(undefined);
    const app = createArtifactsRoute({ sessionRepository: sessionRepo, fileRepository: fileRepo });

    const res = await app.request(`/sessions/${SESSION_ID}/artifacts`);
    expect(res.status).toBe(404);
  });

  it('combines session files with url and filtered prototypes', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(buildSession());
    vi.mocked(fileRepo.listBySession!).mockResolvedValue([
      {
        id: 'file-1',
        sessionId: SESSION_ID,
        mediaType: 'image/png',
        fileName: 'captura.png',
        size: 1234,
        createdAt: new Date('2026-01-01T11:00:00Z'),
      },
    ]);
    const prototypes: SessionPrototypeArtifact[] = [
      {
        slug: 'demo-app',
        title: 'Demo app',
        description: 'Prototipo de prueba',
        entryFile: 'index.html',
        fileCount: 3,
        protected: false,
        previewUrl: 'https://preview.example.com/p/demo-app/token/',
        previewExpiresAt: '2026-01-02T11:00:00Z',
        createdAt: '2026-01-01T11:30:00Z',
        updatedAt: '2026-01-01T11:45:00Z',
        files: [
          { path: 'index.html', size: 120 },
          { path: 'styles.css', size: 45 },
        ],
      },
    ];
    const listSessionPrototypes = vi.fn().mockResolvedValue(prototypes);
    const app = createArtifactsRoute({
      sessionRepository: sessionRepo,
      fileRepository: fileRepo,
      listSessionPrototypes,
    });

    const res = await app.request(`/sessions/${SESSION_ID}/artifacts`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sessionId).toBe(SESSION_ID);
    expect(body.files).toHaveLength(1);
    expect(body.files[0]).toMatchObject({
      id: 'file-1',
      mediaType: 'image/png',
      fileName: 'captura.png',
      size: 1234,
      url: '/api/v1/files/file-1',
    });
    expect(body.prototypes).toEqual(prototypes);
    expect(listSessionPrototypes).toHaveBeenCalledWith(SESSION_ID);
    expect(fileRepo.listBySession).toHaveBeenCalledWith(SESSION_ID);
  });

  it('works without listSessionPrototypes and without listBySession', async () => {
    vi.mocked(sessionRepo.getById).mockResolvedValue(buildSession());
    const fileRepoWithoutList: FileRepository = {
      create: vi.fn(),
      getById: vi.fn(),
    };
    const app = createArtifactsRoute({
      sessionRepository: sessionRepo,
      fileRepository: fileRepoWithoutList,
    });

    const res = await app.request(`/sessions/${SESSION_ID}/artifacts`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ sessionId: SESSION_ID, files: [], prototypes: [] });
  });

  it('rejects non-uuid session ids with 400', async () => {
    const app = createArtifactsRoute({ sessionRepository: sessionRepo, fileRepository: fileRepo });
    const res = await app.request('/sessions/not-a-uuid/artifacts');
    expect(res.status).toBe(400);
  });
});
