import { describe, it, expect, afterEach, vi } from 'vitest';
import { PreviewTokenService } from '../preview-token.js';

describe('PreviewTokenService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('signs and verifies a token for the matching slug', () => {
    const service = new PreviewTokenService({ secret: 'test-secret' });
    const { token, expiresAt } = service.sign('my-app');
    expect(token.split('.')).toHaveLength(2);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    expect(service.verify('my-app', token)).toEqual({ valid: true });
  });

  it('rejects tampered tokens with signature reason', () => {
    const service = new PreviewTokenService({ secret: 'test-secret' });
    const { token } = service.sign('my-app');
    const [payload, signature] = token.split('.');
    const flipped = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    expect(service.verify('my-app', `${payload}.${flipped}`)).toEqual({
      valid: false,
      reason: 'signature',
    });

    const tamperedPayload = Buffer.from(
      JSON.stringify({ slug: 'my-app', exp: Math.floor(Date.now() / 1000) + 9999 }),
    ).toString('base64url');
    expect(service.verify('my-app', `${tamperedPayload}.${signature}`)).toEqual({
      valid: false,
      reason: 'signature',
    });
  });

  it('rejects malformed tokens', () => {
    const service = new PreviewTokenService({ secret: 'test-secret' });
    for (const token of ['', 'abc', 'a.b.c', '.', 'a.', '.b', 'not base64!.sig']) {
      expect(service.verify('my-app', token)).toEqual({
        valid: false,
        reason: 'malformed',
      });
    }
  });

  it('rejects a token used with another slug', () => {
    const service = new PreviewTokenService({ secret: 'test-secret' });
    const { token } = service.sign('my-app');
    expect(service.verify('other-app', token)).toEqual({
      valid: false,
      reason: 'slug_mismatch',
    });
  });

  it('rejects expired tokens', () => {
    const service = new PreviewTokenService({ secret: 'test-secret' });
    const { token } = service.sign('my-app', -1);
    expect(service.verify('my-app', token)).toEqual({ valid: false, reason: 'expired' });

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const shortLived = service.sign('my-app', 60);
    expect(service.verify('my-app', shortLived.token).valid).toBe(true);
    vi.advanceTimersByTime(61_000);
    expect(service.verify('my-app', shortLived.token)).toEqual({
      valid: false,
      reason: 'expired',
    });
  });

  it('derives the signing key from MASTER_TOKEN when no explicit secret is set', () => {
    vi.stubEnv('PREVIEW_SIGNING_SECRET', '');
    vi.stubEnv('MASTER_TOKEN', 'master-secret');
    const first = new PreviewTokenService();
    const second = new PreviewTokenService({ masterToken: 'master-secret' });
    const { token } = first.sign('derived-app');
    expect(second.verify('derived-app', token)).toEqual({ valid: true });

    vi.stubEnv('MASTER_TOKEN', 'other-master');
    const other = new PreviewTokenService();
    expect(other.verify('derived-app', token)).toEqual({
      valid: false,
      reason: 'signature',
    });
  });

  it('throws when neither secret nor master token is available', () => {
    vi.stubEnv('PREVIEW_SIGNING_SECRET', '');
    vi.stubEnv('MASTER_TOKEN', '');
    expect(() => new PreviewTokenService()).toThrow(/PREVIEW_SIGNING_SECRET or MASTER_TOKEN/);
  });

  it('prefers PREVIEW_SIGNING_SECRET over MASTER_TOKEN', () => {
    vi.stubEnv('PREVIEW_SIGNING_SECRET', 'explicit-secret');
    vi.stubEnv('MASTER_TOKEN', 'master-secret');
    const service = new PreviewTokenService();
    const { token } = service.sign('explicit-app');
    const verifier = new PreviewTokenService({ secret: 'explicit-secret' });
    expect(verifier.verify('explicit-app', token)).toEqual({ valid: true });
  });

  it('builds preview URLs with a guaranteed trailing slash', () => {
    const service = new PreviewTokenService({
      secret: 'test-secret',
      publicUrl: 'https://preview.example.com///',
    });
    const url = service.buildPreviewUrl('my-app');
    expect(url).toMatch(
      /^https:\/\/preview\.example\.com\/p\/my-app\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/$/,
    );
    expect(url.endsWith('/')).toBe(true);

    const link = service.createPreviewLink('my-app');
    expect(link.previewUrl.endsWith('/')).toBe(true);
    const token = link.previewUrl.split('/').slice(-2, -1)[0];
    expect(service.verify('my-app', token).valid).toBe(true);
  });

  it('uses PREVIEW_TOKEN_TTL_SECONDS for the default TTL', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.stubEnv('PREVIEW_TOKEN_TTL_SECONDS', '120');
    const service = new PreviewTokenService({ secret: 'test-secret' });
    const { expiresAt } = service.sign('ttl-app');
    expect(expiresAt).toBe(new Date('2026-01-01T00:02:00Z').toISOString());
  });
});
