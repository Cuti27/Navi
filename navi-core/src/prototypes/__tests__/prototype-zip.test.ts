import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { PrototypeManager, PrototypeError } from '../prototype-manager.js';
import { createPrototypeZip } from '../prototype-zip.js';

interface ZipEntry {
  path: string;
  content: Buffer;
  method: number;
}

function parseZip(buffer: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + 4 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const uncompressedSize = buffer.readUInt32LE(offset + 22);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const dataStart = offset + 30 + nameLength + extraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    const content = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed);
    expect(content.length).toBe(uncompressedSize);
    entries.push({ path: name, content, method });
    offset = dataStart + compressedSize;
  }
  return entries;
}

describe('createPrototypeZip', () => {
  let workspacesDir: string;
  let manager: PrototypeManager;

  beforeEach(async () => {
    workspacesDir = mkdtempSync(path.join(tmpdir(), 'navi-prototype-zip-'));
    manager = new PrototypeManager({ workspacesDir });
    await manager.create({ slug: 'zip-app', title: 'Zip App' });
    await manager.writeFiles('zip-app', [
      { path: 'index.html', content: '<!doctype html><h1>Hola ZIP</h1>' },
      { path: 'assets/styles.css', content: 'body { color: #d97757; }' },
      { path: 'assets/app.js', content: 'console.log("zip");' },
    ]);
  });

  afterEach(() => {
    rmSync(workspacesDir, { recursive: true, force: true });
  });

  it('creates a valid PKZIP archive with exact paths and contents', async () => {
    const zip = await createPrototypeZip(manager, 'zip-app');
    expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304');

    const entries = parseZip(zip);
    expect(entries.map((entry) => entry.path)).toEqual([
      'assets/app.js',
      'assets/styles.css',
      'index.html',
    ]);
    const byPath = new Map(entries.map((entry) => [entry.path, entry.content.toString('utf8')]));
    expect(byPath.get('index.html')).toBe('<!doctype html><h1>Hola ZIP</h1>');
    expect(byPath.get('assets/styles.css')).toBe('body { color: #d97757; }');
    expect(byPath.get('assets/app.js')).toBe('console.log("zip");');

    // End of central directory signature is present at the end of the archive.
    expect(zip.subarray(zip.length - 22, zip.length - 18).toString('hex')).toBe('504b0506');
    // Central directory signature exists too.
    expect(zip.includes(Buffer.from([0x50, 0x4b, 0x01, 0x02]))).toBe(true);
  });

  it('excludes .prototype.json, dotfiles and symlinks', async () => {
    const prototypeDir = path.join(manager.protosDir, 'zip-app');
    mkdirSync(path.join(prototypeDir, '.git'), { recursive: true });
    writeFileSync(path.join(prototypeDir, '.git', 'config'), 'gitdir', 'utf8');
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'navi-zip-outside-'));
    try {
      writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP SECRET', 'utf8');
      symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(prototypeDir, 'leak.txt'));

      const zip = await createPrototypeZip(manager, 'zip-app');
      const paths = parseZip(zip).map((entry) => entry.path);
      expect(paths).toEqual(['assets/app.js', 'assets/styles.css', 'index.html']);
      expect(paths).not.toContain('.prototype.json');
      expect(paths).not.toContain('.git/config');
      expect(paths).not.toContain('leak.txt');
      expect(zip.toString('utf8')).not.toContain('TOP SECRET');
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('rejects unknown prototypes with not_found', async () => {
    await expect(createPrototypeZip(manager, 'missing-slug')).rejects.toBeInstanceOf(
      PrototypeError,
    );
    await expect(createPrototypeZip(manager, 'missing-slug')).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });
});
