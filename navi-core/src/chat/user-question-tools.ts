import { randomUUID } from 'node:crypto';
import { tool, type Tool } from 'ai';
import { z } from 'zod';
import type { UserQuestionRepository } from '../db/repositories/user-question.repository.js';
import type { UserQuestion } from '../db/schema.js';

export const USER_QUESTION_AUTO_APPROVE_TOOLS: Set<string> = new Set(['ask_user']);

export interface CreateUserQuestionToolsOptions {
  sessionId: string;
  userQuestionRepository: UserQuestionRepository;
  onQuestionCreated?: (question: UserQuestion) => void | Promise<void>;
}

const AskUserInputSchema = z.object({
  title: z.string().min(1).max(160),
  prompt: z.string().min(1).max(2000),
  options: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        label: z.string().min(1).max(160),
        description: z.string().max(400).optional(),
      }),
    )
    .max(8)
    .default([]),
  recommendedOptionId: z.string().min(1).max(64).optional(),
  allowFreeText: z.boolean().default(true),
  requiresTap: z.boolean().default(false),
});

export function createUserQuestionTools(
  options: CreateUserQuestionToolsOptions,
): Record<string, Tool> {
  return {
    ask_user: tool({
      description:
        'Haz una pregunta estructurada al usuario cuando necesites una decisión o dato antes de continuar. Devuelve una pregunta abierta en la bandeja del usuario y debes detenerte a esperar su respuesta.',
      inputSchema: AskUserInputSchema,
      execute: async (
        input: z.infer<typeof AskUserInputSchema>,
        execOptions?: { toolCallId?: string },
      ) => {
        const questionOptions = input.options ?? [];
        const allowFreeText = input.allowFreeText ?? true;
        const requiresTap = input.requiresTap ?? false;

        const ids = questionOptions.map((option) => option.id);
        if (new Set(ids).size !== ids.length) {
          return { error: 'Los ids de las opciones deben ser únicos.' };
        }
        if (requiresTap && questionOptions.length < 2) {
          return {
            error: 'requiresTap requiere al menos 2 opciones para mostrar una decisión táctil.',
          };
        }
        if (
          input.recommendedOptionId &&
          !questionOptions.some((option) => option.id === input.recommendedOptionId)
        ) {
          return {
            error: `recommendedOptionId no existe en las opciones: ${input.recommendedOptionId}`,
          };
        }

        const toolCallId =
          typeof execOptions?.toolCallId === 'string' && execOptions.toolCallId.length > 0
            ? execOptions.toolCallId
            : null;

        const created = await options.userQuestionRepository.create({
          id: randomUUID(),
          sessionId: options.sessionId,
          toolCallId,
          title: input.title,
          prompt: input.prompt,
          options: questionOptions,
          recommendedOptionId: input.recommendedOptionId ?? null,
          allowFreeText,
          requiresTap,
          status: 'open',
        });

        try {
          await options.onQuestionCreated?.(created);
        } catch {
          // El callback es notificativo; no debe romper la creación de la pregunta.
        }

        return {
          status: 'awaiting_user_answer',
          questionId: created.id,
          title: created.title,
          options: created.options,
          recommendedOptionId: created.recommendedOptionId,
          allowFreeText: created.allowFreeText,
          requiresTap: created.requiresTap,
          instruction:
            'Detente y espera la respuesta del usuario; no vuelvas a llamar a ask_user para esta misma pregunta.',
        };
      },
    }),
  };
}
