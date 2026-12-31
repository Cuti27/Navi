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

export interface SelectableModel {
  id: string;
  provider: ProviderName;
  model: string;
  label: string;
  role?: ModelRole;
}

export interface ModelRouterConfig {
  assistant: ModelEndpoint;
  coder?: ModelEndpoint;
  vision?: ModelEndpoint;
  fallback?: ModelEndpoint | null;
  extraModels?: SelectableModel[];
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
  selectableModels?: SelectableModel[];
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
  private readonly selectableModels: SelectableModel[] = [];
  private readonly endpointByProvider = new Map<ProviderName, ModelEndpoint>();
  private readonly endpointByModelId = new Map<string, ModelEndpoint>();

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

    const registerEndpoint = (endpoint: ModelEndpoint | null | undefined) => {
      if (!endpoint) return;
      const providerName = endpoint.provider.name;
      if (!this.endpointByProvider.has(providerName)) {
        this.endpointByProvider.set(providerName, endpoint);
      }
    };
    registerEndpoint(this.assistant);
    registerEndpoint(config.coder);
    registerEndpoint(config.vision);
    registerEndpoint(this.fallback);

    const seenIds = new Set<string>();
    const addModel = (model: SelectableModel, endpoint?: ModelEndpoint) => {
      if (seenIds.has(model.id)) return;
      seenIds.add(model.id);
      this.selectableModels.push(model);
      if (endpoint) {
        this.endpointByModelId.set(model.id, endpoint);
      }
    };
    const toSelectable = (endpoint: ModelEndpoint, role?: ModelRole): SelectableModel => ({
      id: `${endpoint.provider.name}:${endpoint.modelId}`,
      provider: endpoint.provider.name,
      model: endpoint.modelId,
      label: `${endpoint.modelId} (${endpoint.provider.name})`,
      ...(role ? { role } : {}),
    });

    addModel(toSelectable(this.assistant, 'assistant'), this.assistant);
    if (!this.coderInherited) {
      addModel(toSelectable(this.coder, 'coder'), this.coder);
    }
    if (!this.visionInherited) {
      addModel(toSelectable(this.vision, 'vision'), this.vision);
    }
    if (this.fallback) {
      addModel(toSelectable(this.fallback), this.fallback);
    }
    for (const extra of config.extraModels ?? []) {
      const endpoint = this.endpointByProvider.get(extra.provider);
      addModel(
        {
          id: extra.id,
          provider: extra.provider,
          model: extra.model,
          label: extra.label,
          ...(extra.role ? { role: extra.role } : {}),
        },
        endpoint,
      );
    }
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

  listSelectableModels(): SelectableModel[] {
    return this.selectableModels.map((model) => ({ ...model }));
  }

  isValidModelOverride(override: string): boolean {
    return this.selectableModels.some((model) => model.id === override);
  }

  resolveForSession(opts: { modelOverride?: string | null; hasImages?: boolean }): {
    provider: AIProvider;
    modelId: string;
    resolvedId: string;
  } {
    const override = opts.modelOverride?.trim();
    if (override) {
      const model = this.selectableModels.find((entry) => entry.id === override);
      if (model) {
        const endpoint =
          this.endpointByModelId.get(model.id) ?? this.endpointByProvider.get(model.provider);
        if (endpoint) {
          return {
            provider: endpoint.provider,
            modelId: model.model,
            resolvedId: model.id,
          };
        }
      }
    }

    if (opts.hasImages) {
      return {
        provider: this.vision.provider,
        modelId: this.vision.modelId,
        resolvedId: `${this.vision.provider.name}:${this.vision.modelId}`,
      };
    }

    return {
      provider: this.assistant.provider,
      modelId: this.assistant.modelId,
      resolvedId: `${this.assistant.provider.name}:${this.assistant.modelId}`,
    };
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
      selectableModels: this.listSelectableModels(),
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

  const configuredProviders = new Set<ProviderName>([assistant.provider.name]);
  if (coder) configuredProviders.add(coder.provider.name);
  if (vision) configuredProviders.add(vision.provider.name);
  if (fallback) configuredProviders.add(fallback.provider.name);

  const extraModels: SelectableModel[] = [];
  const rawSelectableModels = readEnv('SELECTABLE_MODELS');
  if (rawSelectableModels) {
    for (const rawEntry of rawSelectableModels.split(',')) {
      const entry = rawEntry.trim();
      if (!entry) continue;
      const separator = entry.indexOf(':');
      const rawProvider = separator === -1 ? assistantProviderName : entry.slice(0, separator);
      const modelId = (separator === -1 ? entry : entry.slice(separator + 1)).trim();
      const providerName = rawProvider.trim().toLowerCase();
      if (!modelId || !providerName) continue;
      if (!SUPPORTED_PROVIDERS.includes(providerName as ProviderName)) continue;
      const name = providerName as ProviderName;
      if (!configuredProviders.has(name)) continue;
      extraModels.push({
        id: `${name}:${modelId}`,
        provider: name,
        model: modelId,
        label: `${modelId} (${name})`,
      });
    }
  }

  return new ModelRouter({ assistant, coder, vision, fallback, extraModels });
}
