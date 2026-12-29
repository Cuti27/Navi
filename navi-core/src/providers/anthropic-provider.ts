import type { LanguageModel } from 'ai';
import {
  createAnthropic,
  type AnthropicProvider as AnthropicProviderConfig,
} from '@ai-sdk/anthropic';
import { PROVIDER_ANTHROPIC, type ProviderName } from '../config/provider.js';
import type { AIProvider } from './ai-provider.js';

export class AnthropicProvider implements AIProvider {
  readonly name: ProviderName = PROVIDER_ANTHROPIC;
  private readonly client: AnthropicProviderConfig;

  constructor(apiKey: string, baseUrl?: string) {
    this.client = createAnthropic({
      apiKey,
      baseURL: baseUrl,
    });
  }

  getModel(modelId: string): LanguageModel {
    return this.client(modelId);
  }
}
