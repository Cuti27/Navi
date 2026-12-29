import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NtfyService } from '../ntfy-service.js';
import { createNtfyTools, NTFY_AUTO_APPROVE_TOOLS } from '../ntfy-tools.js';

describe('NtfyService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is disabled when url or topic are missing', async () => {
    const service = new NtfyService({ url: '', topic: '' });
    expect(service.isEnabled()).toBe(false);
    expect(service.getStatus()).toEqual({ enabled: false, url: null, topic: null });
    await expect(service.send({ title: 'Hola', message: 'Mundo' })).resolves.toEqual({
      sent: false,
      reason: 'ntfy no está configurado',
    });
    expect(createNtfyTools(service)).toEqual({});
  });

  it('is disabled when the URL is not http(s)', () => {
    const service = new NtfyService({ url: 'ftp://ntfy.example.com', topic: 'navi' });
    expect(service.isEnabled()).toBe(false);
  });

  it('exposes the tool when enabled and auto-approves notify_send', () => {
    const service = new NtfyService({
      url: 'https://ntfy.example.com',
      topic: 'navi',
    });
    const tools = createNtfyTools(service);
    expect(Object.keys(tools)).toEqual(['notify_send']);
    expect(NTFY_AUTO_APPROVE_TOOLS.has('notify_send')).toBe(true);
  });

  it('sanitizes credentials and query strings in getStatus() and never exposes the token', () => {
    const service = new NtfyService({
      url: 'https://user:pass@ntfy.example.com/base?token=query-secret#frag',
      topic: 'navi',
      token: 'tk-super-secret',
    });
    const serialized = JSON.stringify(service.getStatus());
    expect(service.getStatus()).toEqual({
      enabled: true,
      url: 'https://ntfy.example.com/base',
      topic: 'navi',
    });
    expect(serialized).not.toContain('pass');
    expect(serialized).not.toContain('query-secret');
    expect(serialized).not.toContain('tk-super-secret');
  });

  it('sends a notification with Bearer auth and sanitized headers', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 200 }));

    const service = new NtfyService({
      url: 'https://ntfy.example.com/',
      topic: 'navi alerts',
      token: 'tk-secret',
    });

    const result = await service.send({
      title: 'Hola\r\nX-Evil: 1',
      message: 'Texto del aviso',
      priority: 'high',
      tags: ['warning\r\nX-Evil', 'robot'],
      clickUrl: 'https://navi.example.com/chat',
    });

    expect(result).toEqual({ sent: true, status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://ntfy.example.com/navi%20alerts');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('Texto del aviso');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const headers = init.headers as Record<string, string>;
    expect(headers.Title).toBe('HolaX-Evil: 1');
    expect(headers.Title).not.toContain('\r');
    expect(headers.Title).not.toContain('\n');
    expect(headers.Tags).toBe('warningX-Evil,robot');
    expect(headers.Priority).toBe('high');
    expect(headers.Click).toBe('https://navi.example.com/chat');
    expect(headers.Authorization).toBe('Bearer tk-secret');
  });

  it('omits Authorization when no token is configured', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 200 }));
    const service = new NtfyService({ url: 'https://ntfy.example.com', topic: 'navi' });

    await service.send({ title: 'Hola', message: 'Mundo' });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('rejects non-http(s) clickUrl without calling fetch', async () => {
    const service = new NtfyService({ url: 'https://ntfy.example.com', topic: 'navi' });

    const result = await service.send({
      title: 'Hola',
      message: 'Mundo',
      clickUrl: 'javascript:alert(1)',
    });

    expect(result.sent).toBe(false);
    expect(result.reason).toContain('clickUrl');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports non-2xx responses as unsent', async () => {
    fetchMock.mockResolvedValue(new Response('error', { status: 403 }));
    const service = new NtfyService({ url: 'https://ntfy.example.com', topic: 'navi' });

    await expect(service.send({ title: 'Hola', message: 'Mundo' })).resolves.toEqual({
      sent: false,
      status: 403,
      reason: 'ntfy respondió 403',
    });
  });

  it('never leaks the token in errors', async () => {
    fetchMock.mockRejectedValue(new Error('network failure with tk-secret and Bearer tk-secret'));
    const service = new NtfyService({
      url: 'https://ntfy.example.com',
      topic: 'navi',
      token: 'tk-secret',
    });

    const result = await service.send({ title: 'Hola', message: 'Mundo' });
    expect(result.sent).toBe(false);
    expect(result.reason).not.toContain('tk-secret');
  });
});
