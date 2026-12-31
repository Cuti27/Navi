import { sql } from 'drizzle-orm';
import type { DB } from '../client.js';
import type { Message } from '../schema.js';

export interface SessionSearchHit {
  sessionId: string;
  title: string;
  excerpt: string;
  score: number;
  updatedAt: Date;
}

export interface MessageSearchHit {
  messageId: string;
  sessionId: string;
  sessionTitle: string;
  role: Message['role'];
  excerpt: string;
  score: number;
  createdAt: Date;
}

export interface GlobalSearchResult {
  sessions: SessionSearchHit[];
  messages: MessageSearchHit[];
}

export interface SearchRepository {
  reindexAll(): void;
  searchGlobal(query: string, opts?: { limit?: number; sessionId?: string }): GlobalSearchResult;
  searchSessionMessages(sessionId: string, query: string, limit?: number): MessageSearchHit[];
}

const RESERVED_FTS5_TOKENS = new Set(['AND', 'OR', 'NOT', 'NEAR']);

/**
 * Converts arbitrary user input into a safe FTS5 MATCH expression. Every
 * token is quoted, so reserved operators and punctuation can never break the
 * SQL statement.
 */
export function sanitizeFts5Query(raw: string): string {
  if (typeof raw !== 'string') return '';

  const tokens = raw.match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Set<string>();
  const safeTokens: string[] = [];

  for (const token of tokens) {
    if (RESERVED_FTS5_TOKENS.has(token.toUpperCase())) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const escaped = token.replace(/"/g, '""');
    safeTokens.push(escaped.length >= 3 ? `"${escaped}"*` : `"${escaped}"`);
  }

  return safeTokens.join(' AND ');
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  const numeric = Number(value);
  return new Date((Number.isFinite(numeric) ? numeric : 0) * 1000);
}

function toMessageRole(value: string): Message['role'] {
  if (value === 'user' || value === 'assistant' || value === 'system' || value === 'tool') {
    return value;
  }
  return 'user';
}

type SessionSearchRow = {
  sessionId: string;
  title: string;
  excerpt: string | null;
  score: number;
  updatedAt: number | Date;
};

type MessageSearchRow = {
  messageId: string;
  sessionId: string;
  sessionTitle: string;
  role: string;
  excerpt: string | null;
  score: number;
  createdAt: number | Date;
};

export class DrizzleSearchRepository implements SearchRepository {
  constructor(private readonly db: DB) {
    this.initFts();
  }

  private tableExists(name: string): boolean {
    const rows = this.db.all(
      sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${name}`,
    );
    return rows.length > 0;
  }

  private initFts(): void {
    const hadSessionsFts = this.tableExists('sessions_fts');
    const hadMessagesFts = this.tableExists('messages_fts');

    this.db.run(sql`
      CREATE VIRTUAL TABLE IF NOT EXISTS sessions_fts USING fts5(
        title,
        context_summary,
        content='sessions',
        content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2'
      );
    `);

    this.db.run(sql`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        content,
        content='messages',
        content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2'
      );
    `);

    this.db.run(sql`
      CREATE TRIGGER IF NOT EXISTS sessions_fts_ai AFTER INSERT ON sessions BEGIN
        INSERT INTO sessions_fts(rowid, title, context_summary)
        VALUES (new.rowid, new.title, COALESCE(new.context_summary, ''));
      END;
    `);

    this.db.run(sql`
      CREATE TRIGGER IF NOT EXISTS sessions_fts_ad AFTER DELETE ON sessions BEGIN
        INSERT INTO sessions_fts(sessions_fts, rowid, title, context_summary)
        VALUES (
          'delete',
          old.rowid,
          old.title,
          COALESCE(old.context_summary, '')
        );
      END;
    `);

    this.db.run(sql`
      CREATE TRIGGER IF NOT EXISTS sessions_fts_au AFTER UPDATE ON sessions BEGIN
        INSERT INTO sessions_fts(sessions_fts, rowid, title, context_summary)
        VALUES (
          'delete',
          old.rowid,
          old.title,
          COALESCE(old.context_summary, '')
        );
        INSERT INTO sessions_fts(rowid, title, context_summary)
        VALUES (new.rowid, new.title, COALESCE(new.context_summary, ''));
      END;
    `);

    this.db.run(sql`
      CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, content)
        VALUES (new.rowid, new.content);
      END;
    `);

    this.db.run(sql`
      CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content)
        VALUES ('delete', old.rowid, old.content);
      END;
    `);

    this.db.run(sql`
      CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content)
        VALUES ('delete', old.rowid, old.content);
        INSERT INTO messages_fts(rowid, content)
        VALUES (new.rowid, new.content);
      END;
    `);

    if (!hadSessionsFts || !hadMessagesFts) {
      this.reindexAll();
    }
  }

  reindexAll(): void {
    this.db.run(sql`INSERT INTO sessions_fts(sessions_fts) VALUES('rebuild')`);
    this.db.run(sql`INSERT INTO messages_fts(messages_fts) VALUES('rebuild')`);
  }

  searchGlobal(
    query: string,
    opts: { limit?: number; sessionId?: string } = {},
  ): GlobalSearchResult {
    const safeQuery = sanitizeFts5Query(query);
    if (!safeQuery) {
      return { sessions: [], messages: [] };
    }

    const limit = opts.limit ?? 20;
    if (limit <= 0) {
      return { sessions: [], messages: [] };
    }

    const sessionId = opts.sessionId;

    const sessionRows = this.db.all<SessionSearchRow>(sql`
      SELECT
        s.id AS sessionId,
        s.title AS title,
        snippet(sessions_fts, -1, '«', '»', '...', 20) AS excerpt,
        bm25(sessions_fts) AS score,
        s.updated_at AS updatedAt
      FROM sessions_fts
      JOIN sessions s ON s.rowid = sessions_fts.rowid
      WHERE sessions_fts MATCH ${safeQuery}
      ${sessionId ? sql`AND s.id = ${sessionId}` : sql``}
      ORDER BY bm25(sessions_fts)
      LIMIT ${limit}
    `);

    const messageRows = this.db.all<MessageSearchRow>(sql`
      SELECT
        m.id AS messageId,
        m.session_id AS sessionId,
        s.title AS sessionTitle,
        m.role AS role,
        snippet(messages_fts, 0, '«', '»', '...', 20) AS excerpt,
        bm25(messages_fts) AS score,
        m.created_at AS createdAt
      FROM messages_fts
      JOIN messages m ON m.rowid = messages_fts.rowid
      JOIN sessions s ON s.id = m.session_id
      WHERE messages_fts MATCH ${safeQuery}
      ${sessionId ? sql`AND m.session_id = ${sessionId}` : sql``}
      ORDER BY bm25(messages_fts)
      LIMIT ${limit}
    `);

    return {
      sessions: sessionRows.map((row) => ({
        sessionId: row.sessionId,
        title: row.title,
        excerpt: row.excerpt ?? '',
        score: row.score,
        updatedAt: toDate(row.updatedAt),
      })),
      messages: messageRows.map((row) => ({
        messageId: row.messageId,
        sessionId: row.sessionId,
        sessionTitle: row.sessionTitle,
        role: toMessageRole(row.role),
        excerpt: row.excerpt ?? '',
        score: row.score,
        createdAt: toDate(row.createdAt),
      })),
    };
  }

  searchSessionMessages(sessionId: string, query: string, limit = 8): MessageSearchHit[] {
    return this.searchGlobal(query, { limit, sessionId }).messages;
  }
}
