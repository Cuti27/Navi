import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createProviderRoute } from '../provider.route.js';
import { ModelRouter, createModelRouterFromEnv } from '../../../providers/model-router.js';
import { createProviderFactory } from '../../../providers/factory-provider.js';

function clearProviderEnv() {
  const vars = [
    'AI_PROVIDER',
    'AI_MODEL',
    'AI_PROVIDER_API_KEY',
    'AI_PROVIDER_API_URL',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'CODER_AI_PROVIDER',
    'CODER_AI_MODEL',
    'CODER_AI_PROVIDER_API_URL',
    'CODER_AI_PROVIDER_API_KEY',
    'VISION_AI_PROVIDER',
    'VISION_AI_MODEL',
    'VISION_AI_PROVIDER_API_URL',
    'VISION_AI_PROVIDER_API_KEY',
    'FALLBACK_AI_PROVIDER',
    'FALLBACK_AI_MODEL',
    'FALLBACK_AI_PROVIDER_API_URL',
    'FALLBACK_AI_PROVIDER_API_KEY',
  ];
  for (const name of vars) {
    vi.stubEnv(name, '');
  }
}

describe('createProviderRoute', () => {
  beforeEach(() => {
    clearProviderEnv();
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('AI_MODEL', 'gpt-4o');
    vi.stubEnv('AI_PROVIDER_API_KEY', 'sk-route-assistant-secret');
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://api.example.com/v1?api_key=route-query-secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('GET /providers/status returns 200 with the frozen contract', async () => {
    const router = createModelRouterFromEnv();
    const app = createProviderRoute(router);

    const res = await app.request('/providers/status');
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body).toEqual({
      assistant: {
        provider: 'openai',
        model: 'gpt-4o',
        baseUrl: 'https://api.example.com/v1',
      },
      coder: {
        provider: 'openai',
        model: 'gpt-4o',
        baseUrl: 'https://api.example.com/v1',
        inherited: true,
      },
      vision: {
        provider: 'openai',
        model: 'gpt-4o',
        baseUrl: 'https://api.example.com/v1',
        inherited: true,
      },
      fallback: null,
      supportedProviders: ['openai', 'anthropic', 'opencode', 'google'],
      selectableModels: [
        {
          id: 'openai:gpt-4o',
          provider: 'openai',
          model: 'gpt-4o',
          label: 'gpt-4o (openai)',
          role: 'assistant',
        },
      ],
    });
  });

  it('includes stt and ntfy status when extras are provided without secrets', async () => {
    const provider = createProviderFactory('openai', 'sk-mock');
    const router = new ModelRouter({
      assistant: { provider, modelId: 'mock-model', baseUrl: null },
    });
    const app = createProviderRoute(router, {
      getSttStatus: () => ({
        provider: 'groq',
        enabled: true,
        model: 'whisper-large-v3-turbo',
        acceptsRawAudio: true,
        vocabularyCount: 7,
      }),
      getNtfyStatus: () => ({
        enabled: true,
        url: 'https://ntfy.example.com',
        topic: 'navi',
      }),
    });

    const res = await app.request('/providers/status');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stt).toEqual({
      provider: 'groq',
      enabled: true,
      model: 'whisper-large-v3-turbo',
      acceptsRawAudio: true,
      vocabularyCount: 7,
    });
    expect(body.ntfy).toEqual({
      enabled: true,
      url: 'https://ntfy.example.com',
      topic: 'navi',
    });
  });

  it('includes a dedicated vision role in the status', async () => {
    vi.stubEnv('VISION_AI_PROVIDER', 'google');
    vi.stubEnv('VISION_AI_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'google-vision-secret');

    const router = createModelRouterFromEnv();
    const app = createProviderRoute(router);
    const res = await app.request('/providers/status');
    const body = await res.json();

    expect(body.vision).toEqual({
      provider: 'google',
      model: 'gemini-2.5-pro',
      baseUrl: null,
      inherited: false,
    });
    expect(JSON.stringify(body)).not.toContain('google-vision-secret');
  });

  it('never exposes API keys or sensitive query strings', async () => {
    vi.stubEnv('CODER_AI_PROVIDER', 'anthropic');
    vi.stubEnv('CODER_AI_MODEL', 'claude-sonnet-4');
    vi.stubEnv('CODER_AI_PROVIDER_API_KEY', 'sk-route-coder-secret');
    vi.stubEnv('FALLBACK_AI_PROVIDER', 'google');
    vi.stubEnv('FALLBACK_AI_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('FALLBACK_AI_PROVIDER_API_KEY', 'google-route-secret');
    vi.stubEnv(
      'FALLBACK_AI_PROVIDER_API_URL',
      'https://fallback.example.com/v1?key=fallback-query-secret',
    );

    const router = createModelRouterFromEnv();
    const app = createProviderRoute(router);
    const res = await app.request('/providers/status');
    const raw = await res.text();

    expect(raw).not.toContain('sk-route-assistant-secret');
    expect(raw).not.toContain('sk-route-coder-secret');
    expect(raw).not.toContain('google-route-secret');
    expect(raw).not.toContain('route-query-secret');
    expect(raw).not.toContain('fallback-query-secret');
  });

  it('delegates to the injected router status', async () => {
    const provider = createProviderFactory('openai', 'sk-mock');
    const router = new ModelRouter({
      assistant: { provider, modelId: 'mock-model', baseUrl: null },
    });
    const getStatus = vi.fn(() => router.getStatus());
    const app = createProviderRoute({ getStatus } as unknown as ModelRouter);

    const res = await app.request('/providers/status');
    expect(res.status).toBe(200);
    expect(getStatus).toHaveBeenCalledTimes(1);
    const body = await res.json();
    expect(body.assistant.model).toBe('mock-model');
  });

  it('registers the OpenAPI route schema', async () => {
    const provider = createProviderFactory('openai', 'sk-mock');
    const router = new ModelRouter({
      assistant: { provider, modelId: 'mock-model', baseUrl: null },
    });
    const app = createProviderRoute(router);
    const doc = app.getOpenAPIDocument({
      openapi: '3.0.0',
      info: { version: '1.0.0', title: 'Test' },
    });
    expect(doc.paths['/providers/status']?.get?.responses?.['200']).toBeDefined();
    expect(doc.components?.schemas?.SelectableModel).toBeDefined();
    const responseSchema = doc.paths['/providers/status']?.get?.responses?.['200'] as {
      content?: { 'application/json'?: { schema?: Record<string, unknown> } };
    };
    expect(responseSchema?.content?.['application/json']?.schema).toBeDefined();
  });
});
