import { eq, desc, asc, sql } from 'drizzle-orm';
import type { DB } from '../client.js';
import { messages } from '../schema.js';
import type { Message, NewMessage } from '../schema.js';

export interface MessageRepository {
  create(input: NewMessage): Promise<Message>;
  listBySession(sessionId: string, limit?: number): Promise<Message[]>;
  listBySessionChronological(sessionId: string, limit?: number): Promise<Message[]>;
  listAllBySessionChronological(sessionId: string): Promise<Message[]>;
}

export class DrizzleMessageRepository implements MessageRepository {
  constructor(private readonly db: DB) {}

  async create(input: NewMessage): Promise<Message> {
    await this.db.insert(messages).values(input);
    const message = await this.db.query.messages.findFirst({
      where: eq(messages.id, input.id),
    });
    if (!message) {
      throw new Error('Failed to create message');
    }
    return message;
  }

  async listBySession(sessionId: string, limit = 20): Promise<Message[]> {
    if (limit <= 0) return [];
    return this.db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(desc(messages.createdAt), desc(sql`rowid`))
      .limit(limit);
  }

  async listBySessionChronological(sessionId: string, limit = 100): Promise<Message[]> {
    if (limit <= 0) return [];
    const rows = await this.db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(desc(messages.createdAt), desc(sql`rowid`))
      .limit(limit);
    return rows.reverse();
  }

  async listAllBySessionChronological(sessionId: string): Promise<Message[]> {
    return this.db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(asc(messages.createdAt), asc(sql`rowid`));
  }
}
