import type { Dirent } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const MAX_SKILL_BYTES = 64 * 1024;
const MAX_PROMPT_SKILLS = 40;
const SKILL_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface SkillSummary {
  slug: string;
  name: string;
  description: string;
  command: string;
  tags: string[];
}

export interface SkillDocument extends SkillSummary {
  content: string;
}

function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function safeRealpathWithin(root: string, target: string): Promise<string | null> {
  try {
    const resolved = await realpath(target);
    return isWithin(root, resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function splitFrontmatter(content: string): { meta: string; body: string } | null {
  const normalized = content.replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return null;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      return {
        meta: lines.slice(1, i).join('\n'),
        body: lines.slice(i + 1).join('\n'),
      };
    }
  }
  return null;
}

interface ParsedFrontmatter {
  name?: string;
  description?: string;
  command?: string;
  tags: string[];
}

function parseFrontmatter(raw: string): ParsedFrontmatter {
  const parsed: ParsedFrontmatter = { tags: [] };
  let tagsMode = false;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      tagsMode = false;
      continue;
    }
    if (/^\s*-\s+/.test(line) || /^-\s+/.test(line)) {
      if (tagsMode) {
        const tag = stripQuotes(trimmed.replace(/^-\s+/, ''));
        if (tag) parsed.tags.push(tag);
      }
      continue;
    }
    tagsMode = false;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'tags') {
      if (!value) {
        tagsMode = true;
        continue;
      }
      let inline = value;
      if (inline.startsWith('[') && inline.endsWith(']')) {
        inline = inline.slice(1, -1);
      }
      for (const part of inline.split(',')) {
        const tag = stripQuotes(part.trim());
        if (tag) parsed.tags.push(tag);
      }
    } else if (key === 'name' || key === 'description' || key === 'command') {
      parsed[key] = stripQuotes(value);
    }
  }

  return parsed;
}

function firstBodyLine(body: string): string {
  for (const line of body.split(/\r?\n/)) {
    const cleaned = line
      .trim()
      .replace(/^#+\s*/, '')
      .trim();
    if (cleaned) return cleaned;
  }
  return '';
}

function normalizeCommand(command: string | undefined, slug: string): string {
  const normalized = (command ?? '').trim().replace(/^\/+/, '');
  return normalized || slug;
}

function parseSkillDocument(slug: string, raw: string): SkillDocument {
  const split = splitFrontmatter(raw);
  const meta: ParsedFrontmatter = split ? parseFrontmatter(split.meta) : { tags: [] };
  const body = split ? split.body : raw;
  const name = meta.name?.trim() || slug;
  const description = meta.description?.trim() || firstBodyLine(body);
  const command = normalizeCommand(meta.command, slug);
  const tags = [...new Set(meta.tags)];

  return {
    slug,
    name,
    description,
    command,
    tags,
    content: body.trim(),
  };
}

export class SkillStore {
  private cache = new Map<string, SkillDocument>();

  constructor(private readonly skillsDir: string = process.env.SKILLS_DIR ?? './data/skills') {}

  async reload(): Promise<SkillSummary[]> {
    let rootReal: string;
    try {
      rootReal = await realpath(this.skillsDir);
    } catch {
      this.cache = new Map();
      return [];
    }

    let entries: Dirent[];
    try {
      entries = await readdir(rootReal, { withFileTypes: true });
    } catch {
      this.cache = new Map();
      return [];
    }

    const next = new Map<string, SkillDocument>();
    for (const entry of entries) {
      if (!SKILL_SLUG_RE.test(entry.name)) continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

      const dirCandidate = path.join(rootReal, entry.name);
      const dirReal = await safeRealpathWithin(rootReal, dirCandidate);
      if (!dirReal) continue;
      try {
        if (!(await stat(dirReal)).isDirectory()) continue;
      } catch {
        continue;
      }

      const skillFile = path.join(dirReal, 'SKILL.md');
      const skillReal = await safeRealpathWithin(dirReal, skillFile);
      if (!skillReal) continue;
      try {
        const fileStat = await stat(skillReal);
        if (!fileStat.isFile()) continue;
        if (fileStat.size > MAX_SKILL_BYTES) continue;
        const raw = await readFile(skillReal, 'utf8');
        if (Buffer.byteLength(raw, 'utf8') > MAX_SKILL_BYTES) continue;
        next.set(entry.name, parseSkillDocument(entry.name, raw));
      } catch {
        continue;
      }
    }

    this.cache = next;
    return this.list();
  }

  list(): SkillSummary[] {
    return [...this.cache.values()]
      .map((doc) => ({
        slug: doc.slug,
        name: doc.name,
        description: doc.description,
        command: doc.command,
        tags: [...doc.tags],
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(slugOrCommand: string): SkillDocument | undefined {
    const query = slugOrCommand.trim().replace(/^\/+/, '').toLowerCase();
    if (!query) return undefined;
    for (const doc of this.cache.values()) {
      if (doc.slug.toLowerCase() === query || doc.command.toLowerCase() === query) {
        return doc;
      }
    }
    return undefined;
  }

  getPromptIndex(): string {
    return this.list()
      .slice(0, MAX_PROMPT_SKILLS)
      .map((skill) => `- /${skill.command} — ${skill.name}: ${skill.description}`)
      .join('\n');
  }
}
