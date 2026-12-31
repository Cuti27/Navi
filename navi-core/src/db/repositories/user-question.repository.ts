import { and, desc, eq } from 'drizzle-orm';
import type { DB } from '../client.js';
import { userQuestions } from '../schema.js';
import type { UserQuestion, NewUserQuestion } from '../schema.js';

export interface AnswerUserQuestionInput {
  selectedOptionId?: string | null;
  answerText?: string | null;
}

export interface UserQuestionRepository {
  create(input: NewUserQuestion): Promise<UserQuestion>;
  getById(id: string): Promise<UserQuestion | undefined>;
  listOpen(): Promise<UserQuestion[]>;
  listBySession(sessionId: string, status?: UserQuestion['status']): Promise<UserQuestion[]>;
  answer(id: string, input: AnswerUserQuestionInput): Promise<UserQuestion>;
  dismiss(id: string): Promise<UserQuestion>;
  withdrawOpenBySession(sessionId: string): Promise<number>;
}

export class DrizzleUserQuestionRepository implements UserQuestionRepository {
  constructor(private readonly db: DB) {}

  async create(input: NewUserQuestion): Promise<UserQuestion> {
    await this.db.insert(userQuestions).values(input);
    const question = await this.getById(input.id);
    if (!question) {
      throw new Error(`Failed to create user question: ${input.id}`);
    }
    return question;
  }

  async getById(id: string): Promise<UserQuestion | undefined> {
    return this.db.query.userQuestions.findFirst({
      where: eq(userQuestions.id, id),
    });
  }

  async listOpen(): Promise<UserQuestion[]> {
    return this.db.query.userQuestions.findMany({
      where: eq(userQuestions.status, 'open'),
      orderBy: [desc(userQuestions.createdAt)],
    });
  }

  async listBySession(sessionId: string, status?: UserQuestion['status']): Promise<UserQuestion[]> {
    const where = status
      ? and(eq(userQuestions.sessionId, sessionId), eq(userQuestions.status, status))
      : eq(userQuestions.sessionId, sessionId);
    return this.db.query.userQuestions.findMany({
      where,
      orderBy: [desc(userQuestions.createdAt)],
    });
  }

  async answer(id: string, input: AnswerUserQuestionInput): Promise<UserQuestion> {
    // Actualización atómica y condicional: solo afecta a filas aún en
    // estado "open". Evita respuestas dobles ante requests concurrentes.
    const updated = await this.db
      .update(userQuestions)
      .set({
        status: 'answered',
        selectedOptionId: input.selectedOptionId ?? null,
        answerText: input.answerText ?? null,
        answeredAt: new Date(),
      })
      .where(and(eq(userQuestions.id, id), eq(userQuestions.status, 'open')))
      .returning()
      .get();

    if (!updated) {
      const existing = await this.getById(id);
      if (!existing) {
        throw new Error(`UserQuestion not found: ${id}`);
      }
      throw new Error(`UserQuestion ${id} is already ${existing.status}`);
    }

    return updated;
  }

  async dismiss(id: string): Promise<UserQuestion> {
    const updated = await this.db
      .update(userQuestions)
      .set({
        status: 'dismissed',
        answeredAt: new Date(),
      })
      .where(and(eq(userQuestions.id, id), eq(userQuestions.status, 'open')))
      .returning()
      .get();

    if (!updated) {
      const existing = await this.getById(id);
      if (!existing) {
        throw new Error(`UserQuestion not found: ${id}`);
      }
      throw new Error(`UserQuestion ${id} is already ${existing.status}`);
    }

    return updated;
  }

  async withdrawOpenBySession(sessionId: string): Promise<number> {
    const updated = await this.db
      .update(userQuestions)
      .set({
        status: 'withdrawn',
        answeredAt: new Date(),
      })
      .where(and(eq(userQuestions.sessionId, sessionId), eq(userQuestions.status, 'open')))
      .returning({ id: userQuestions.id })
      .all();

    return updated.length;
  }
}
