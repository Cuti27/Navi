import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ModelRouter, createModelRouterFromEnv } from '../model-router.js';
import { createProviderFactory } from '../factory-provider.js';
import { SUPPORTED_PROVIDERS } from '../../config/provider.js';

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
    'SELECTABLE_MODELS',
  ];
  for (const name of vars) {
    vi.stubEnv(name, '');
  }
}

describe('createModelRouterFromEnv', () => {
  beforeEach(() => {
    clearProviderEnv();
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('AI_MODEL', 'gpt-4o');
    vi.stubEnv('AI_PROVIDER_API_KEY', 'sk-assistant-secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('resolves the assistant role by default', () => {
    const router = createModelRouterFromEnv();
    const resolved = router.resolve();
    expect(resolved.provider.name).toBe('openai');
    expect(resolved.modelId).toBe('gpt-4o');
    expect(router.resolve('assistant').modelId).toBe('gpt-4o');
  });

  it('inherits coder from assistant when no coder env vars are defined', () => {
    const router = createModelRouterFromEnv();
    const assistant = router.resolve('assistant');
    const coder = router.resolve('coder');
    expect(coder.provider).toBe(assistant.provider);
    expect(coder.modelId).toBe(assistant.modelId);
    expect(router.getStatus().coder.inherited).toBe(true);
  });

  it('creates an independent coder with a different provider', () => {
    vi.stubEnv('CODER_AI_PROVIDER', 'anthropic');
    vi.stubEnv('CODER_AI_MODEL', 'claude-sonnet-4');
    vi.stubEnv('CODER_AI_PROVIDER_API_KEY', 'sk-coder-secret');
    vi.stubEnv('CODER_AI_PROVIDER_API_URL', 'https://anthropic.example.com/v1');

    const router = createModelRouterFromEnv();
    const coder = router.resolve('coder');
    expect(coder.provider.name).toBe('anthropic');
    expect(coder.modelId).toBe('claude-sonnet-4');

    const status = router.getStatus();
    expect(status.assistant).toEqual({
      provider: 'openai',
      model: 'gpt-4o',
      baseUrl: null,
    });
    expect(status.coder).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-4',
      baseUrl: 'https://anthropic.example.com/v1',
      inherited: false,
    });
  });

  it('reuses assistant credentials when coder uses the same provider', () => {
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://proxy.example.com/v1');
    vi.stubEnv('CODER_AI_MODEL', 'gpt-4o-mini');

    const router = createModelRouterFromEnv();
    const coder = router.resolve('coder');
    expect(coder.provider.name).toBe('openai');
    expect(coder.modelId).toBe('gpt-4o-mini');

    const status = router.getStatus();
    expect(status.coder).toEqual({
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: 'https://proxy.example.com/v1',
      inherited: false,
    });
  });

  it('throws a clear error when coder switches provider without a key', () => {
    vi.stubEnv('CODER_AI_PROVIDER', 'anthropic');
    vi.stubEnv('CODER_AI_MODEL', 'claude-sonnet-4');
    expect(() => createModelRouterFromEnv()).toThrow('CODER_AI_PROVIDER_API_KEY is required');
  });

  it('inherits vision from assistant when no vision env vars are defined', () => {
    const router = createModelRouterFromEnv();
    const assistant = router.resolve('assistant');
    const vision = router.resolve('vision');
    expect(vision.provider).toBe(assistant.provider);
    expect(vision.modelId).toBe(assistant.modelId);
    expect(router.hasDedicatedVision()).toBe(false);
    expect(router.getStatus().vision.inherited).toBe(true);
  });

  it('creates a dedicated vision role with VISION_AI_* env vars', () => {
    vi.stubEnv('VISION_AI_PROVIDER', 'google');
    vi.stubEnv('VISION_AI_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('VISION_AI_PROVIDER_API_KEY', 'google-vision-secret');
    vi.stubEnv('VISION_AI_PROVIDER_API_URL', 'https://vision.example.com/v1?key=secret');

    const router = createModelRouterFromEnv();
    const vision = router.resolve('vision');
    expect(vision.provider.name).toBe('google');
    expect(vision.modelId).toBe('gemini-2.5-pro');
    expect(router.hasDedicatedVision()).toBe(true);
    expect(router.getStatus().vision).toEqual({
      provider: 'google',
      model: 'gemini-2.5-pro',
      baseUrl: 'https://vision.example.com/v1',
      inherited: false,
    });
  });

  it('falls back to GOOGLE_GENERATIVE_AI_API_KEY for a dedicated google vision role', () => {
    vi.stubEnv('VISION_AI_PROVIDER', 'google');
    vi.stubEnv('VISION_AI_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'google-env-secret');

    const router = createModelRouterFromEnv();
    expect(router.resolve('vision').provider.name).toBe('google');
  });

  it('throws a clear error when vision switches provider without a key', () => {
    vi.stubEnv('VISION_AI_PROVIDER', 'anthropic');
    vi.stubEnv('VISION_AI_MODEL', 'claude-sonnet-4');
    expect(() => createModelRouterFromEnv()).toThrow('VISION_AI_PROVIDER_API_KEY is required');
  });

  it('returns a null fallback when not configured', () => {
    const router = createModelRouterFromEnv();
    expect(router.getFallback()).toBeNull();
    expect(router.getStatus().fallback).toBeNull();
  });

  it('exposes an active fallback endpoint', () => {
    vi.stubEnv('FALLBACK_AI_PROVIDER', 'opencode');
    vi.stubEnv('FALLBACK_AI_MODEL', 'opencode/gpt-5');
    vi.stubEnv('FALLBACK_AI_PROVIDER_API_KEY', 'sk-fallback-secret');
    vi.stubEnv('FALLBACK_AI_PROVIDER_API_URL', 'https://opencode.example.com');

    const router = createModelRouterFromEnv();
    const fallback = router.getFallback();
    expect(fallback?.provider.name).toBe('opencode');
    expect(fallback?.modelId).toBe('opencode/gpt-5');
    expect(router.getStatus().fallback).toEqual({
      provider: 'opencode',
      model: 'opencode/gpt-5',
      baseUrl: 'https://opencode.example.com',
    });
  });

  it('throws a clear error when fallback is partially configured', () => {
    vi.stubEnv('FALLBACK_AI_PROVIDER', 'anthropic');
    vi.stubEnv('FALLBACK_AI_MODEL', 'claude-sonnet-4');
    expect(() => createModelRouterFromEnv()).toThrow('FALLBACK_AI_PROVIDER_API_KEY is required');
  });

  it('requires the assistant env variables', () => {
    vi.stubEnv('AI_PROVIDER', '');
    expect(() => createModelRouterFromEnv()).toThrow('AI_PROVIDER is required');
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('AI_MODEL', '');
    expect(() => createModelRouterFromEnv()).toThrow('AI_MODEL is required');
    vi.stubEnv('AI_MODEL', 'gpt-4o');
    vi.stubEnv('AI_PROVIDER_API_KEY', '');
    expect(() => createModelRouterFromEnv()).toThrow('AI_PROVIDER_API_KEY is required');
  });

  it('never leaks API keys, credentials or query strings in getStatus()', () => {
    const keys = [
      'sk-assistant-secret',
      'sk-coder-secret',
      'sk-fallback-secret',
      'google-secret-key',
    ];
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://user:pass@proxy.example.com/v1?token=query-secret');
    vi.stubEnv('CODER_AI_PROVIDER', 'google');
    vi.stubEnv('CODER_AI_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('CODER_AI_PROVIDER_API_KEY', keys[1]!);
    vi.stubEnv('CODER_AI_PROVIDER_API_URL', 'https://google.example.com/v1?key=query-secret');
    vi.stubEnv('FALLBACK_AI_PROVIDER', 'anthropic');
    vi.stubEnv('FALLBACK_AI_MODEL', 'claude-sonnet-4');
    vi.stubEnv('FALLBACK_AI_PROVIDER_API_KEY', keys[2]!);

    const router = createModelRouterFromEnv();
    const serialized = JSON.stringify(router.getStatus());

    for (const key of keys) {
      expect(serialized).not.toContain(key);
    }
    expect(serialized).not.toContain('query-secret');
    expect(serialized).not.toContain('pass@');
    expect(router.getStatus().assistant.baseUrl).toBe('https://proxy.example.com/v1');
    expect(router.getStatus().coder.baseUrl).toBe('https://google.example.com/v1');
  });

  it('reports the supported providers in the status contract', () => {
    const router = createModelRouterFromEnv();
    expect(router.getStatus().supportedProviders).toEqual([...SUPPORTED_PROVIDERS]);
  });

  it('parses SELECTABLE_MODELS with and without provider prefix and ignores invalid entries', () => {
    vi.stubEnv(
      'SELECTABLE_MODELS',
      'gpt-4o-mini, openai:gpt-4.1, anthropic:claude-3-5-sonnet, :broken, openai:, unknown:model',
    );

    const router = createModelRouterFromEnv();
    const models = router.listSelectableModels();
    expect(models.map((model) => model.id)).toEqual([
      'openai:gpt-4o',
      'openai:gpt-4o-mini',
      'openai:gpt-4.1',
    ]);
    expect(models.find((model) => model.id === 'openai:gpt-4o-mini')).toEqual({
      id: 'openai:gpt-4o-mini',
      provider: 'openai',
      model: 'gpt-4o-mini',
      label: 'gpt-4o-mini (openai)',
    });
    expect(router.getStatus().selectableModels).toEqual(models);
  });

  it('accepts SELECTABLE_MODELS for configured coder providers', () => {
    vi.stubEnv('CODER_AI_PROVIDER', 'anthropic');
    vi.stubEnv('CODER_AI_MODEL', 'claude-sonnet-4');
    vi.stubEnv('CODER_AI_PROVIDER_API_KEY', 'sk-coder-secret');
    vi.stubEnv('SELECTABLE_MODELS', 'anthropic:claude-3-5-sonnet');

    const router = createModelRouterFromEnv();
    const models = router.listSelectableModels();
    expect(models.map((model) => model.id)).toEqual([
      'openai:gpt-4o',
      'anthropic:claude-sonnet-4',
      'anthropic:claude-3-5-sonnet',
    ]);
    expect(models.at(-1)?.provider).toBe('anthropic');
  });

  it('validates overrides and resolves session models with images and fallbacks', () => {
    vi.stubEnv('VISION_AI_PROVIDER', 'google');
    vi.stubEnv('VISION_AI_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('VISION_AI_PROVIDER_API_KEY', 'google-secret');
    vi.stubEnv('SELECTABLE_MODELS', 'gpt-4o-mini');

    const router = createModelRouterFromEnv();
    expect(router.isValidModelOverride('openai:gpt-4o-mini')).toBe(true);
    expect(router.isValidModelOverride('openai:unknown')).toBe(false);

    const override = router.resolveForSession({ modelOverride: 'openai:gpt-4o-mini' });
    expect(override.provider.name).toBe('openai');
    expect(override.modelId).toBe('gpt-4o-mini');
    expect(override.resolvedId).toBe('openai:gpt-4o-mini');

    const invalid = router.resolveForSession({ modelOverride: 'openai:unknown' });
    expect(invalid.provider.name).toBe('openai');
    expect(invalid.modelId).toBe('gpt-4o');
    expect(invalid.resolvedId).toBe('openai:gpt-4o');

    const vision = router.resolveForSession({ hasImages: true });
    expect(vision.provider.name).toBe('google');
    expect(vision.modelId).toBe('gemini-2.5-pro');
    expect(vision.resolvedId).toBe('google:gemini-2.5-pro');

    const overrideWithImages = router.resolveForSession({
      modelOverride: 'openai:gpt-4o-mini',
      hasImages: true,
    });
    expect(overrideWithImages.modelId).toBe('gpt-4o-mini');
    expect(overrideWithImages.provider.name).toBe('openai');
  });

  it('never exposes secrets in selectableModels', () => {
    vi.stubEnv('AI_PROVIDER_API_KEY', 'sk-assistant-secret');
    vi.stubEnv('SELECTABLE_MODELS', 'gpt-4o-mini,openai:gpt-4.1');
    const router = createModelRouterFromEnv();
    const serialized = JSON.stringify(router.getStatus());
    expect(serialized).not.toContain('sk-assistant-secret');
    for (const model of router.listSelectableModels()) {
      const keys = Object.keys(model).sort();
      expect(keys.every((key) => ['id', 'label', 'model', 'provider', 'role'].includes(key))).toBe(
        true,
      );
      expect(keys).toEqual(expect.arrayContaining(['id', 'label', 'model', 'provider']));
    }
  });
});

describe('ModelRouter constructor', () => {
  it('accepts explicit endpoints and marks an explicit coder as not inherited', () => {
    const assistantProvider = createProviderFactory('openai', 'sk-a');
    const coderProvider = createProviderFactory('anthropic', 'sk-b');
    const router = new ModelRouter({
      assistant: { provider: assistantProvider, modelId: 'gpt-4o', baseUrl: null },
      coder: {
        provider: coderProvider,
        modelId: 'claude-sonnet-4',
        baseUrl: 'https://coder.example.com/v1?secret=1',
      },
    });
    expect(router.resolve('coder').provider.name).toBe('anthropic');
    expect(router.getStatus().coder.inherited).toBe(false);
    expect(router.getStatus().coder.baseUrl).toBe('https://coder.example.com/v1');
  });

  it('sanitizes credentials and query strings in base URLs', () => {
    const provider = createProviderFactory('openai', 'sk-test');
    const router = new ModelRouter({
      assistant: {
        provider,
        modelId: 'gpt-4o',
        baseUrl: 'https://user:pass@api.example.com/v1?api_key=secret#frag',
      },
    });
    const status = router.getStatus();
    expect(status.assistant.baseUrl).toBe('https://api.example.com/v1');
    expect(status.coder.baseUrl).toBe('https://api.example.com/v1');
    expect(status.coder.inherited).toBe(true);
  });

  it('builds a deduplicated selectable catalog from roles and extra models', () => {
    const openai = createProviderFactory('openai', 'sk-openai');
    const google = createProviderFactory('google', 'sk-google');
    const anthropic = createProviderFactory('anthropic', 'sk-anthropic');
    const router = new ModelRouter({
      assistant: { provider: openai, modelId: 'gpt-4o', baseUrl: null },
      coder: { provider: openai, modelId: 'gpt-4o', baseUrl: null },
      vision: { provider: google, modelId: 'gemini-2.5-pro', baseUrl: null },
      fallback: { provider: anthropic, modelId: 'claude-sonnet-4', baseUrl: null },
      extraModels: [
        {
          id: 'openai:gpt-4o',
          provider: 'openai',
          model: 'gpt-4o',
          label: 'duplicado',
        },
        {
          id: 'openai:gpt-4o-mini',
          provider: 'openai',
          model: 'gpt-4o-mini',
          label: 'gpt-4o-mini (openai)',
        },
      ],
    });

    const models = router.listSelectableModels();
    expect(models.map((model) => model.id)).toEqual([
      'openai:gpt-4o',
      'google:gemini-2.5-pro',
      'anthropic:claude-sonnet-4',
      'openai:gpt-4o-mini',
    ]);
    expect(models[0]?.role).toBe('assistant');
    expect(models[1]?.role).toBe('vision');
    expect(models[2]?.role).toBeUndefined();
    expect(models[3]?.role).toBeUndefined();

    models.push({ id: 'x', provider: 'openai', model: 'x', label: 'x' });
    expect(router.listSelectableModels()).toHaveLength(4);

    const resolved = router.resolveForSession({ modelOverride: 'openai:gpt-4o-mini' });
    expect(resolved.provider).toBe(openai);
    expect(resolved.modelId).toBe('gpt-4o-mini');
    expect(resolved.resolvedId).toBe('openai:gpt-4o-mini');
  });
});
