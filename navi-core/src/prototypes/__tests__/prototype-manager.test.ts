import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  PrototypeManager,
  PrototypeError,
  MAX_FILE_BYTES,
  isValidPrototypePin,
} from '../prototype-manager.js';

function createManager(options: ConstructorParameters<typeof PrototypeManager>[0] = {}) {
  return new PrototypeManager(options);
}

async function expectPrototypeError(
  promise: Promise<unknown>,
  code?: string,
  status?: number,
): Promise<PrototypeError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(PrototypeError);
    const prototypeError = err as PrototypeError;
    if (code) expect(prototypeError.code).toBe(code);
    if (status) expect(prototypeError.status).toBe(status);
    return prototypeError;
  }
  throw new Error('Expected promise to reject with PrototypeError');
}

describe('PrototypeManager', () => {
  let workspacesDir: string;
  let manager: PrototypeManager;

  beforeEach(() => {
    workspacesDir = mkdtempSync(path.join(tmpdir(), 'navi-prototypes-'));
    manager = createManager({ workspacesDir });
  });

  afterEach(() => {
    rmSync(workspacesDir, { recursive: true, force: true });
  });

  it('creates protos/ and projects/ directories automatically', () => {
    expect(existsSync(path.join(workspacesDir, 'protos'))).toBe(true);
    expect(existsSync(path.join(workspacesDir, 'projects'))).toBe(true);
  });

  it('accepts valid slugs and rejects invalid ones', async () => {
    const valid = ['abc', 'my-app', 'app-123', 'a1b2c'];
    for (const slug of valid) {
      const created = await manager.create({ slug, title: `Title ${slug}` });
      expect(created.slug).toBe(slug);
      expect(created.entryFile).toBe('index.html');
    }

    const invalid = ['../x', 'Foo', 'a', 'a/b', 'a.b', '-abc', 'abc-', 'a'.repeat(51), ''];
    for (const slug of invalid) {
      await expectPrototypeError(manager.create({ slug, title: 'Test' }), 'invalid_slug', 400);
    }
  });

  it('creates metadata, rejects duplicates with 409 and lists with fileCount', async () => {
    const created = await manager.create({
      slug: 'landing-page',
      title: 'Landing',
      description: 'Demo',
      entryFile: 'home.html',
    });
    expect(created).toMatchObject({
      slug: 'landing-page',
      title: 'Landing',
      description: 'Demo',
      entryFile: 'home.html',
    });
    expect(created.createdAt).toBe(created.updatedAt);

    await expectPrototypeError(
      manager.create({ slug: 'landing-page', title: 'Duplicate' }),
      'conflict',
      409,
    );

    await manager.writeFiles('landing-page', [
      { path: 'home.html', content: '<h1>Hello</h1>' },
      { path: 'styles.css', content: 'body{}' },
    ]);

    const list = await manager.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slug: 'landing-page', fileCount: 2 });

    const details = await manager.get('landing-page');
    expect(details.files).toEqual(['home.html', 'styles.css']);
    expect(await manager.readFile('landing-page', 'home.html')).toBe('<h1>Hello</h1>');

    await expectPrototypeError(manager.get('missing-slug'), 'not_found', 404);
  });

  it('rejects traversal, absolute paths, null bytes and dotfiles', async () => {
    await manager.create({ slug: 'secure-app', title: 'Secure' });
    const invalidPaths = [
      '../secret',
      'sub/../../x',
      '/etc/passwd',
      'C:\\temp\\x',
      'a\\b',
      'file\0name.txt',
      '.env',
      '.git/config',
      '.prototype.json',
      '.htaccess',
      './index.html',
    ];
    for (const relPath of invalidPaths) {
      await expectPrototypeError(
        manager.writeFiles('secure-app', [{ path: relPath, content: 'x' }]),
        'invalid_path',
        400,
      );
      await expectPrototypeError(manager.readFile('secure-app', relPath), 'invalid_path', 400);
      await expectPrototypeError(
        manager.resolveStaticFile('secure-app', relPath),
        'invalid_path',
        400,
      );
    }
  });

  it('rejects outgoing symlinks in read, write and resolveStaticFile', async () => {
    await manager.create({ slug: 'symlink-app', title: 'Symlink' });
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'navi-outside-'));
    try {
      writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP SECRET', 'utf8');
      const prototypeDir = path.join(manager.protosDir, 'symlink-app');
      symlinkSync(outsideDir, path.join(prototypeDir, 'escape'), 'dir');
      symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(prototypeDir, 'leak.txt'), 'file');

      await expectPrototypeError(
        manager.readFile('symlink-app', 'escape/secret.txt'),
        'forbidden',
        403,
      );
      await expectPrototypeError(manager.readFile('symlink-app', 'leak.txt'), 'forbidden', 403);
      await expectPrototypeError(
        manager.writeFiles('symlink-app', [{ path: 'escape/new.txt', content: 'pwned' }]),
        'forbidden',
        403,
      );
      expect(existsSync(path.join(outsideDir, 'new.txt'))).toBe(false);
      await expectPrototypeError(
        manager.resolveStaticFile('symlink-app', 'escape/secret.txt'),
        'forbidden',
        403,
      );

      // A symlink pointing inside the prototype is still allowed.
      writeFileSync(path.join(prototypeDir, 'real.txt'), 'inside', 'utf8');
      symlinkSync(path.join(prototypeDir, 'real.txt'), path.join(prototypeDir, 'alias.txt'));
      expect(await manager.readFile('symlink-app', 'alias.txt')).toBe('inside');
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('enforces per-file, total-size, file-count and prototype-count limits', async () => {
    await manager.create({ slug: 'limits-app', title: 'Limits' });

    await expectPrototypeError(
      manager.writeFiles('limits-app', [
        { path: 'big.txt', content: 'a'.repeat(MAX_FILE_BYTES + 1) },
      ]),
      'limit_exceeded',
      413,
    );

    const largeChunk = 'b'.repeat(MAX_FILE_BYTES);
    const totalFiles = Array.from({ length: 11 }, (_, i) => ({
      path: `chunk-${i}.txt`,
      content: largeChunk,
    }));
    await expectPrototypeError(manager.writeFiles('limits-app', totalFiles), 'limit_exceeded', 413);

    const manyFiles = Array.from({ length: 51 }, (_, i) => ({
      path: `file-${i}.txt`,
      content: 'x',
    }));
    await expectPrototypeError(manager.writeFiles('limits-app', manyFiles), 'limit_exceeded', 413);

    const smallManager = createManager({ workspacesDir, maxPrototypes: 2 });
    await smallManager.create({ slug: 'second-app', title: 'Second' });
    await expectPrototypeError(
      smallManager.create({ slug: 'third-app', title: 'Third' }),
      'limit_exceeded',
      413,
    );
  });

  it('validates every file before writing anything (atomic batch validation)', async () => {
    await manager.create({ slug: 'atomic-app', title: 'Atomic' });
    await manager.writeFiles('atomic-app', [{ path: 'index.html', content: 'original' }]);

    await expectPrototypeError(
      manager.writeFiles('atomic-app', [
        { path: 'first.txt', content: 'first' },
        { path: 'second.txt', content: 'second' },
        { path: '../escape.txt', content: 'bad' },
      ]),
      'invalid_path',
      400,
    );

    const details = await manager.get('atomic-app');
    expect(details.files).toEqual(['index.html']);
    expect(await manager.readFile('atomic-app', 'index.html')).toBe('original');
    expect(existsSync(path.join(manager.workspacesDir, 'protos', 'escape.txt'))).toBe(false);
  });

  it('deletes a prototype and returns 404 afterwards', async () => {
    await manager.create({ slug: 'delete-me', title: 'Delete' });
    await manager.writeFiles('delete-me', [{ path: 'index.html', content: 'hi' }]);
    const prototypeDir = path.join(manager.protosDir, 'delete-me');

    await manager.delete('delete-me');
    expect(existsSync(prototypeDir)).toBe(false);
    await expectPrototypeError(manager.delete('delete-me'), 'not_found', 404);
    await expectPrototypeError(manager.get('delete-me'), 'not_found', 404);
  });

  it('promotes a prototype to projects/<slug> skipping .git and symlinks, and rejects duplicates', async () => {
    await manager.create({ slug: 'promote-me', title: 'Promote' });
    await manager.writeFiles('promote-me', [
      { path: 'index.html', content: '<h1>Promote</h1>' },
      { path: 'assets/app.js', content: 'console.log(1)' },
    ]);
    const prototypeDir = path.join(manager.protosDir, 'promote-me');
    mkdirSync(path.join(prototypeDir, '.git'), { recursive: true });
    writeFileSync(path.join(prototypeDir, '.git', 'config'), 'gitdir', 'utf8');
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'navi-promote-outside-'));
    try {
      writeFileSync(path.join(outsideDir, 'secret.txt'), 'secret', 'utf8');
      symlinkSync(outsideDir, path.join(prototypeDir, 'escape'), 'dir');

      const result = await manager.promote('promote-me');
      expect(result.slug).toBe('promote-me');
      expect(result.projectPath).toBe('projects/promote-me');
      expect(Date.parse(result.promotedAt)).not.toBeNaN();

      const projectDir = path.join(manager.projectsDir, 'promote-me');
      expect(existsSync(path.join(projectDir, 'index.html'))).toBe(true);
      expect(existsSync(path.join(projectDir, 'assets', 'app.js'))).toBe(true);
      expect(existsSync(path.join(projectDir, '.git'))).toBe(false);
      expect(existsSync(path.join(projectDir, 'escape'))).toBe(false);

      await expectPrototypeError(manager.promote('promote-me'), 'conflict', 409);
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }

    await expectPrototypeError(manager.promote('missing-slug'), 'not_found', 404);
  });

  it('validates PIN format with isValidPrototypePin', () => {
    for (const valid of ['1234', 'abcd', 'a-b_c', 'S3cr3t-PIN-9876', 'x'.repeat(32)]) {
      expect(isValidPrototypePin(valid)).toBe(true);
    }
    for (const invalid of ['123', 'a b c d', '', '   ', 'x'.repeat(33), 'ab\tcd', '123\n4']) {
      expect(isValidPrototypePin(invalid)).toBe(false);
    }
  });

  it('sets, verifies and clears PINs without exposing secrets in public metadata', async () => {
    await manager.create({ slug: 'pin-app', title: 'PIN App' });
    await manager.writeFiles('pin-app', [{ path: 'index.html', content: '<h1>PIN</h1>' }]);

    const pin = 'S3cr3t-PIN-9876';
    const set = await manager.setPin('pin-app', pin);
    expect(set).toEqual({ slug: 'pin-app', protected: true });

    const metaPath = path.join(manager.protosDir, 'pin-app', '.prototype.json');
    const raw = readFileSync(metaPath, 'utf8');
    expect(raw).not.toContain(pin);
    const parsed = JSON.parse(raw) as { auth?: { mode?: string; salt?: string; hash?: string } };
    expect(parsed.auth?.mode).toBe('pin');
    expect(parsed.auth?.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(parsed.auth?.hash).toMatch(/^[0-9a-f]{64}$/);

    expect(await manager.verifyPin('pin-app', pin)).toBe(true);
    expect(await manager.verifyPin('pin-app', 'wrong-pin')).toBe(false);

    const authState = await manager.getAuthState('pin-app');
    expect(authState.protected).toBe(true);
    expect(authState.authHash).toBe(parsed.auth?.hash);

    const details = await manager.get('pin-app');
    expect(details.protected).toBe(true);
    expect('auth' in details).toBe(false);
    expect('salt' in details).toBe(false);
    expect('hash' in details).toBe(false);
    expect(JSON.stringify(details)).not.toContain(parsed.auth?.salt ?? '');
    expect(JSON.stringify(details)).not.toContain(parsed.auth?.hash ?? '');

    const list = await manager.list();
    expect(list[0]).toMatchObject({ slug: 'pin-app', protected: true });
    expect('auth' in list[0]).toBe(false);
    expect('salt' in list[0]).toBe(false);
    expect('hash' in list[0]).toBe(false);

    // writeFiles preserves the stored auth configuration.
    await manager.writeFiles('pin-app', [{ path: 'styles.css', content: 'body{}' }]);
    const afterWrite = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      auth?: { mode?: string; hash?: string };
    };
    expect(afterWrite.auth?.mode).toBe('pin');
    expect(afterWrite.auth?.hash).toBe(parsed.auth?.hash);
    expect(await manager.verifyPin('pin-app', pin)).toBe(true);
    expect((await manager.get('pin-app')).protected).toBe(true);

    const cleared = await manager.clearPin('pin-app');
    expect(cleared).toEqual({ slug: 'pin-app', protected: false });
    const clearedRaw = readFileSync(metaPath, 'utf8');
    expect(clearedRaw).not.toContain('auth');
    expect(await manager.verifyPin('pin-app', 'anything')).toBe(true);
    expect(await manager.getAuthState('pin-app')).toEqual({ protected: false });
    expect((await manager.get('pin-app')).protected).toBe(false);
    expect((await manager.list())[0].protected).toBe(false);
  });

  it('rejects invalid PINs and verifies change of auth hash when PIN changes', async () => {
    await manager.create({ slug: 'pin-invalid', title: 'Invalid PIN' });
    for (const invalid of ['123', 'a b c d']) {
      await expectPrototypeError(manager.setPin('pin-invalid', invalid), 'invalid_input', 400);
    }
    expect((await manager.get('pin-invalid')).protected).toBe(false);

    await manager.setPin('pin-invalid', '1234');
    const firstHash = (await manager.getAuthState('pin-invalid')).authHash;
    await manager.setPin('pin-invalid', '5678');
    const secondHash = (await manager.getAuthState('pin-invalid')).authHash;
    expect(firstHash).toBeTruthy();
    expect(secondHash).toBeTruthy();
    expect(secondHash).not.toBe(firstHash);
    expect(await manager.verifyPin('pin-invalid', '1234')).toBe(false);
    expect(await manager.verifyPin('pin-invalid', '5678')).toBe(true);

    await expectPrototypeError(manager.setPin('missing-pin-slug', '1234'), 'not_found', 404);
    await expectPrototypeError(manager.clearPin('missing-pin-slug'), 'not_found', 404);
  });

  it('reads safe archive files excluding dotfiles and symlinks', async () => {
    await manager.create({ slug: 'archive-app', title: 'Archive' });
    await manager.writeFiles('archive-app', [
      { path: 'index.html', content: '<h1>Archive</h1>' },
      { path: 'assets/app.js', content: 'console.log(1)' },
    ]);
    const prototypeDir = path.join(manager.protosDir, 'archive-app');
    mkdirSync(path.join(prototypeDir, '.git'), { recursive: true });
    writeFileSync(path.join(prototypeDir, '.git', 'config'), 'gitdir', 'utf8');
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'navi-archive-outside-'));
    try {
      writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP SECRET', 'utf8');
      symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(prototypeDir, 'leak.txt'));

      const files = await manager.readSafeFilesForArchive('archive-app');
      expect(files.map((file) => file.path)).toEqual(['assets/app.js', 'index.html']);
      expect(files.map((file) => file.content.toString('utf8'))).toEqual([
        'console.log(1)',
        '<h1>Archive</h1>',
      ]);
      expect(files.every((file) => Buffer.isBuffer(file.content))).toBe(true);
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
    await expectPrototypeError(manager.readSafeFilesForArchive('missing-slug'), 'not_found', 404);
  });

  it('persists optional sessionId in metadata and exposes it in list and get', async () => {
    const withSession = await manager.create({
      slug: 'session-app',
      title: 'Session App',
      sessionId: '  session-123  ',
    });
    expect(withSession.sessionId).toBe('session-123');

    const metaPath = path.join(manager.protosDir, 'session-app', '.prototype.json');
    const raw = JSON.parse(readFileSync(metaPath, 'utf8')) as { sessionId?: string };
    expect(raw.sessionId).toBe('session-123');

    expect((await manager.get('session-app')).sessionId).toBe('session-123');
    const list = await manager.list();
    expect(list.find((item) => item.slug === 'session-app')?.sessionId).toBe('session-123');

    const withoutSession = await manager.create({ slug: 'plain-app', title: 'Plain App' });
    expect(withoutSession.sessionId).toBeUndefined();
    expect('sessionId' in withoutSession).toBe(false);
    expect((await manager.get('plain-app')).sessionId).toBeUndefined();

    await manager.writeFiles('session-app', [{ path: 'index.html', content: 'ok' }]);
    expect((await manager.get('session-app')).sessionId).toBe('session-123');
  });

  it('ignores empty or invalid sessionId values when reading metadata', async () => {
    await manager.create({ slug: 'empty-session', title: 'Empty', sessionId: '   ' });
    const metaPath = path.join(manager.protosDir, 'empty-session', '.prototype.json');
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    expect(parsed.sessionId).toBeUndefined();
    expect((await manager.get('empty-session')).sessionId).toBeUndefined();
  });

  it('setSessionId persists and updates the canonical session while preserving auth', async () => {
    await manager.create({ slug: 'canonical-app', title: 'Canonical' });
    await manager.setPin('canonical-app', '2468');

    const updated = await manager.setSessionId('canonical-app', '  session-999  ');
    expect(updated.sessionId).toBe('session-999');

    const metaPath = path.join(manager.protosDir, 'canonical-app', '.prototype.json');
    const raw = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      sessionId?: string;
      auth?: { mode?: string };
      updatedAt?: string;
    };
    expect(raw.sessionId).toBe('session-999');
    expect(raw.auth?.mode).toBe('pin');
    expect(raw.updatedAt).toBe(updated.updatedAt);
    expect(await manager.verifyPin('canonical-app', '2468')).toBe(true);

    const second = await manager.setSessionId('canonical-app', 'session-1000');
    expect(second.sessionId).toBe('session-1000');
    expect((await manager.get('canonical-app')).sessionId).toBe('session-1000');

    await expectPrototypeError(manager.setSessionId('canonical-app', '   '), 'invalid_input', 400);
    await expectPrototypeError(manager.setSessionId('missing-slug', 'session-1'), 'not_found', 404);
  });

  it('listFilesWithSizes returns sizes with entryFile first and rest alphabetically', async () => {
    await manager.create({
      slug: 'sizes-app',
      title: 'Sizes',
      entryFile: 'home.html',
    });
    await manager.writeFiles('sizes-app', [
      { path: 'styles.css', content: 'body{}' },
      { path: 'home.html', content: '<h1>Hello</h1>' },
      { path: 'assets/app.js', content: 'console.log(1)' },
    ]);
    const prototypeDir = path.join(manager.protosDir, 'sizes-app');
    mkdirSync(path.join(prototypeDir, '.git'), { recursive: true });
    writeFileSync(path.join(prototypeDir, '.git', 'config'), 'gitdir', 'utf8');
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'navi-sizes-outside-'));
    try {
      writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP SECRET', 'utf8');
      symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(prototypeDir, 'leak.txt'));

      const files = await manager.listFilesWithSizes('sizes-app');
      expect(files).toEqual([
        { path: 'home.html', size: Buffer.byteLength('<h1>Hello</h1>', 'utf8') },
        { path: 'assets/app.js', size: Buffer.byteLength('console.log(1)', 'utf8') },
        { path: 'styles.css', size: Buffer.byteLength('body{}', 'utf8') },
      ]);
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
    await expectPrototypeError(manager.listFilesWithSizes('missing-slug'), 'not_found', 404);
  });
});
