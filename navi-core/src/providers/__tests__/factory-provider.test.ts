import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';

vi.mock('@ai-sdk/openai', () => ({
  createOpenAI: vi.fn().mockReturnValue({ chat: vi.fn() }),
}));
vi.mock('@ai-sdk/anthropic', () => ({
  createAnthropic: vi.fn().mockReturnValue(vi.fn()),
}));
vi.mock('@ai-sdk/google', () => ({
  createGoogleGenerativeAI: vi.fn().mockReturnValue(vi.fn()),
}));

import { createProviderFactory, createProviderFromEnv } from '../factory-provider.js';
import { OpenAIProvider } from '../openai-provider.js';
import { AnthropicProvider } from '../anthropic-provider.js';
import { GoogleProvider } from '../google-provider.js';

const mockedCreateOpenAI = vi.mocked(createOpenAI);
const mockedCreateAnthropic = vi.mocked(createAnthropic);
const mockedCreateGoogle = vi.mocked(createGoogleGenerativeAI);

describe('createProviderFactory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.AI_PROVIDER_API_URL;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("creates an OpenAIProvider for 'openai' without baseURL", () => {
    const provider = createProviderFactory('openai', 'sk-test');
    expect(provider.name).toBe('openai');
    expect(provider).toBeInstanceOf(OpenAIProvider);
    expect(mockedCreateOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'sk-test', baseURL: undefined }),
    );
  });

  it("creates an OpenAIProvider for 'openai' with AI_PROVIDER_API_URL", () => {
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://openrouter.ai/api/v1');
    const provider = createProviderFactory('openai', 'sk-test');
    expect(provider.name).toBe('openai');
    expect(mockedCreateOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'sk-test',
        baseURL: 'https://openrouter.ai/api/v1',
      }),
    );
  });

  it('accepts a baseUrl option override', () => {
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://ignored.example.com');
    createProviderFactory('openai', 'sk-test', { baseUrl: 'http://localhost:11434/v1' });
    expect(mockedCreateOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: 'http://localhost:11434/v1' }),
    );
  });

  it("creates an OpencodeProvider for 'opencode'", () => {
    vi.stubEnv('OPENCODE_CLIENT', 'navi-core');
    const provider = createProviderFactory('opencode', 'sk-test');
    expect(provider.name).toBe('opencode');
    expect(mockedCreateOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-opencode-session': expect.any(String),
          'x-opencode-client': 'navi-core',
        }),
      }),
    );
  });

  it("creates an AnthropicProvider for 'anthropic'", () => {
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://anthropic-proxy.example.com');
    const provider = createProviderFactory('anthropic', 'sk-ant-test');
    expect(provider.name).toBe('anthropic');
    expect(provider).toBeInstanceOf(AnthropicProvider);
    expect(mockedCreateAnthropic).toHaveBeenCalledWith({
      apiKey: 'sk-ant-test',
      baseURL: 'https://anthropic-proxy.example.com',
    });
  });

  it("creates a GoogleProvider for 'google'", () => {
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://generativelanguage.googleapis.com');
    const provider = createProviderFactory('google', 'google-test-key');
    expect(provider.name).toBe('google');
    expect(provider).toBeInstanceOf(GoogleProvider);
    expect(mockedCreateGoogle).toHaveBeenCalledWith({
      apiKey: 'google-test-key',
      baseURL: 'https://generativelanguage.googleapis.com',
    });
  });

  it('throws for unsupported provider', () => {
    expect(() => createProviderFactory('unknown' as never, 'sk-test')).toThrow(
      'Unsupported provider: unknown',
    );
  });

  it('throws for empty string provider', () => {
    expect(() => createProviderFactory('' as never, 'sk-test')).toThrow('Unsupported provider:');
  });
});

describe('createProviderFromEnv', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('AI_PROVIDER_API_KEY', 'sk-test');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', '');
    delete process.env.AI_PROVIDER_API_URL;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('creates provider from env variables', () => {
    const provider = createProviderFromEnv();
    expect(provider.name).toBe('openai');
  });

  it('forwards AI_PROVIDER_API_URL to OpenAIProvider', () => {
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://openrouter.ai/api/v1');
    createProviderFromEnv();
    expect(mockedCreateOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: 'https://openrouter.ai/api/v1' }),
    );
  });

  it('creates an AnthropicProvider from env vars', () => {
    vi.stubEnv('AI_PROVIDER', 'anthropic');
    vi.stubEnv('AI_PROVIDER_API_KEY', 'sk-ant-test');
    const provider = createProviderFromEnv();
    expect(provider.name).toBe('anthropic');
    expect(mockedCreateAnthropic).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'sk-ant-test' }),
    );
  });

  it('creates a GoogleProvider using AI_PROVIDER_API_KEY', () => {
    vi.stubEnv('AI_PROVIDER', 'google');
    vi.stubEnv('AI_PROVIDER_API_KEY', 'google-main-key');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'google-alt-key');
    const provider = createProviderFromEnv();
    expect(provider.name).toBe('google');
    expect(mockedCreateGoogle).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'google-main-key' }),
    );
  });

  it('falls back to GOOGLE_GENERATIVE_AI_API_KEY when AI_PROVIDER is google', () => {
    vi.stubEnv('AI_PROVIDER', 'google');
    vi.stubEnv('AI_PROVIDER_API_KEY', '');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'google-alt-key');
    const provider = createProviderFromEnv();
    expect(provider.name).toBe('google');
    expect(mockedCreateGoogle).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'google-alt-key' }),
    );
  });

  it('does not use GOOGLE_GENERATIVE_AI_API_KEY for other providers', () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('AI_PROVIDER_API_KEY', '');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'google-alt-key');
    expect(() => createProviderFromEnv()).toThrow('AI_PROVIDER_API_KEY is required');
  });

  it('throws when AI_PROVIDER_API_KEY is missing', () => {
    vi.stubEnv('AI_PROVIDER_API_KEY', '');
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', '');
    expect(() => createProviderFromEnv()).toThrow('AI_PROVIDER_API_KEY is required');
  });

  it('throws for unsupported provider from env', () => {
    vi.stubEnv('AI_PROVIDER', 'unknown');
    expect(() => createProviderFromEnv()).toThrow('Unsupported provider: unknown');
  });

  it('creates an OpencodeProvider from env vars', () => {
    vi.stubEnv('AI_PROVIDER', 'opencode');
    vi.stubEnv('AI_PROVIDER_API_URL', 'https://opencode.example.com');
    vi.stubEnv('OPENCODE_SESSION_ID', 'env-session');
    vi.stubEnv('OPENCODE_USER_AGENT', 'navi-core/test');
    vi.stubEnv('OPENCODE_CLIENT', 'navi-core');
    const provider = createProviderFromEnv();
    expect(provider.name).toBe('opencode');
  });
});
