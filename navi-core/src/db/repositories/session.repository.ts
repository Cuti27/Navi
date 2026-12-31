import type { DB } from '../client.js';
import { sessions } from '../schema.js';
import { eq, sql } from 'drizzle-orm';
import type { Session, NewSession } from '../schema.js';

type SessionUpdate = Partial<
  Pick<
    Session,
    | 'title'
    | 'contextSummary'
    | 'lastCompactedMessageId'
    | 'modelOverride'
    | 'totalInputTokens'
    | 'totalOutputTokens'
    | 'lastReadAt'
    | 'lastAssistantMessageAt'
    | 'compactionCheckpoint'
  >
>;

export interface SessionRepository {
  create(input: NewSession): Promise<Session>;
  getById(id: string): Promise<Session | undefined>;
  list(): Promise<Session[]>;
  update(id: string, data: SessionUpdate): Promise<void>;
  incrementTokens(id: string, inputTokens: number, outputTokens: number): Promise<void>;
  markRead(id: string, at?: Date): Promise<void>;
  delete(id: string): Promise<void>;
}

export class DrizzleSessionRepository implements SessionRepository {
  constructor(private readonly db: DB) {}

  async create(input: NewSession): Promise<Session> {
    await this.db.insert(sessions).values(input);
    const session = await this.getById(input.id);
    if (!session) {
      throw new Error('Failed to create session');
    }
    return session;
  }

  async getById(id: string): Promise<Session | undefined> {
    const result = await this.db.query.sessions.findFirst({
      where: eq(sessions.id, id),
    });
    return result;
  }

  async list(): Promise<Session[]> {
    return this.db.query.sessions.findMany({
      orderBy: (sessions, { desc }) => [desc(sessions.updatedAt)],
    });
  }

  async update(id: string, data: SessionUpdate): Promise<void> {
    await this.db
      .update(sessions)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, id));
  }

  async incrementTokens(id: string, inputTokens: number, outputTokens: number): Promise<void> {
    const safeIn = Number.isFinite(inputTokens) ? Math.max(0, Math.floor(inputTokens)) : 0;
    const safeOut = Number.isFinite(outputTokens) ? Math.max(0, Math.floor(outputTokens)) : 0;
    if (safeIn <= 0 && safeOut <= 0) {
      return;
    }
    await this.db
      .update(sessions)
      .set({
        totalInputTokens: sql`COALESCE(${sessions.totalInputTokens}, 0) + ${safeIn}`,
        totalOutputTokens: sql`COALESCE(${sessions.totalOutputTokens}, 0) + ${safeOut}`,
      })
      .where(eq(sessions.id, id));
  }

  async markRead(id: string, at: Date = new Date()): Promise<void> {
    await this.db.update(sessions).set({ lastReadAt: at }).where(eq(sessions.id, id));
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, id));
  }
}
