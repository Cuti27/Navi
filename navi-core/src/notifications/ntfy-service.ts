import { getLogger } from '../logger/logger.js';

export interface NtfyStatus {
  enabled: boolean;
  url: string | null;
  topic: string | null;
}

export type NtfyPriority = 'min' | 'low' | 'default' | 'high' | 'urgent';

export interface NtfySendInput {
  title: string;
  message: string;
  priority?: NtfyPriority;
  tags?: string[];
  clickUrl?: string;
}

export interface NtfySendResult {
  sent: boolean;
  reason?: string;
  status?: number;
}

export interface NtfyServiceOptions {
  url?: string;
  topic?: string;
  token?: string;
  timeoutMs?: number;
}

const VALID_PRIORITIES: Set<string> = new Set(['min', 'low', 'default', 'high', 'urgent']);

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Validates that a URL is http(s) and strips credentials, query and fragment.
 */
function sanitizeUrl(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Strips CR/LF from header values to prevent header injection.
 */
function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]/g, '');
}

function sanitizeErrorText(message: string, token?: string): string {
  let sanitized = message;
  if (token) {
    sanitized = sanitized.split(token).join('***');
  }
  sanitized = sanitized.replace(/Bearer\s+\S+/gi, 'Bearer ***');
  return sanitized;
}

/**
 * Push notifications through an ntfy server. The tool layer is designed to
 * only fire when the user explicitly requests a notification.
 */
export class NtfyService {
  private readonly log = getLogger('ntfy');
  private readonly url: string | undefined;
  private readonly topic: string | undefined;
  private readonly token: string | undefined;
  private readonly timeoutMs: number;

  constructor(options: NtfyServiceOptions = {}) {
    this.url = options.url ?? readEnv('NTFY_URL');
    this.topic = options.topic ?? readEnv('NTFY_TOPIC');
    this.token = options.token ?? readEnv('NTFY_TOKEN');
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  isEnabled(): boolean {
    const cleanUrl = sanitizeUrl(this.url);
    return Boolean(cleanUrl && this.topic?.trim());
  }

  getStatus(): NtfyStatus {
    return {
      enabled: this.isEnabled(),
      url: sanitizeUrl(this.url),
      topic: this.topic?.trim() || null,
    };
  }

  async send(input: NtfySendInput): Promise<NtfySendResult> {
    if (!this.isEnabled()) {
      return { sent: false, reason: 'ntfy no está configurado' };
    }

    const cleanUrl = sanitizeUrl(this.url)!;
    const topic = this.topic!.trim();

    if (input.clickUrl && !isValidHttpUrl(input.clickUrl)) {
      return { sent: false, reason: 'clickUrl debe ser una URL http o https válida' };
    }
    if (input.priority && !VALID_PRIORITIES.has(input.priority)) {
      return { sent: false, reason: 'prioridad de ntfy inválida' };
    }

    const headers: Record<string, string> = {
      Title: sanitizeHeader(input.title),
      'Content-Type': 'text/plain; charset=utf-8',
    };
    if (input.priority) {
      headers.Priority = sanitizeHeader(input.priority);
    }
    if (input.tags && input.tags.length > 0) {
      headers.Tags = sanitizeHeader(input.tags.join(','));
    }
    if (input.clickUrl) {
      headers.Click = sanitizeHeader(input.clickUrl);
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const endpoint = `${cleanUrl}/${encodeURIComponent(topic)}`;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: input.message,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        this.log.warn({ status: response.status }, 'ntfy request failed');
        return {
          sent: false,
          status: response.status,
          reason: `ntfy respondió ${response.status}`,
        };
      }

      this.log.info({ status: response.status }, 'ntfy notification sent');
      return { sent: true, status: response.status };
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const reason = sanitizeErrorText(rawMessage, this.token);
      this.log.error({ reason }, 'ntfy request error');
      return { sent: false, reason };
    }
  }
}
