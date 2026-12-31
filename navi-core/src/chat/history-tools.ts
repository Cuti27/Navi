import { tool, type Tool } from 'ai';
import { z } from 'zod';
import type { MessageRepository } from '../db/repositories/message.repository.js';
import type { SessionRepository } from '../db/repositories/session.repository.js';
import type { MessageSearchHit, SearchRepository } from '../db/repositories/search.repository.js';

export const HISTORY_READ_ONLY_TOOLS: Set<string> = new Set([
  'history_search',
  'compaction_checkpoint',
]);

export interface HistoryToolsOptions {
  sessionId: string;
  messageRepository: MessageRepository;
  sessionRepository: SessionRepository;
  searchRepository?: SearchRepository;
}

interface FallbackSearchResult {
  messageId: string;
  sessionId: string;
  role: string;
  excerpt: string;
  createdAt: string;
}

type SerializedMessageSearchHit = Omit<MessageSearchHit, 'createdAt'> & { createdAt: string };

type SerializedHistorySearchResult = SerializedMessageSearchHit | FallbackSearchResult;

function serializeCreatedAt(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function foldText(input: string): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  let index = 0;

  for (const char of input) {
    const folded = char
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    for (const foldedChar of folded) {
      text += foldedChar;
      map.push(index);
    }
    index += char.length;
  }

  return { text, map };
}

function tokenizeQuery(query: string): string[] {
  const folded = query
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return folded.match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function createHistoryTools({
  sessionId,
  messageRepository,
  sessionRepository,
  searchRepository,
}: HistoryToolsOptions): Record<string, Tool> {
  return {
    history_search: tool({
      description:
        'Search the full original history of this conversation, including messages that are already compacted. Use it when the user references earlier details that are no longer in the active context window.',
      inputSchema: z.object({
        query: z.string().min(1).max(200).describe('Keywords to search for in the history.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(8)
          .describe('Maximum number of matching messages to return.'),
      }),
      execute: async ({ query, limit }: { query: string; limit: number }) => {
        const maxResults = limit ?? 8;
        let results: SerializedHistorySearchResult[];

        if (searchRepository) {
          results = searchRepository
            .searchSessionMessages(sessionId, query, maxResults)
            .map((hit) => ({ ...hit, createdAt: serializeCreatedAt(hit.createdAt) }));
        } else {
          const messages = await messageRepository.listAllBySessionChronological(sessionId);
          const tokens = tokenizeQuery(query);
          const matches: FallbackSearchResult[] = [];

          if (tokens.length > 0) {
            for (const message of messages) {
              const folded = foldText(message.content);
              if (!tokens.every((token) => folded.text.includes(token))) continue;

              const firstToken = tokens.find((token) => folded.text.includes(token))!;
              const matchIndex = folded.text.indexOf(firstToken);
              const originalIndex = folded.map[matchIndex] ?? 0;
              const start = Math.max(0, originalIndex - 80);
              const end = Math.min(message.content.length, originalIndex + firstToken.length + 120);
              const rawExcerpt = message.content.slice(start, end).trim();
              const excerpt =
                (start > 0 ? '…' : '') + rawExcerpt + (end < message.content.length ? '…' : '');

              matches.push({
                messageId: message.id,
                sessionId: message.sessionId,
                role: message.role,
                excerpt,
                createdAt: serializeCreatedAt(message.createdAt),
              });

              if (matches.length >= maxResults) break;
            }
          }

          results = matches;
        }

        return {
          query,
          count: results.length,
          results,
        };
      },
    }),

    compaction_checkpoint: tool({
      description:
        'Save an explicit summary checkpoint that will be included in the next compaction prompt. Use it to preserve critical facts, decisions or instructions that must survive compaction.',
      inputSchema: z.object({
        summary: z
          .string()
          .min(1)
          .max(4000)
          .describe('Concise checkpoint to carry into the next compaction.'),
      }),
      execute: async ({ summary }: { summary: string }) => {
        const trimmed = summary.trim();
        await sessionRepository.update(sessionId, { compactionCheckpoint: trimmed });
        return { saved: true, length: trimmed.length };
      },
    }),
  };
}
