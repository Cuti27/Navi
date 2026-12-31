import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
export const MAX_FILE_BYTES = 512 * 1024;
export const MAX_PROTOTYPE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_PROTOTYPE = 50;
export const MAX_PROTOTYPES = 50;

export interface PrototypeMetadata {
  slug: string;
  title: string;
  description: string;
  entryFile: string;
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
}

interface PrototypeAuthConfig {
  mode: 'pin';
  salt: string;
  hash: string;
  updatedAt: string;
}

interface StoredPrototypeMetadata extends PrototypeMetadata {
  auth?: PrototypeAuthConfig;
}

export interface PrototypeListItem extends PrototypeMetadata {
  fileCount: number;
  protected: boolean;
}

export interface PrototypeDetails extends PrototypeMetadata {
  fileCount: number;
  files: string[];
  protected: boolean;
}

export interface PrototypeFileInput {
  path: string;
  content: string;
}

export interface CreatePrototypeInput {
  slug: string;
  title: string;
  description?: string;
  entryFile?: string;
  sessionId?: string;
}

export interface PromoteResult {
  slug: string;
  projectPath: string;
  promotedAt: string;
}

export interface PrototypeManagerOptions {
  workspacesDir?: string;
  maxFileBytes?: number;
  maxPrototypeBytes?: number;
  maxFilesPerPrototype?: number;
  maxPrototypes?: number;
}

export type PrototypeErrorCode =
  | 'invalid_slug'
  | 'invalid_path'
  | 'invalid_input'
  | 'not_found'
  | 'conflict'
  | 'limit_exceeded'
  | 'forbidden';

const STATUS_BY_CODE: Record<PrototypeErrorCode, number> = {
  invalid_slug: 400,
  invalid_path: 400,
  invalid_input: 400,
  not_found: 404,
  conflict: 409,
  limit_exceeded: 413,
  forbidden: 403,
};

export class PrototypeError extends Error {
  readonly code: PrototypeErrorCode;
  readonly status: number;

  constructor(code: PrototypeErrorCode, message: string) {
    super(message);
    this.name = 'PrototypeError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
  }
}

function isErrno(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}

