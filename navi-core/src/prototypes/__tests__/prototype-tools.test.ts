import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrototypeManager } from '../prototype-manager.js';
import { createPrototypeTools, PROTOTYPE_READ_AND_SANDBOX_TOOLS } from '../prototype-tools.js';
import { PreviewTokenService } from '../../preview/preview-token.js';

type ExecutableTool = {
  inputSchema?: { safeParse: (value: unknown) => { success: boolean } };
  execute?: (input: unknown) => Promise<unknown>;
};

describe('prototype agent tools', () => {
  let workspacesDir: string;
  let manager: PrototypeManager;
  let tokenService: PreviewTokenService;
  let tools: Record<string, ExecutableTool>;

  beforeEach(() => {
    workspacesDir = mkdtempSync(path.join(tmpdir(), 'navi-prototype-tools-'));
    manager = new PrototypeManager({ workspacesDir });
    tokenService = new PreviewTokenService({
      secret: 'tools-secret',
      publicUrl: 'https://preview.test',
    });
    tools = createPrototypeTools(manager, tokenService) as Record<string, ExecutableTool>;
  });

  afterEach(() => {
    rmSync(workspacesDir, { recursive: true, force: true });
  });

  it('exposes exactly the six auto-approved sandbox tools', () => {
    expect([...PROTOTYPE_READ_AND_SANDBOX_TOOLS].sort()).toEqual(
      [
        'prototype_create',
        'prototype_get_preview_url',
        'prototype_list',
        'prototype_read_file',
        'prototype_set_pin',
        'prototype_write_files',
      ].sort(),
    );
    expect(PROTOTYPE_READ_AND_SANDBOX_TOOLS.has('prototype_delete')).toBe(false);
    expect(PROTOTYPE_READ_AND_SANDBOX_TOOLS.has('prototype_promote')).toBe(false);
  });

  it('creates all eight tools with inputSchema definitions', () => {
    expect(Object.keys(tools).sort()).toEqual(
      [
        'prototype_create',
        'prototype_delete',
        'prototype_get_preview_url',
        'prototype_list',
        'prototype_promote',
        'prototype_read_file',
        'prototype_set_pin',
        'prototype_write_files',
      ].sort(),
    );
    for (const tool of Object.values(tools)) {
      expect(tool.inputSchema).toBeDefined();
      expect(tool.execute).toBeTypeOf('function');
    }
    expect(tools.prototype_write_files.inputSchema?.safeParse({ slug: 'abc', files: [] })).toEqual(
      expect.objectContaining({ success: false }),
    );
  });

  it('supports the create → write batch → read → preview → list flow', async () => {
    const created = await tools.prototype_create.execute?.({
      slug: 'coffee-shop',
      title: 'Coffee Shop',
    });
    expect(created).toMatchObject({ slug: 'coffee-shop', title: 'Coffee Shop' });

    const written = await tools.prototype_write_files.execute?.({
      slug: 'coffee-shop',
      files: [
        { path: 'index.html', content: '<link rel="stylesheet" href="./styles.css">' },
        { path: 'styles.css', content: 'body{}' },
        { path: 'app.js', content: 'console.log(1)' },
      ],
    });
    expect(written).toMatchObject({ slug: 'coffee-shop', fileCount: 3 });
    expect((written as { files: string[] }).files).toEqual(['app.js', 'index.html', 'styles.css']);

    const read = await tools.prototype_read_file.execute?.({
      slug: 'coffee-shop',
      path: 'styles.css',
    });
    expect(read).toEqual({ slug: 'coffee-shop', path: 'styles.css', content: 'body{}' });

    const preview = (await tools.prototype_get_preview_url.execute?.({
      slug: 'coffee-shop',
    })) as { previewUrl: string; expiresAt: string };
    expect(preview.previewUrl).toMatch(
      /^https:\/\/preview\.test\/p\/coffee-shop\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/$/,
    );
    const token = preview.previewUrl.split('/').slice(-2, -1)[0];
    expect(tokenService.verify('coffee-shop', token).valid).toBe(true);

    const listed = (await tools.prototype_list.execute?.({})) as {
      count: number;
      prototypes: unknown[];
    };
    expect(listed.count).toBe(1);
    expect(listed.prototypes).toHaveLength(1);
  });

  it('returns structured errors for invalid writes and traversal', async () => {
    await tools.prototype_create.execute?.({ slug: 'safe-app', title: 'Safe' });
    const bad = await tools.prototype_write_files.execute?.({
      slug: 'safe-app',
      files: [{ path: '../escape.html', content: 'nope' }],
    });
    expect(bad).toMatchObject({ error: expect.stringContaining('traversal') });

    const dotfile = await tools.prototype_write_files.execute?.({
      slug: 'safe-app',
      files: [{ path: '.env', content: 'NOPE=1' }],
    });
    expect(dotfile).toMatchObject({ error: expect.any(String) });
  });

  it('sets and clears a prototype PIN without leaking the secret', async () => {
    await tools.prototype_create.execute?.({ slug: 'pin-tool-app', title: 'PIN Tool' });
    await tools.prototype_write_files.execute?.({
      slug: 'pin-tool-app',
      files: [{ path: 'index.html', content: 'hi' }],
    });

    const set = await tools.prototype_set_pin.execute?.({
      slug: 'pin-tool-app',
      pin: '9876',
    });
    expect(set).toEqual({ slug: 'pin-tool-app', protected: true });
    expect(JSON.stringify(set)).not.toContain('9876');

    const listed = (await tools.prototype_list.execute?.({})) as {
      prototypes: Array<{ slug: string; protected: boolean }>;
    };
    expect(listed.prototypes[0]).toMatchObject({ slug: 'pin-tool-app', protected: true });

    const invalid = await tools.prototype_set_pin.execute?.({
      slug: 'pin-tool-app',
      pin: '12',
    });
    expect(invalid).toMatchObject({ error: expect.any(String) });

    const clearedOmitted = await tools.prototype_set_pin.execute?.({ slug: 'pin-tool-app' });
    expect(clearedOmitted).toEqual({ slug: 'pin-tool-app', protected: false });

    await tools.prototype_set_pin.execute?.({ slug: 'pin-tool-app', pin: '4321' });
    const clearedEmpty = await tools.prototype_set_pin.execute?.({
      slug: 'pin-tool-app',
      pin: '',
    });
    expect(clearedEmpty).toEqual({ slug: 'pin-tool-app', protected: false });

    const missing = await tools.prototype_set_pin.execute?.({
      slug: 'missing-slug',
      pin: '1234',
    });
    expect(missing).toMatchObject({ error: expect.any(String) });
  });

  it('promotes and deletes through the HITL tools', async () => {
    await tools.prototype_create.execute?.({ slug: 'promote-app', title: 'Promote' });
    await tools.prototype_write_files.execute?.({
      slug: 'promote-app',
      files: [{ path: 'index.html', content: 'hi' }],
    });

    const promoted = await tools.prototype_promote.execute?.({ slug: 'promote-app' });
    expect(promoted).toMatchObject({
      slug: 'promote-app',
      projectPath: 'projects/promote-app',
    });

    const deleted = await tools.prototype_delete.execute?.({ slug: 'promote-app' });
    expect(deleted).toEqual({ deleted: true, slug: 'promote-app' });

    const missing = await tools.prototype_read_file.execute?.({
      slug: 'promote-app',
      path: 'index.html',
    });
    expect(missing).toMatchObject({ error: expect.any(String) });
  });

  it('propagates the optional sessionId when creating through tools', async () => {
    const scopedTools = createPrototypeTools(manager, tokenService, {
      sessionId: 'session-abc',
    }) as Record<string, ExecutableTool>;
    const created = await scopedTools.prototype_create.execute?.({
      slug: 'scoped-app',
      title: 'Scoped',
    });
    expect(created).toMatchObject({ slug: 'scoped-app', sessionId: 'session-abc' });

    const details = await manager.get('scoped-app');
    expect(details.sessionId).toBe('session-abc');

    const legacy = await tools.prototype_create.execute?.({
      slug: 'legacy-app',
      title: 'Legacy',
    });
    expect(legacy).toMatchObject({ slug: 'legacy-app' });
    expect((legacy as { sessionId?: string }).sessionId).toBeUndefined();
  });

  it('binds sessionId on first write_files without overwriting an existing session', async () => {
    await tools.prototype_create.execute?.({ slug: 'legacy-write', title: 'Legacy Write' });
    const scopedTools = createPrototypeTools(manager, tokenService, {
      sessionId: 'session-write',
    }) as Record<string, ExecutableTool>;

    const written = await scopedTools.prototype_write_files.execute?.({
      slug: 'legacy-write',
      files: [{ path: 'index.html', content: '<h1>Hola</h1>' }],
    });
    expect(written).toMatchObject({ slug: 'legacy-write', sessionId: 'session-write' });
    expect((await manager.get('legacy-write')).sessionId).toBe('session-write');

    await scopedTools.prototype_write_files.execute?.({
      slug: 'legacy-write',
      files: [{ path: 'styles.css', content: 'body{}' }],
    });
    expect((await manager.get('legacy-write')).sessionId).toBe('session-write');

    await manager.create({
      slug: 'preset-session',
      title: 'Preset',
      sessionId: 'original-session',
    });
    const preserved = await scopedTools.prototype_write_files.execute?.({
      slug: 'preset-session',
      files: [{ path: 'index.html', content: 'ok' }],
    });
    expect(preserved).toMatchObject({ slug: 'preset-session', sessionId: 'original-session' });
    expect((await manager.get('preset-session')).sessionId).toBe('original-session');
  });
});
