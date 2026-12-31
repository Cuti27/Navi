import type { DB } from '../client.js';
import { files } from '../schema.js';
import { desc, eq } from 'drizzle-orm';
import type { File, NewFile } from '../schema.js';

export interface FileRepository {
  create(input: NewFile): Promise<File>;
  getById(id: string): Promise<File | undefined>;
  listBySession?(sessionId: string): Promise<File[]>;
}

export class DrizzleFileRepository implements FileRepository {
  constructor(private readonly db: DB) {}

  async create(input: NewFile): Promise<File> {
    await this.db.insert(files).values(input);
    const file = await this.getById(input.id);
    if (!file) {
      throw new Error('Failed to create file');
    }
    return file;
  }

  async getById(id: string): Promise<File | undefined> {
    const result = await this.db.query.files.findFirst({
      where: eq(files.id, id),
    });
    return result;
  }

  async listBySession(sessionId: string): Promise<File[]> {
    return this.db.query.files.findMany({
      where: eq(files.sessionId, sessionId),
      orderBy: [desc(files.createdAt)],
    });
  }
}
