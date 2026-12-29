import type { LanguageModel } from 'ai';
import { createGoogleGenerativeAI, type GoogleGenerativeAIProvider } from '@ai-sdk/google';
import { PROVIDER_GOOGLE, type ProviderName } from '../config/provider.js';
import type { AIProvider } from './ai-provider.js';

export class GoogleProvider implements AIProvider {
  readonly name: ProviderName = PROVIDER_GOOGLE;
  private readonly client: GoogleGenerativeAIProvider;

  constructor(apiKey: string, baseUrl?: string) {
    this.client = createGoogleGenerativeAI({
      apiKey,
      baseURL: baseUrl,
    });
  }

  getModel(modelId: string): LanguageModel {
    return this.client(modelId);
  }
}
