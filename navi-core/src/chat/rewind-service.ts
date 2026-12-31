import { randomUUID } from 'node:crypto';
import type { MessageRepository } from '../db/repositories/message.repository.js';
import type { SessionRepository } from '../db/repositories/session.repository.js';
import type { Session } from '../db/schema.js';

export type RewindErrorCode = 'not_found' | 'invalid_input';

const STATUS_BY_CODE: Record<RewindErrorCode, 404 | 400> = {
  not_found: 404,
  invalid_input: 400,
};

export class RewindError extends Error {
  readonly code: RewindErrorCode;
  readonly status: 404 | 400;

  constructor(code: RewindErrorCode, message: string) {
    super(message);
    this.name = 'RewindError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
  }
}

export interface RewindServiceOptions {
  sessionRepository: SessionRepository;
  messageRepository: MessageRepository;
}

export interface RewindInput {
  sessionId: string;
  messageId: string;
  title?: string;
}

export interface RewindResult {
  session: Session;
  draftText: string;
  copiedCount: number;
  parentSessionId: string;
  branchedFromMessageId: string;
}

const BRANCH_SUFFIX = ' (rama)';

export class RewindService {
  private readonly sessionRepository: SessionRepository;
  private readonly messageRepository: MessageRepository;

  constructor(options: RewindServiceOptions) {
    this.sessionRepository = options.sessionRepository;
    this.messageRepository = options.messageRepository;
  }

  async rewind({ sessionId, messageId, title }: RewindInput): Promise<RewindResult> {
    if (title !== undefined) {
      const trimmedTitle = title.trim();
      if (trimmedTitle.length === 0 || trimmedTitle.length > 160) {
        throw new RewindError('invalid_input', 'El título debe tener entre 1 y 160 caracteres');
      }
    }

    const session = await this.sessionRepository.getById(sessionId);
    if (!session) {
      throw new RewindError('not_found', 'Sesión no encontrada');
    }

    const allMessages = await this.messageRepository.listAllBySessionChronological(sessionId);
    const targetIndex = allMessages.findIndex((m) => m.id === messageId);
    if (targetIndex < 0) {
      throw new RewindError('not_found', 'Mensaje no encontrado en la sesión');
    }

    const target = allMessages[targetIndex];
    const prefix = allMessages.slice(0, targetIndex);

    const baseTitle = session.title;
    const branchTitle =
      title !== undefined
        ? title.trim()
        : baseTitle.endsWith(BRANCH_SUFFIX)
          ? baseTitle
          : `${baseTitle}${BRANCH_SUFFIX}`;

    const newSession = await this.sessionRepository.create({
      id: randomUUID(),
      title: branchTitle,
      modelOverride: session.modelOverride ?? null,
      branchParentSessionId: session.id,
      branchedFromMessageId: messageId,
    });

    await Promise.all(
      prefix.map((message) =>
        this.messageRepository.create({
          id: randomUUID(),
          sessionId: newSession.id,
          role: message.role,
          content: message.content,
          imageUrl: message.imageUrl,
          toolCalls: message.toolCalls,
          parts: message.parts,
          createdAt: message.createdAt,
        }),
      ),
    );

    const draftText = target.role === 'user' ? target.content : '';

    return {
      session: newSession,
      draftText,
      copiedCount: prefix.length,
      parentSessionId: session.id,
      branchedFromMessageId: messageId,
    };
  }
}
