import { z, OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { SttStatus } from '../../chat/transcription-service.js';
import type { NtfyStatus } from '../../notifications/ntfy-service.js';
import type { ModelRouter } from '../../providers/model-router.js';

const ProviderStatusSchema = z
  .object({
    provider: z.string(),
    model: z.string(),
    baseUrl: z.string().nullable(),
  })
  .openapi('ProviderStatus');

const CoderProviderStatusSchema = z
  .object({
    provider: z.string(),
    model: z.string(),
    baseUrl: z.string().nullable(),
    inherited: z.boolean(),
  })
  .openapi('CoderProviderStatus');

const SttStatusSchema = z
  .object({
    provider: z.string(),
    enabled: z.boolean(),
    model: z.string().nullable(),
    acceptsRawAudio: z.boolean(),
    vocabularyCount: z.number().optional(),
  })
  .openapi('SttStatus');

const SelectableModelSchema = z
  .object({
    id: z.string(),
    provider: z.string(),
    model: z.string(),
    label: z.string(),
    role: z.enum(['assistant', 'coder', 'vision']).optional(),
  })
  .openapi('SelectableModel');

const NtfyStatusSchema = z
  .object({
    enabled: z.boolean(),
    url: z.string().nullable(),
    topic: z.string().nullable(),
  })
  .openapi('NtfyStatus');

const ProvidersStatusSchema = z
  .object({
    assistant: ProviderStatusSchema,
    coder: CoderProviderStatusSchema,
    vision: CoderProviderStatusSchema,
    fallback: ProviderStatusSchema.nullable(),
    supportedProviders: z.array(z.string()),
    selectableModels: z.array(SelectableModelSchema).optional(),
    stt: SttStatusSchema.optional(),
    ntfy: NtfyStatusSchema.optional(),
  })
  .openapi('ProvidersStatus');

export interface ProviderRouteExtras {
  getSttStatus?: () => SttStatus;
  getNtfyStatus?: () => NtfyStatus;
}

/**
 * Exposes non-sensitive provider routing metadata. The global masterAuth
 * middleware protects this route, and API keys are never included in responses.
 */
export function createProviderRoute(modelRouter: ModelRouter, extras: ProviderRouteExtras = {}) {
  const app = new OpenAPIHono();

  const statusRoute = createRoute({
    method: 'get',
    path: '/providers/status',
    responses: {
      200: {
        description: 'Configured AI providers status without secrets',
        content: {
          'application/json': {
            schema: ProvidersStatusSchema,
          },
        },
      },
    },
  });

  app.openapi(statusRoute, (c) => {
    const status = modelRouter.getStatus();
    const payload = {
      ...status,
      ...(extras.getSttStatus ? { stt: extras.getSttStatus() } : {}),
      ...(extras.getNtfyStatus ? { ntfy: extras.getNtfyStatus() } : {}),
    };
    return c.json(payload, 200);
  });

  return app;
}
