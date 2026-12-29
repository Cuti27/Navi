import {
  PROVIDER_ANTHROPIC,
  PROVIDER_GOOGLE,
  PROVIDER_OPENAI,
  PROVIDER_OPENCODE,
  type ProviderName,
} from '../config/provider.js';
import { getLogger } from '../logger/logger.js';
import type { AIProvider } from './ai-provider.js';
import { AnthropicProvider } from './anthropic-provider.js';
import { GoogleProvider } from './google-provider.js';
import { OpenAIProvider } from './openai-provider.js';
import { OpencodeProvider } from './opencode-provider.js';

const log = getLogger('provider');

export interface CreateProviderOptions {
  baseUrl?: string;
}

/**
 * Creates an AI provider instance based on environment variables.
 * @returns An instance of the specified AI provider.
 */
export function createProviderFromEnv(): AIProvider {
  const rawName = process.env.AI_PROVIDER ?? '';
  const name = rawName.toLowerCase() as ProviderName;

  let apiKey = process.env.AI_PROVIDER_API_KEY;
  if (!apiKey && name === PROVIDER_GOOGLE) {
    apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  }
  if (!apiKey) {
    throw new Error('AI_PROVIDER_API_KEY is required');
  }

  return createProviderFactory(name, apiKey);
}

/**
 * Creates an AI provider factory based on the given provider name and API key.
 * @param name The name of the AI provider.
 * @param apiKey The API key for the AI provider.
 * @param options Optional overrides (e.g. baseUrl) for the provider.
 * @returns An instance of the specified AI provider.
 * @throws Error if the provider is not supported or not implemented.
 */
export function createProviderFactory(
  name: ProviderName,
  apiKey: string,
  options?: CreateProviderOptions,
): AIProvider {
  log.debug({ provider: name }, 'creating provider');

  const baseUrl = options?.baseUrl ?? process.env.AI_PROVIDER_API_URL;

  switch (name) {
    case PROVIDER_OPENAI:
      return new OpenAIProvider(apiKey, baseUrl);
    case PROVIDER_ANTHROPIC:
      return new AnthropicProvider(apiKey, baseUrl);
    case PROVIDER_GOOGLE:
      return new GoogleProvider(apiKey, baseUrl);
    case PROVIDER_OPENCODE:
      return new OpencodeProvider(
        apiKey,
        baseUrl,
        process.env.OPENCODE_SESSION_ID,
        process.env.OPENCODE_USER_AGENT,
        process.env.OPENCODE_CLIENT,
      );
    default:
      throw new Error(`Unsupported provider: ${String(name)}`);
  }
}
