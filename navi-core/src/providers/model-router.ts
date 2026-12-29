import {
  PROVIDER_GOOGLE,
  SUPPORTED_PROVIDERS,
  type ModelRole,
  type ProviderName,
} from '../config/provider.js';
import type { AIProvider } from './ai-provider.js';
import { createProviderFactory } from './factory-provider.js';

export interface ModelEndpoint {
  provider: AIProvider;
  modelId: string;
  baseUrl?: string | null;
}

export interface ModelRouterConfig {
  assistant: ModelEndpoint;
  coder?: ModelEndpoint;
  vision?: ModelEndpoint;
  fallback?: ModelEndpoint | null;
}

export interface ProviderStatus {
  provider: string;
  model: string;
  baseUrl: string | null;
}

export interface CoderProviderStatus extends ProviderStatus {
  inherited: boolean;
}

export interface ProvidersStatus {
  assistant: ProviderStatus;
  coder: CoderProviderStatus;
  vision: CoderProviderStatus;
  fallback: ProviderStatus | null;
  supportedProviders: string[];
}

/**
 * Removes credentials, query strings and fragments from a base URL so it can
 * be exposed safely through status endpoints and logs.
 */
function sanitizeBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    const sanitized = url.toString();
    if (url.pathname === '/' && !trimmed.endsWith('/')) {
      return sanitized.replace(/\/$/, '');
    }
    return sanitized;
  } catch {
    return trimmed.split(/[?#]/)[0] || null;
  }
}

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function toEndpointStatus(endpoint: ModelEndpoint): ProviderStatus {
  return {
    provider: endpoint.provider.name,
    model: endpoint.modelId,
    baseUrl: sanitizeBaseUrl(endpoint.baseUrl),
  };
}

/**
 * Routes model requests to role-specific providers (`assistant`, `coder`,
 * `vision`) and exposes an optional fallback endpoint.
 */
export class ModelRouter {
  private readonly assistant: ModelEndpoint;
  private readonly coder: ModelEndpoint;
  private readonly coderInherited: boolean;
  private readonly vision: ModelEndpoint;
  private readonly visionInherited: boolean;
  private readonly fallback: ModelEndpoint | null;

  constructor(config: ModelRouterConfig) {
    this.assistant = config.assistant;
    if (config.coder) {
      this.coder = config.coder;
      this.coderInherited = false;
    } else {
      this.coder = config.assistant;
      this.coderInherited = true;
    }
    if (config.vision) {
      this.vision = config.vision;
      this.visionInherited = false;
    } else {
      this.vision = config.assistant;
      this.visionInherited = true;
    }
    this.fallback = config.fallback ?? null;
  }

  resolve(role: ModelRole = 'assistant'): { provider: AIProvider; modelId: string } {
    const endpoint =
      role === 'coder' ? this.coder : role === 'vision' ? this.vision : this.assistant;
    return { provider: endpoint.provider, modelId: endpoint.modelId };
  }

  hasDedicatedVision(): boolean {
    return !this.visionInherited;
  }

  getFallback(): { provider: AIProvider; modelId: string } | null {
    if (!this.fallback) {
      return null;
    }
    return { provider: this.fallback.provider, modelId: this.fallback.modelId };
  }

  getStatus(): ProvidersStatus {
    return {
      assistant: toEndpointStatus(this.assistant),
      coder: {
        ...toEndpointStatus(this.coder),
        inherited: this.coderInherited,
      },
      vision: {
        ...toEndpointStatus(this.vision),
        inherited: this.visionInherited,
      },
      fallback: this.fallback ? toEndpointStatus(this.fallback) : null,
      supportedProviders: [...SUPPORTED_PROVIDERS],
    };
  }
}

/**
 * Builds a ModelRouter from environment variables.
 *
 * - Assistant: AI_PROVIDER, AI_MODEL, AI_PROVIDER_API_KEY, AI_PROVIDER_API_URL.
 * - Coder: optional CODER_AI_* variables; inherits assistant when omitted.
 * - Vision: optional VISION_AI_* variables; inherits assistant when omitted.
 * - Fallback: optional FALLBACK_AI_* variables.
 */
export function createModelRouterFromEnv(): ModelRouter {
  const assistantProviderName = readEnv('AI_PROVIDER')?.toLowerCase();
  if (!assistantProviderName) {
    throw new Error('AI_PROVIDER is required');
  }
  const assistantModelId = readEnv('AI_MODEL');
  if (!assistantModelId) {
    throw new Error('AI_MODEL is required');
  }
  const assistantApiKey =
    readEnv('AI_PROVIDER_API_KEY') ??
    (assistantProviderName === PROVIDER_GOOGLE
      ? readEnv('GOOGLE_GENERATIVE_AI_API_KEY')
      : undefined);
  if (!assistantApiKey) {
    throw new Error('AI_PROVIDER_API_KEY is required');
  }
  const assistantBaseUrl = readEnv('AI_PROVIDER_API_URL');
  const assistantProvider = createProviderFactory(
    assistantProviderName as ProviderName,
    assistantApiKey,
    { baseUrl: assistantBaseUrl },
  );

  const assistant: ModelEndpoint = {
    provider: assistantProvider,
    modelId: assistantModelId,
    baseUrl: assistantBaseUrl ?? null,
  };

  const coderProviderEnv = readEnv('CODER_AI_PROVIDER')?.toLowerCase();
  const coderModelEnv = readEnv('CODER_AI_MODEL');
  let coder: ModelEndpoint | undefined;

  if (coderProviderEnv || coderModelEnv) {
    const coderProviderName = coderProviderEnv ?? assistantProviderName;
    const coderModelId = coderModelEnv ?? assistantModelId;
    const sameProvider = coderProviderName === assistantProvider.name;
    const coderApiKey =
      readEnv('CODER_AI_PROVIDER_API_KEY') ?? (sameProvider ? assistantApiKey : undefined);
    if (!coderApiKey) {
      throw new Error('CODER_AI_PROVIDER_API_KEY is required');
    }
    const coderBaseUrl =
      readEnv('CODER_AI_PROVIDER_API_URL') ?? (sameProvider ? assistantBaseUrl : undefined);
    const coderProvider = createProviderFactory(coderProviderName as ProviderName, coderApiKey, {
      baseUrl: coderBaseUrl,
    });
    coder = {
      provider: coderProvider,
      modelId: coderModelId,
      baseUrl: coderBaseUrl ?? null,
    };
  }

  const visionProviderEnv = readEnv('VISION_AI_PROVIDER')?.toLowerCase();
  const visionModelEnv = readEnv('VISION_AI_MODEL');
  let vision: ModelEndpoint | undefined;

  if (visionProviderEnv || visionModelEnv) {
    const visionProviderName = visionProviderEnv ?? assistantProviderName;
    const visionModelId = visionModelEnv ?? assistantModelId;
    const sameProvider = visionProviderName === assistantProvider.name;
    const visionApiKey =
      readEnv('VISION_AI_PROVIDER_API_KEY') ??
      (visionProviderName === PROVIDER_GOOGLE
        ? readEnv('GOOGLE_GENERATIVE_AI_API_KEY')
        : undefined) ??
      (sameProvider ? assistantApiKey : undefined);
    if (!visionApiKey) {
      throw new Error('VISION_AI_PROVIDER_API_KEY is required');
    }
    const visionBaseUrl =
      readEnv('VISION_AI_PROVIDER_API_URL') ?? (sameProvider ? assistantBaseUrl : undefined);
    const visionProvider = createProviderFactory(visionProviderName as ProviderName, visionApiKey, {
      baseUrl: visionBaseUrl,
    });
    vision = {
      provider: visionProvider,
      modelId: visionModelId,
      baseUrl: visionBaseUrl ?? null,
    };
  }

  const fallbackProviderEnv = readEnv('FALLBACK_AI_PROVIDER')?.toLowerCase();
  const fallbackModelEnv = readEnv('FALLBACK_AI_MODEL');
  let fallback: ModelEndpoint | null = null;

  if (fallbackProviderEnv || fallbackModelEnv) {
    if (!fallbackProviderEnv) {
      throw new Error('FALLBACK_AI_PROVIDER is required when FALLBACK_AI_MODEL is set');
    }
    if (!fallbackModelEnv) {
      throw new Error('FALLBACK_AI_MODEL is required when FALLBACK_AI_PROVIDER is set');
    }
    const fallbackApiKey = readEnv('FALLBACK_AI_PROVIDER_API_KEY');
    if (!fallbackApiKey) {
      throw new Error('FALLBACK_AI_PROVIDER_API_KEY is required');
    }
    const fallbackBaseUrl = readEnv('FALLBACK_AI_PROVIDER_API_URL');
    const fallbackProvider = createProviderFactory(
      fallbackProviderEnv as ProviderName,
      fallbackApiKey,
      { baseUrl: fallbackBaseUrl },
    );
    fallback = {
      provider: fallbackProvider,
      modelId: fallbackModelEnv,
      baseUrl: fallbackBaseUrl ?? null,
    };
  }

  return new ModelRouter({ assistant, coder, vision, fallback });
}
