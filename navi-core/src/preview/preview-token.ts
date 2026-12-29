import { createHmac, timingSafeEqual } from 'node:crypto';

export type PreviewTokenFailure = 'malformed' | 'signature' | 'slug_mismatch' | 'expired';

export interface PreviewTokenVerification {
  valid: boolean;
  reason?: PreviewTokenFailure;
}

export interface SignedPreviewToken {
  token: string;
  expiresAt: string;
}

export interface PreviewLink {
  previewUrl: string;
  expiresAt: string;
}

export interface PreviewTokenServiceOptions {
  secret?: string;
  masterToken?: string;
  ttlSeconds?: number;
  publicUrl?: string;
}

interface PreviewTokenPayload {
  slug: string;
  exp: number;
}

const DERIVATION_LABEL = 'navi-preview-signing-v1';
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export class PreviewTokenService {
  private readonly key: Buffer;
  private readonly ttlSeconds: number;
  readonly publicUrl: string;

  constructor(options: PreviewTokenServiceOptions = {}) {
    const explicitSecret =
      (options.secret && options.secret.trim()) || process.env.PREVIEW_SIGNING_SECRET?.trim();
    if (explicitSecret) {
      this.key = Buffer.from(explicitSecret, 'utf8');
    } else {
      const masterToken =
        (options.masterToken && options.masterToken.trim()) || process.env.MASTER_TOKEN?.trim();
      if (!masterToken) {
        throw new Error(
          'PREVIEW_SIGNING_SECRET or MASTER_TOKEN is required to sign preview tokens',
        );
      }
      this.key = createHmac('sha256', masterToken).update(DERIVATION_LABEL).digest();
    }

    const envTtl = Number(process.env.PREVIEW_TOKEN_TTL_SECONDS);
    this.ttlSeconds =
      options.ttlSeconds ?? (Number.isFinite(envTtl) && envTtl > 0 ? envTtl : 86400);

    const configuredPublicUrl = options.publicUrl ?? process.env.PREVIEW_PUBLIC_URL;
    const port = Number(process.env.PREVIEW_PORT) || 3002;
    this.publicUrl = (configuredPublicUrl || `http://localhost:${port}`).replace(/\/+$/, '');
  }

  private hmac(input: string): Buffer {
    return createHmac('sha256', this.key).update(input).digest();
  }

  sign(slug: string, ttlSeconds?: number): SignedPreviewToken {
    const ttl = ttlSeconds ?? this.ttlSeconds;
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const payload: PreviewTokenPayload = { slug, exp };
    const payloadPart = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = this.hmac(payloadPart).toString('base64url');
    return {
      token: `${payloadPart}.${signature}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  verify(slug: string, token: string): PreviewTokenVerification {
    if (typeof token !== 'string') {
      return { valid: false, reason: 'malformed' };
    }
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { valid: false, reason: 'malformed' };
    }
    const [payloadPart, signaturePart] = parts;
    if (!BASE64URL_RE.test(payloadPart) || !BASE64URL_RE.test(signaturePart)) {
      return { valid: false, reason: 'malformed' };
    }

    const expected = this.hmac(payloadPart);
    const provided = Buffer.from(signaturePart, 'base64url');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return { valid: false, reason: 'signature' };
    }

    let payload: PreviewTokenPayload;
    try {
      const parsed = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as unknown;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof (parsed as PreviewTokenPayload).slug !== 'string' ||
        typeof (parsed as PreviewTokenPayload).exp !== 'number'
      ) {
        return { valid: false, reason: 'malformed' };
      }
      payload = parsed as PreviewTokenPayload;
    } catch {
      return { valid: false, reason: 'malformed' };
    }

    if (payload.slug !== slug) {
      return { valid: false, reason: 'slug_mismatch' };
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (payload.exp <= nowSeconds) {
      return { valid: false, reason: 'expired' };
    }
    return { valid: true };
  }

  buildPreviewUrl(slug: string, ttlSeconds?: number): string {
    const { token } = this.sign(slug, ttlSeconds);
    return `${this.publicUrl}/p/${slug}/${token}/`;
  }

  createPreviewLink(slug: string, ttlSeconds?: number): PreviewLink {
    const { token, expiresAt } = this.sign(slug, ttlSeconds);
    return {
      previewUrl: `${this.publicUrl}/p/${slug}/${token}/`,
      expiresAt,
    };
  }
}
