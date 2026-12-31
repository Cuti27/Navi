import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrototypeManager } from '../../../prototypes/prototype-manager.js';
import { PreviewTokenService } from '../../../preview/preview-token.js';
import type { SessionRepository } from '../../../db/repositories/session.repository.js';
import { createPrototypeRoute } from '../prototype.route.js';

function createMockSessionRepository(): SessionRepository {
  return {
    create: vi.fn(),
    getById: vi.fn(),
    list: vi.fn(),
    update: vi.fn(),
    incrementTokens: vi.fn(),
    markRead: vi.fn(),
    delete: vi.fn(),
  };
}

describe('prototype REST routes', () => {
  let workspacesDir: string;
  let manager: PrototypeManager;
  let tokenService: PreviewTokenService;
  let app: ReturnType<typeof createPrototypeRoute>;

  beforeEach(async () => {
    workspacesDir = mkdtempSync(path.join(tmpdir(), 'navi-prototype-route-'));
    manager = new PrototypeManager({ workspacesDir });
    tokenService = new PreviewTokenService({
      secret: 'route-secret',
      publicUrl: 'https://preview.test',
    });
    app = createPrototypeRoute(manager, tokenService);
    await manager.create({ slug: 'demo-app', title: 'Demo' });
    await manager.writeFiles('demo-app', [{ path: 'index.html', content: '<h1>Demo</h1>' }]);
  });

  afterEach(() => {
    rmSync(workspacesDir, { recursive: true, force: true });
  });

  it('GET /prototypes lists prototypes with signed preview URLs', async () => {
    const res = await app.request('/prototypes');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      slug: 'demo-app',
      title: 'Demo',
      fileCount: 1,
      protected: false,
    });
    expect(body[0].previewUrl).toMatch(
      /^https:\/\/preview\.test\/p\/demo-app\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/$/,
    );
    expect(Date.parse(body[0].previewExpiresAt)).toBeGreaterThan(Date.now());
  });

  it('POST /prototypes/:slug/preview-token signs a fresh URL and returns 404 for unknown slugs', async () => {
    const res = await app.request('/prototypes/demo-app/preview-token', { method: 'POST' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.previewUrl).toMatch(
      /^https:\/\/preview\.test\/p\/demo-app\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/$/,
    );
    const token = body.previewUrl.split('/').slice(-2, -1)[0];
    expect(tokenService.verify('demo-app', token).valid).toBe(true);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());

    const missing = await app.request('/prototypes/missing/preview-token', { method: 'POST' });
    expect(missing.status).toBe(404);
  });

  it('POST /prototypes/:slug/promote promotes, returns 409 on conflict and 404 when missing', async () => {
    const res = await app.request('/prototypes/demo-app/promote', { method: 'POST' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ slug: 'demo-app', projectPath: 'projects/demo-app' });
    expect(Date.parse(body.promotedAt)).not.toBeNaN();

    const conflict = await app.request('/prototypes/demo-app/promote', { method: 'POST' });
    expect(conflict.status).toBe(409);

    const missing = await app.request('/prototypes/missing/promote', { method: 'POST' });
    expect(missing.status).toBe(404);
  });

  it('PUT /prototypes/:slug/pin protects the prototype, DELETE clears it', async () => {
    const invalidPin = await app.request('/prototypes/demo-app/pin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: 'a b c d' }),
    });
    expect(invalidPin.status).toBe(400);
    expect(await invalidPin.json()).toMatchObject({ error: expect.any(String) });

    const missing = await app.request('/prototypes/missing/pin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(missing.status).toBe(404);

    const put = await app.request('/prototypes/demo-app/pin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '2468' }),
    });
    expect(put.status).toBe(200);
    const putBody = await put.json();
    expect(putBody).toEqual({ slug: 'demo-app', protected: true });
    expect(JSON.stringify(putBody)).not.toContain('2468');

    const listProtected = await app.request('/prototypes');
    const protectedBody = (await listProtected.json()) as Array<Record<string, unknown>>;
    expect(protectedBody[0].protected).toBe(true);
    expect(protectedBody[0]).not.toHaveProperty('auth');
    expect(protectedBody[0]).not.toHaveProperty('salt');
    expect(protectedBody[0]).not.toHaveProperty('hash');

    const del = await app.request('/prototypes/demo-app/pin', { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ slug: 'demo-app', protected: false });

    const listCleared = await app.request('/prototypes');
    const clearedBody = (await listCleared.json()) as Array<Record<string, unknown>>;
    expect(clearedBody[0].protected).toBe(false);

    const delMissing = await app.request('/prototypes/missing/pin', { method: 'DELETE' });
    expect(delMissing.status).toBe(404);
  });

  it('GET /prototypes/:slug/download returns a ZIP attachment and 404 when missing', async () => {
    const res = await app.request('/prototypes/demo-app/download');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="demo-app.zip"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 4).toString('hex')).toBe('504b0304');
    expect(bytes.toString('utf8')).toContain('index.html');

    const missing = await app.request('/prototypes/missing/download');
    expect(missing.status).toBe(404);
  });

  it('POST /prototypes/:slug/session creates a canonical session and reuses it', async () => {
    const sessionRepo = createMockSessionRepository();
    vi.mocked(sessionRepo.create).mockResolvedValue({
      id: 'created-session',
      title: 'Prototipo: Demo',
    } as never);
    const route = createPrototypeRoute(manager, tokenService, { sessionRepository: sessionRepo });

    const created = await route.request('/prototypes/demo-app/session', { method: 'POST' });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ sessionId: 'created-session', created: true });
    expect(sessionRepo.create).toHaveBeenCalledWith({
      id: expect.any(String),
      title: 'Prototipo: Demo',
    });
    expect((await manager.get('demo-app')).sessionId).toBe('created-session');

    vi.mocked(sessionRepo.getById).mockResolvedValue({ id: 'created-session' } as never);
    const reused = await route.request('/prototypes/demo-app/session', { method: 'POST' });
    expect(reused.status).toBe(200);
    expect(await reused.json()).toEqual({ sessionId: 'created-session', created: false });
    expect(sessionRepo.create).toHaveBeenCalledTimes(1);

    vi.mocked(sessionRepo.getById).mockResolvedValue(undefined);
    vi.mocked(sessionRepo.create).mockResolvedValue({ id: 'fresh-session' } as never);
    const recreated = await route.request('/prototypes/demo-app/session', { method: 'POST' });
    expect(recreated.status).toBe(200);
    expect(await recreated.json()).toEqual({ sessionId: 'fresh-session', created: true });
    expect((await manager.get('demo-app')).sessionId).toBe('fresh-session');
  });

  it('POST /prototypes/:slug/session handles missing prototypes and missing repository', async () => {
    const sessionRepo = createMockSessionRepository();
    const route = createPrototypeRoute(manager, tokenService, { sessionRepository: sessionRepo });
    const missing = await route.request('/prototypes/missing/session', { method: 'POST' });
    expect(missing.status).toBe(404);

    const noRepo = await app.request('/prototypes/demo-app/session', { method: 'POST' });
    expect(noRepo.status).toBe(503);
  });

  it('GET /prototypes/:slug/file returns content with size and media type', async () => {
    const res = await app.request('/prototypes/demo-app/file?path=index.html');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      slug: 'demo-app',
      path: 'index.html',
      content: '<h1>Demo</h1>',
      size: Buffer.byteLength('<h1>Demo</h1>', 'utf8'),
      mediaType: 'text/html; charset=utf-8',
    });

    const missing = await app.request('/prototypes/demo-app/file?path=missing.html');
    expect(missing.status).toBe(404);

    const invalid = await app.request('/prototypes/demo-app/file?path=..%2Fescape.html');
    expect(invalid.status).toBe(400);

    const missingPath = await app.request('/prototypes/demo-app/file');
    expect(missingPath.status).toBe(400);
  });

  it('DELETE /prototypes/:slug returns 204, 404 afterwards and 400 for invalid slugs', async () => {
    const del = await app.request('/prototypes/demo-app', { method: 'DELETE' });
    expect(del.status).toBe(204);
    expect(await del.text()).toBe('');

    const again = await app.request('/prototypes/demo-app', { method: 'DELETE' });
    expect(again.status).toBe(404);

    const invalid = await app.request('/prototypes/..%2Fbad', { method: 'DELETE' });
    expect([400, 404]).toContain(invalid.status);

    const list = await app.request('/prototypes');
    expect(await list.json()).toEqual([]);
  });
});
