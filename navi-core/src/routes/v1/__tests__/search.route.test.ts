import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createSearchRoute } from '../search.route.js';
import type { SearchRepository } from '../../../db/repositories/search.repository.js';

function createMockSearchRepository(): SearchRepository {
  return {
    reindexAll: vi.fn(),
    searchGlobal: vi.fn().mockReturnValue({ sessions: [], messages: [] }),
    searchSessionMessages: vi.fn().mockReturnValue([]),
  };
}

describe('createSearchRoute', () => {
  let repo: SearchRepository;
  let app: ReturnType<typeof createSearchRoute>;

  beforeEach(() => {
    vi.clearAllMocks();
    repo = createMockSearchRepository();
    app = createSearchRoute(repo);
  });

  it('GET /search returns sessions and messages hits', async () => {
    const sessionId = randomUUID();
    const messageId = randomUUID();
    vi.mocked(repo.searchGlobal).mockReturnValue({
      sessions: [
        {
          sessionId,
          title: 'Configuración',
          excerpt: '«Configuración» del servidor',
          score: -1.5,
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        },
      ],
      messages: [
        {
          messageId,
          sessionId,
          sessionTitle: 'Configuración',
          role: 'user',
          excerpt: 'La «configuración» inicial',
          score: -0.8,
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
      ],
    });

    const res = await app.request('/search?q=configuracion');

    expect(res.status).toBe(200);
    expect(repo.searchGlobal).toHaveBeenCalledWith('configuracion', {
      limit: 20,
      sessionId: undefined,
    });
    const body = await res.json();
    expect(body).toEqual({
      query: 'configuracion',
      sessions: [
        {
          sessionId,
          title: 'Configuración',
          excerpt: '«Configuración» del servidor',
          score: -1.5,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      messages: [
        {
          messageId,
          sessionId,
          sessionTitle: 'Configuración',
          role: 'user',
          excerpt: 'La «configuración» inicial',
          score: -0.8,
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
    });
  });

  it('GET /search applies limit and sessionId filters', async () => {
    const sessionId = randomUUID();
    const res = await app.request(`/search?q=hola&limit=5&sessionId=${sessionId}`);

    expect(res.status).toBe(200);
    expect(repo.searchGlobal).toHaveBeenCalledWith('hola', {
      limit: 5,
      sessionId,
    });
  });

  it('GET /search rejects an empty or whitespace-only query', async () => {
    const missing = await app.request('/search');
    expect(missing.status).toBe(400);

    const empty = await app.request('/search?q=');
    expect(empty.status).toBe(400);

    const whitespace = await app.request('/search?q=%20%20%20');
    expect(whitespace.status).toBe(400);

    expect(repo.searchGlobal).not.toHaveBeenCalled();
  });

  it('GET /search rejects queries longer than 200 characters', async () => {
    const res = await app.request(`/search?q=${'a'.repeat(201)}`);
    expect(res.status).toBe(400);
    expect(repo.searchGlobal).not.toHaveBeenCalled();
  });

  it('GET /search rejects out-of-range limits and invalid sessionId', async () => {
    expect((await app.request('/search?q=hola&limit=0')).status).toBe(400);
    expect((await app.request('/search?q=hola&limit=51')).status).toBe(400);
    expect((await app.request('/search?q=hola&sessionId=not-a-uuid')).status).toBe(400);
  });
});