function isInside(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

export function isValidPrototypeSlug(slug: string): boolean {
  return typeof slug === 'string' && SLUG_REGEX.test(slug);
}

export function isValidPrototypePin(pin: string): boolean {
  return typeof pin === 'string' && /^[\S]{4,32}$/.test(pin);
}

export function validateRelativePath(relPath: string): string {
  if (typeof relPath !== 'string' || relPath.length === 0) {
    throw new PrototypeError('invalid_path', 'Ruta de archivo vacía');
  }
  if (relPath.includes('\0')) {
    throw new PrototypeError('invalid_path', 'La ruta contiene un byte nulo');
  }
  if (relPath.includes('\\')) {
    throw new PrototypeError('invalid_path', 'La ruta contiene separadores no permitidos');
  }
  if (path.posix.isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) {
    throw new PrototypeError('invalid_path', 'La ruta no puede ser absoluta');
  }
  const segments = relPath.split('/');
  for (const segment of segments) {
    if (segment.length === 0) {
      throw new PrototypeError('invalid_path', 'La ruta contiene segmentos vacíos');
    }
    if (segment === '.' || segment === '..') {
      throw new PrototypeError('invalid_path', 'La ruta no puede contener traversal');
    }
    if (segment.startsWith('.')) {
      throw new PrototypeError('invalid_path', 'No se permiten archivos ocultos (dotfiles)');
    }
  }
  return segments.join('/');
}

export class PrototypeManager {
  readonly workspacesDir: string;
  readonly protosDir: string;
  readonly projectsDir: string;
  private readonly maxFileBytes: number;
  private readonly maxPrototypeBytes: number;
  private readonly maxFilesPerPrototype: number;
  private readonly maxPrototypes: number;

  constructor(options: PrototypeManagerOptions = {}) {
    this.workspacesDir = path.resolve(
      options.workspacesDir ?? process.env.WORKSPACES_DIR ?? './data/workspaces',
    );
    this.protosDir = path.join(this.workspacesDir, 'protos');
    this.projectsDir = path.join(this.workspacesDir, 'projects');
    this.maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.maxPrototypeBytes = options.maxPrototypeBytes ?? MAX_PROTOTYPE_BYTES;
    this.maxFilesPerPrototype = options.maxFilesPerPrototype ?? MAX_FILES_PER_PROTOTYPE;
    this.maxPrototypes = options.maxPrototypes ?? MAX_PROTOTYPES;

    mkdirSync(this.protosDir, { recursive: true });
    mkdirSync(this.projectsDir, { recursive: true });
  }

  private assertSlug(slug: string): void {
    if (!isValidPrototypeSlug(slug)) {
      throw new PrototypeError(
        'invalid_slug',
        'Slug inválido: usa minúsculas, números y guiones (3-50 caracteres, sin puntos)',
      );
    }
  }

  private async resolvePrototypeDir(
    slug: string,
  ): Promise<{ protoDir: string; realPrototype: string }> {
    this.assertSlug(slug);
    const realProtos = await realpath(this.protosDir);
    const protoDir = path.join(this.protosDir, slug);
    let realPrototype: string;
    try {
      realPrototype = await realpath(protoDir);
    } catch (err) {
      if (isErrno(err, 'ENOENT')) {
        throw new PrototypeError('not_found', `Prototipo no encontrado: ${slug}`);
      }
      throw err;
    }
    if (!isInside(realProtos, realPrototype)) {
      throw new PrototypeError('forbidden', 'El prototipo apunta fuera de protos/');
    }
    const info = await stat(realPrototype);
    if (!info.isDirectory()) {
      throw new PrototypeError('not_found', `Prototipo no encontrado: ${slug}`);
    }
    return { protoDir, realPrototype };
  }

  private async loadPrototype(slug: string): Promise<{
    metadata: PrototypeMetadata;
    auth?: PrototypeAuthConfig;
    protoDir: string;
    realPrototype: string;
  }> {
    const { protoDir, realPrototype } = await this.resolvePrototypeDir(slug);
    const metaPath = path.join(protoDir, '.prototype.json');
    let realMeta: string;
    try {
      realMeta = await realpath(metaPath);
    } catch (err) {
      if (isErrno(err, 'ENOENT')) {
        throw new PrototypeError('not_found', `Prototipo no encontrado: ${slug}`);
      }
      throw err;
    }
    if (!isInside(realPrototype, realMeta)) {
      throw new PrototypeError('forbidden', 'Los metadatos apuntan fuera del prototipo');
    }
    try {
      const raw = await readFile(realMeta, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PrototypeMetadata> & { auth?: unknown };
      if (
        typeof parsed.slug !== 'string' ||
        typeof parsed.title !== 'string' ||
        typeof parsed.description !== 'string' ||
        typeof parsed.entryFile !== 'string' ||
        typeof parsed.createdAt !== 'string' ||
        typeof parsed.updatedAt !== 'string'
      ) {
        throw new Error('invalid metadata');
      }
      let auth: PrototypeAuthConfig | undefined;
      if (parsed.auth !== undefined) {
        const rawAuth = parsed.auth;
        if (
          typeof rawAuth !== 'object' ||
          rawAuth === null ||
          (rawAuth as Partial<PrototypeAuthConfig>).mode !== 'pin' ||
          typeof (rawAuth as Partial<PrototypeAuthConfig>).salt !== 'string' ||
          typeof (rawAuth as Partial<PrototypeAuthConfig>).hash !== 'string' ||
          typeof (rawAuth as Partial<PrototypeAuthConfig>).updatedAt !== 'string'
        ) {
          throw new Error('invalid auth metadata');
        }
        const validAuth = rawAuth as PrototypeAuthConfig;
        auth = {
          mode: 'pin',
          salt: validAuth.salt,
          hash: validAuth.hash,
          updatedAt: validAuth.updatedAt,
        };
      }
      const parsedSessionId = typeof parsed.sessionId === 'string' ? parsed.sessionId.trim() : '';
      const metadata: PrototypeMetadata = {
        slug: parsed.slug,
        title: parsed.title,
        description: parsed.description,
        entryFile: parsed.entryFile,
        ...(parsedSessionId ? { sessionId: parsedSessionId } : {}),
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
      };
      return { metadata, auth, protoDir, realPrototype };
    } catch {
      throw new PrototypeError('invalid_input', `Metadatos inválidos para ${slug}`);
    }
  }

  private async writeMetadataFile(
    slug: string,
    metadata: PrototypeMetadata,
    auth?: PrototypeAuthConfig,
  ): Promise<void> {
    const stored: StoredPrototypeMetadata = { ...metadata };
    if (auth) {
      stored.auth = auth;
    }
    const metaPath = path.join(this.protosDir, slug, '.prototype.json');
    await writeFile(metaPath, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
  }

  private async resolveSecureTarget(
    slug: string,
    relPath: string,
    mustExist: boolean,
  ): Promise<{ target: string; existed: boolean }> {
    const normalized = validateRelativePath(relPath);
    const { protoDir, realPrototype } = await this.resolvePrototypeDir(slug);
    const lexicalTarget = path.resolve(protoDir, normalized);
    if (!isInside(protoDir, lexicalTarget)) {
      throw new PrototypeError('invalid_path', 'La ruta escapa del prototipo');
    }

    try {
      await lstat(lexicalTarget);
      const realTarget = await realpath(lexicalTarget);
      if (!isInside(realPrototype, realTarget)) {
        throw new PrototypeError('forbidden', 'La ruta real apunta fuera del prototipo');
      }
      return { target: realTarget, existed: true };
    } catch (err) {
      if (err instanceof PrototypeError) throw err;
      if (!isErrno(err, 'ENOENT')) throw err;
      if (mustExist) {
        throw new PrototypeError('not_found', `Archivo no encontrado: ${normalized}`);
      }
    }

    // Target does not exist: walk up to the nearest existing ancestor and
    // resolve it so the remaining nested path still lands inside the real
    // prototype directory.
    let ancestor = path.dirname(lexicalTarget);
    let resolvedAncestor: string | undefined;
    while (ancestor === protoDir || isInside(protoDir, ancestor)) {
      try {
        resolvedAncestor = await realpath(ancestor);
        break;
      } catch (err) {
        if (!isErrno(err, 'ENOENT')) throw err;
        if (ancestor === protoDir) break;
        ancestor = path.dirname(ancestor);
      }
    }
    if (!resolvedAncestor) {
      resolvedAncestor = realPrototype;
      ancestor = protoDir;
    }
    if (!isInside(realPrototype, resolvedAncestor) && resolvedAncestor !== realPrototype) {
      throw new PrototypeError('forbidden', 'El directorio padre apunta fuera del prototipo');
    }
    const suffix = path.relative(ancestor, lexicalTarget);
    const resolvedTarget = path.resolve(resolvedAncestor, suffix);
    if (!isInside(realPrototype, resolvedTarget)) {
      throw new PrototypeError('forbidden', 'La ruta resuelta escapa del prototipo');
    }
    return { target: resolvedTarget, existed: false };
  }

  private async listFilesRecursive(dir: string, base = dir): Promise<string[]> {
    const results: string[] = [];
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return results;
      throw err;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...(await this.listFilesRecursive(full, base)));
      } else if (entry.isFile()) {
        results.push(toPosix(path.relative(base, full)));
      }
    }
    return results.sort((a, b) => a.localeCompare(b));
  }

  async list(): Promise<PrototypeListItem[]> {
    const entries = await readdir(this.protosDir, { withFileTypes: true });
    const items: PrototypeListItem[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (!isValidPrototypeSlug(entry.name)) continue;
      try {
        const { metadata, auth, realPrototype } = await this.loadPrototype(entry.name);
        const files = await this.listFilesRecursive(realPrototype);
        items.push({ ...metadata, fileCount: files.length, protected: Boolean(auth) });
      } catch {
        // Skip folders that are not valid prototypes.
      }
    }
    return items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async get(slug: string): Promise<PrototypeDetails> {
    const { metadata, auth, realPrototype } = await this.loadPrototype(slug);
    const files = await this.listFilesRecursive(realPrototype);
    return { ...metadata, fileCount: files.length, files, protected: Boolean(auth) };
  }

  async setSessionId(slug: string, sessionId: string): Promise<PrototypeMetadata> {
    this.assertSlug(slug);
    const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!trimmed) {
      throw new PrototypeError('invalid_input', 'El sessionId es obligatorio');
    }
    const { metadata, auth } = await this.loadPrototype(slug);
    const nextMeta: PrototypeMetadata = {
      ...metadata,
      sessionId: trimmed,
      updatedAt: new Date().toISOString(),
    };
    await this.writeMetadataFile(slug, nextMeta, auth);
    return nextMeta;
  }

  async listFilesWithSizes(slug: string): Promise<Array<{ path: string; size: number }>> {
    const { metadata, realPrototype } = await this.loadPrototype(slug);
    const files = await this.listFilesRecursive(realPrototype);
    const withSizes: Array<{ path: string; size: number }> = [];
    for (const rel of files) {
      const info = await stat(path.join(realPrototype, rel));
      if (!info.isFile()) continue;
      withSizes.push({ path: rel, size: info.size });
    }
    return withSizes.sort((a, b) => {
      if (a.path === metadata.entryFile) return -1;
      if (b.path === metadata.entryFile) return 1;
      return a.path.localeCompare(b.path);
    });
  }

  async create(input: CreatePrototypeInput): Promise<PrototypeMetadata> {
    this.assertSlug(input.slug);
    if (typeof input.title !== 'string' || input.title.trim().length === 0) {
      throw new PrototypeError('invalid_input', 'El título es obligatorio');
    }
    const description = input.description ?? '';
    if (typeof description !== 'string') {
      throw new PrototypeError('invalid_input', 'La descripción debe ser texto');
    }
    const entryFile = validateRelativePath(input.entryFile ?? 'index.html');

    const existing = await this.list();
    if (existing.length >= this.maxPrototypes) {
      throw new PrototypeError(
        'limit_exceeded',
        `Se alcanzó el máximo de ${this.maxPrototypes} prototipos`,
      );
    }

    const protoDir = path.join(this.protosDir, input.slug);
    try {
      await lstat(protoDir);
      throw new PrototypeError('conflict', `El prototipo ya existe: ${input.slug}`);
    } catch (err) {
      if (err instanceof PrototypeError) throw err;
      if (!isErrno(err, 'ENOENT')) throw err;
    }

    const now = new Date().toISOString();
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
    const metadata: PrototypeMetadata = {
      slug: input.slug,
      title: input.title.trim(),
      description,
      entryFile,
      ...(sessionId ? { sessionId } : {}),
      createdAt: now,
      updatedAt: now,
    };

    await mkdir(protoDir, { recursive: false });
    await writeFile(
      path.join(protoDir, '.prototype.json'),
      `${JSON.stringify(metadata, null, 2)}\n`,
      'utf8',
    );
    return metadata;
  }

  async readFile(slug: string, relPath: string): Promise<string> {
    await this.loadPrototype(slug);
    const { target } = await this.resolveSecureTarget(slug, relPath, true);
    const info = await stat(target);
    if (!info.isFile()) {
      throw new PrototypeError('invalid_path', 'La ruta no es un archivo');
    }
    return await readFile(target, 'utf8');
  }

  async writeFiles(slug: string, files: PrototypeFileInput[]): Promise<PrototypeMetadata> {
    const { metadata, auth, realPrototype } = await this.loadPrototype(slug);
    if (!Array.isArray(files)) {
      throw new PrototypeError('invalid_input', 'files debe ser un array');
    }
    if (files.length === 0) {
      return metadata;
    }

    const pending = new Map<string, { content: string; bytes: number }>();
    for (const file of files) {
      if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') {
        throw new PrototypeError('invalid_input', 'Cada archivo requiere path y content');
      }
      const normalized = validateRelativePath(file.path);
      const bytes = Buffer.byteLength(file.content, 'utf8');
      if (bytes > this.maxFileBytes) {
        throw new PrototypeError(
          'limit_exceeded',
          `El archivo ${normalized} supera el límite de ${this.maxFileBytes} bytes`,
        );
      }
      pending.set(normalized, { content: file.content, bytes });
    }

    const existingFiles = await this.listFilesRecursive(realPrototype);
    const existingSizes = new Map<string, number>();
    for (const rel of existingFiles) {
      const info = await stat(path.join(realPrototype, rel));
      existingSizes.set(rel, info.size);
    }

    const unionFiles = new Set([...existingFiles, ...pending.keys()]);
    if (unionFiles.size > this.maxFilesPerPrototype) {
      throw new PrototypeError(
        'limit_exceeded',
        `El prototipo supera el máximo de ${this.maxFilesPerPrototype} archivos`,
      );
    }

    let totalBytes = 0;
    for (const rel of unionFiles) {
      const pendingFile = pending.get(rel);
      if (pendingFile) {
        totalBytes += pendingFile.bytes;
      } else {
        totalBytes += existingSizes.get(rel) ?? 0;
      }
    }
    if (totalBytes > this.maxPrototypeBytes) {
      throw new PrototypeError(
        'limit_exceeded',
        `El prototipo supera el límite de ${this.maxPrototypeBytes} bytes`,
      );
    }

    // Validate every destination before touching the filesystem so a failure
    // on a later file never leaves earlier files written (atomic validation).
    const resolvedTargets: Array<{ target: string; content: string }> = [];
    for (const [rel, data] of pending.entries()) {
      const { target } = await this.resolveSecureTarget(slug, rel, false);
      resolvedTargets.push({ target, content: data.content });
    }

    for (const { target, content } of resolvedTargets) {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    }

    const updated: PrototypeMetadata = {
      ...metadata,
      updatedAt: new Date().toISOString(),
    };
    await this.writeMetadataFile(slug, updated, auth);
    return updated;
  }

  async setPin(slug: string, pin: string): Promise<{ slug: string; protected: true }> {
    const { metadata } = await this.loadPrototype(slug);
    if (!isValidPrototypePin(pin)) {
      throw new PrototypeError(
        'invalid_input',
        'PIN inválido: usa entre 4 y 32 caracteres visibles sin espacios',
      );
    }
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(pin, salt, 32).toString('hex');
    const auth: PrototypeAuthConfig = {
      mode: 'pin',
      salt,
      hash,
      updatedAt: new Date().toISOString(),
    };
    await this.writeMetadataFile(slug, metadata, auth);
    return { slug, protected: true };
  }

  async clearPin(slug: string): Promise<{ slug: string; protected: false }> {
    const { metadata } = await this.loadPrototype(slug);
    await this.writeMetadataFile(slug, metadata);
    return { slug, protected: false };
  }

  async verifyPin(slug: string, pin: string): Promise<boolean> {
    const { auth } = await this.loadPrototype(slug);
    if (!auth) return true;
    if (typeof pin !== 'string') return false;
    const computed = scryptSync(pin, auth.salt, 32);
    const expected = Buffer.from(auth.hash, 'hex');
    if (expected.length !== computed.length) return false;
    return timingSafeEqual(expected, computed);
  }

  async getAuthState(slug: string): Promise<{ protected: boolean; authHash?: string }> {
    const { auth } = await this.loadPrototype(slug);
    return auth ? { protected: true, authHash: auth.hash } : { protected: false };
  }

  async readSafeFilesForArchive(slug: string): Promise<Array<{ path: string; content: Buffer }>> {
    const { realPrototype } = await this.loadPrototype(slug);
    const files = await this.listFilesRecursive(realPrototype);
    const result: Array<{ path: string; content: Buffer }> = [];
    for (const rel of files) {
      const target = path.join(realPrototype, rel);
      const info = await lstat(target);
      if (!info.isFile() || info.isSymbolicLink()) continue;
      result.push({ path: rel, content: await readFile(target) });
    }
    return result;
  }

  async delete(slug: string): Promise<void> {
    const { protoDir } = await this.loadPrototype(slug);
    await rm(protoDir, { recursive: true, force: false });
  }

  async promote(slug: string): Promise<PromoteResult> {
    const { realPrototype } = await this.loadPrototype(slug);
    const realProjects = await realpath(this.projectsDir);
    const dest = path.join(realProjects, slug);
    if (!isInside(realProjects, dest)) {
      throw new PrototypeError('forbidden', 'El destino escapa de projects/');
    }
    try {
      await lstat(dest);
      throw new PrototypeError('conflict', `El proyecto ya existe: projects/${slug}`);
    } catch (err) {
      if (err instanceof PrototypeError) throw err;
      if (!isErrno(err, 'ENOENT')) throw err;
    }

    await mkdir(dest, { recursive: true });
    try {
      await this.copyDirectorySafe(realPrototype, dest);
    } catch (err) {
      await rm(dest, { recursive: true, force: true }).catch(() => {});
      throw err;
    }

    return {
      slug,
      projectPath: `projects/${slug}`,
      promotedAt: new Date().toISOString(),
    };
  }

  private async copyDirectorySafe(srcDir: string, destDir: string): Promise<void> {
    const entries = await readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      if (entry.isSymbolicLink()) continue;
      const src = path.join(srcDir, entry.name);
      const dest = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        await mkdir(dest, { recursive: true });
        await this.copyDirectorySafe(src, dest);
      } else if (entry.isFile()) {
        await copyFile(src, dest);
      }
    }
  }

  async resolveStaticFile(slug: string, relPath: string): Promise<string> {
    await this.loadPrototype(slug);
    const { target } = await this.resolveSecureTarget(slug, relPath, true);
    const info = await stat(target);
    if (!info.isFile()) {
      throw new PrototypeError('not_found', 'Archivo no encontrado');
    }
    return target;
  }
}
