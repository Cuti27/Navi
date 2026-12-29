import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { API_CORS_ALLOW_METHODS, createApiCors } from '../cors.js';

describe('cors middleware', () => {
  let app: Hono;

  beforeEach(() => {
    app = new Hono();
    app.use('/api/v1/*', createApiCors(['http://localhost:3001']));
    app.get('/api/v1/prototypes', (c) => c.json({ data: [] }));
    app.put('/api/v1/prototypes/:slug/pin', (c) => c.json({ ok: true }));
  });

  it('allows PUT in the preflight response for the pin endpoint', async () => {
    const res = await app.request('/api/v1/prototypes/demo/pin', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3001',
        'Access-Control-Request-Method': 'PUT',
      },
    });

    const allowMethods = res.headers.get('Access-Control-Allow-Methods') ?? '';
    for (const method of API_CORS_ALLOW_METHODS) {
      expect(allowMethods).toContain(method);
    }
    expect(allowMethods).toContain('PUT');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3001');
  });

  it('does not allow disallowed origins', async () => {
    const res = await app.request('/api/v1/prototypes', {
      method: 'GET',
      headers: {
        Origin: 'https://evil.example',
      },
    });

    expect(res.headers.get('Access-Control-Allow-Origin')).not.toBe('https://evil.example');
  });
});
