import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { SkillStore } from '../../skills/skill-store.js';

const SkillSummarySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    description: z.string(),
    command: z.string(),
    tags: z.array(z.string()),
  })
  .openapi('SkillSummary');

const SkillDocumentSchema = SkillSummarySchema.extend({
  content: z.string(),
}).openapi('SkillDocument');

const SkillListResponseSchema = z
  .object({
    skills: z.array(SkillSummarySchema),
    count: z.number().int().nonnegative(),
  })
  .openapi('SkillListResponse');

const SkillSlugParamsSchema = z
  .object({
    slug: z.string(),
  })
  .openapi('SkillSlugParams');

const SkillErrorSchema = z
  .object({
    error: z.string(),
  })
  .openapi('SkillError');

export function createSkillRoute(skillStore: SkillStore) {
  const app = new OpenAPIHono();

  const listRoute = createRoute({
    method: 'get',
    path: '/skills',
    responses: {
      200: {
        description: 'List of available skills without markdown bodies',
        content: {
          'application/json': {
            schema: SkillListResponseSchema,
          },
        },
      },
    },
  });

  app.openapi(listRoute, (c) => {
    const skills = skillStore.list();
    return c.json({ skills, count: skills.length }, 200);
  });

  const reloadRoute = createRoute({
    method: 'post',
    path: '/skills/reload',
    responses: {
      200: {
        description: 'Skills reloaded from disk',
        content: {
          'application/json': {
            schema: SkillListResponseSchema,
          },
        },
      },
    },
  });

  app.openapi(reloadRoute, async (c) => {
    const skills = await skillStore.reload();
    return c.json({ skills, count: skills.length }, 200);
  });

  const getRoute = createRoute({
    method: 'get',
    path: '/skills/:slug',
    request: {
      params: SkillSlugParamsSchema,
    },
    responses: {
      200: {
        description: 'Full skill document',
        content: {
          'application/json': {
            schema: SkillDocumentSchema,
          },
        },
      },
      404: {
        description: 'Skill not found',
        content: {
          'application/json': {
            schema: SkillErrorSchema,
          },
        },
      },
    },
  });

  app.openapi(getRoute, (c) => {
    const { slug } = c.req.valid('param');
    const skill = skillStore.get(slug);
    if (!skill) {
      return c.json({ error: `Skill no encontrada: ${slug}` }, 404);
    }
    return c.json(skill, 200);
  });

  return app;
}
