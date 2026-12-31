import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createBodySizeLimit } from '../body-size-limit.js';

describe('bodySizeLimit middleware', () => {
  let app: Hono;

  beforeEach(() => {
    process.env.MAX_BODY_SIZE = '100';
    app = new Hono();
    const bodyLimit = createBodySizeLimit();
    app.use('/api/v1/*', bodyLimit);
    app.post('/api/v1/test', async (c) => {
      const body = await c.req.json();
      return c.json({ received: body });
    });
  });

  afterEach(() => {
    delete process.env.MAX_BODY_SIZE;
  });

  it('allows requests within size limit', async () => {
    const res = await app.request('/api/v1/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '15' },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(res.status).toBe(200);
  });

  it('returns 413 when body exceeds limit', async () => {
    const bigBody = 'x'.repeat(101);
    const res = await app.request('/api/v1/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '101' },
      body: bigBody,
    });
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error).toBe('Payload Too Large');
  });

  it('allows requests without content-length header', async () => {
    const res = await app.request('/api/v1/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ small: 'data' }),
    });
    expect(res.status).toBe(200);
  });

  it('returns 413 when streaming body exceeds limit without content-length', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(101)));
        controller.close();
      },
    });
    const req = new Request('http://localhost/api/v1/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const res = await app.request(req);
    expect(res.status).toBe(413);
    expect((await res.json()).error).toBe('Payload Too Large');
  });

  it('works with @hono/node-server and overrideGlobalObjects disabled', async () => {
    process.env.MAX_BODY_SIZE = '100';
    const serverApp = new Hono();
    serverApp.use('/api/v1/*', createBodySizeLimit());
    serverApp.delete('/api/v1/sessions/:id', () => new Response(null, { status: 204 }));
    serverApp.post('/api/v1/test', async (c) => {
      const text = await c.req.text();
      return c.json({ received: text });
    });

    let server: ReturnType<typeof serve> | undefined;
    try {
      const port = await new Promise<number>((resolve, reject) => {
        try {
          server = serve(
            { fetch: serverApp.fetch, port: 0, overrideGlobalObjects: false },
            (info) => resolve(info.port),
          );
        } catch (err) {
          reject(err);
        }
      });
      const base = `http://127.0.0.1:${port}`;

      const deleteWithType = await fetch(`${base}/api/v1/sessions/abc`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });
      expect(deleteWithType.status).toBe(204);

      const deleteWithoutType = await fetch(`${base}/api/v1/sessions/abc`, {
        method: 'DELETE',
      });
      expect(deleteWithoutType.status).toBe(204);

      const postEmpty = await fetch(`${base}/api/v1/test`, { method: 'POST' });
      expect(postEmpty.status).toBe(200);

      const payload = JSON.stringify({ small: 'data' });
      const underStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        },
      });
      const underRes = await fetch(
        new Request(`${base}/api/v1/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: underStream,
          duplex: 'half',
        } as RequestInit),
      );
      expect(underRes.status).toBe(200);
      expect(await underRes.json()).toEqual({ received: payload });

      const overStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('x'.repeat(101)));
          controller.close();
        },
      });
      const overRes = await fetch(
        new Request(`${base}/api/v1/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: overStream,
          duplex: 'half',
        } as RequestInit),
      );
      expect(overRes.status).toBe(413);
      expect((await overRes.json()).error).toBe('Payload Too Large');
    } finally {
      await new Promise<void>((resolve) => {
        if (!server) {
          resolve();
          return;
        }
        server.close(() => resolve());
      });
    }
  });
});
