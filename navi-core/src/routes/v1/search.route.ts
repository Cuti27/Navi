import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { SearchRepository } from '../../db/repositories/search.repository.js';

const SessionSearchHitSchema = z
  .object({
    sessionId: z.string(),
    title: z.string(),
    excerpt: z.string(),
    score: z.number(),
    updatedAt: z.date(),
  })
  .openapi('SessionSearchHit');

const MessageSearchHitSchema = z
  .object({
    messageId: z.string(),
    sessionId: z.string(),
    sessionTitle: z.string(),
    role: z.enum(['user', 'assistant', 'system', 'tool']),
    excerpt: z.string(),
    score: z.number(),
    createdAt: z.date(),
  })
  .openapi('MessageSearchHit');

const GlobalSearchResponseSchema = z
  .object({
    query: z.string(),
    sessions: z.array(SessionSearchHitSchema),
    messages: z.array(MessageSearchHitSchema),
  })
  .openapi('GlobalSearchResponse');

const SearchQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    sessionId: z.string().uuid().optional(),
  })
  .openapi('SearchQuery');

export function createSearchRoute(searchRepository: SearchRepository) {
  const app = new OpenAPIHono();

  const searchRoute = createRoute({
    method: 'get',
    path: '/search',
    request: {
      query: SearchQuerySchema,
    },
    responses: {
      200: {
        description: 'Global search results across sessions and messages',
        content: {
          'application/json': {
            schema: GlobalSearchResponseSchema,
          },
        },
      },
      400: { description: 'Invalid search query' },
    },
  });

  app.openapi(searchRoute, async (c) => {
    const { q, limit, sessionId } = c.req.valid('query');
    const result = searchRepository.searchGlobal(q, { limit, sessionId });
    return c.json({
      query: q,
      sessions: result.sessions,
      messages: result.messages,
    });
  });

  return app;
}
