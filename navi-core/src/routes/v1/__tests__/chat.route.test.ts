import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createChatRoute } from '../chat.route.js';
import { randomUUID } from 'node:crypto';
import type { ChatService } from '../../../chat/chat-service.js';

function createMockChatService(): ChatService {
  return {
    streamResponse: vi.fn(),
    streamApprovalResponse: vi.fn(),
    listPendingApprovals: vi.fn(),
    cancelSessionRun: vi.fn(),
    setSessionNotifyOnFinish: vi.fn(),
    getQueuedMessages: vi.fn(),
    enqueueMessage: vi.fn(),
    redirectActiveRun: vi.fn(),
    clearQueuedMessages: vi.fn(),
    removeQueuedMessage: vi.fn(),
  } as unknown as ChatService;
}

function buildQueuedMessage(message = 'pendiente') {
  return {
    id: randomUUID(),
    message,
    attachmentIds: [] as string[],
    enqueuedAt: new Date().toISOString(),
  };
}

describe('createChatRoute', () => {
  let chatService: ChatService;
  let app: ReturnType<typeof createChatRoute>;

  beforeEach(() => {
    chatService = createMockChatService();
    app = createChatRoute(chatService);
  });

  it('POST /chat streams a response', async () => {
    const sessionId = randomUUID();
    const sseResponse = new Response(
      'data: hello\n\nevent: done\ndata: {"reason":"complete"}\n\n',
      {
        headers: { 'Content-Type': 'text/event-stream' },
      },
    );
    vi.mocked(chatService.streamResponse).mockResolvedValue(sseResponse);

    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, message: 'Hello' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(chatService.streamResponse).toHaveBeenCalledWith(
      sessionId,
      'Hello',
      undefined,
      undefined,
    );
  });

  it('POST /chat forwards cancelPendingApprovals flag', async () => {
    const sessionId = randomUUID();
    const sseResponse = new Response(
      'data: hello\n\nevent: done\ndata: {"reason":"complete"}\n\n',
      {
        headers: { 'Content-Type': 'text/event-stream' },
      },
    );
    vi.mocked(chatService.streamResponse).mockResolvedValue(sseResponse);

    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, message: 'Hello', cancelPendingApprovals: true }),
    });
    expect(res.status).toBe(200);
    expect(chatService.streamResponse).toHaveBeenCalledWith(sessionId, 'Hello', true, undefined);
  });

  it('POST /chat forwards attachmentIds and allows an empty message', async () => {
    const sessionId = randomUUID();
    const attachmentId = randomUUID();
    vi.mocked(chatService.streamResponse).mockResolvedValue(
      new Response('data: "ok"\n\nevent: done\ndata: {"reason":"complete"}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, attachmentIds: [attachmentId] }),
    });
    expect(res.status).toBe(200);
    expect(chatService.streamResponse).toHaveBeenCalledWith(sessionId, '', undefined, [
      attachmentId,
    ]);
  });

  it('POST /chat returns 400 with empty message and no attachments', async () => {
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: randomUUID(), message: '' }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Message or attachmentIds is required');
  });

  it('POST /chat returns 400 without sessionId', async () => {
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello' }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /chat/:sessionId/cancel calls cancelSessionRun', async () => {
    const sessionId = randomUUID();
    vi.mocked(chatService.cancelSessionRun).mockReturnValue(true);

    const res = await app.request(`/chat/${sessionId}/cancel`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cancelled: true });
    expect(chatService.cancelSessionRun).toHaveBeenCalledWith(sessionId);
  });

  it('POST /chat/:sessionId/cancel rejects non-uuid ids', async () => {
    const res = await app.request('/chat/not-a-uuid/cancel', { method: 'POST' });
    expect(res.status).toBe(400);
  });

  it('POST /chat/:sessionId/notify-on-finish calls setSessionNotifyOnFinish', async () => {
    const sessionId = randomUUID();
    vi.mocked(chatService.setSessionNotifyOnFinish).mockReturnValue({
      active: true,
      notifyOnFinish: true,
    });

    const res = await app.request(`/chat/${sessionId}/notify-on-finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ active: true, notifyOnFinish: true });
    expect(chatService.setSessionNotifyOnFinish).toHaveBeenCalledWith(sessionId, true);
  });

  it('POST /chat/:sessionId/notify-on-finish validates body', async () => {
    const res = await app.request(`/chat/${randomUUID()}/notify-on-finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('GET /chat/:sessionId/queue returns queued items and count', async () => {
    const sessionId = randomUUID();
    const item = buildQueuedMessage('primero');
    vi.mocked(chatService.getQueuedMessages).mockReturnValue([item]);

    const res = await app.request(`/chat/${sessionId}/queue`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [item], count: 1 });
    expect(chatService.getQueuedMessages).toHaveBeenCalledWith(sessionId);
  });

  it('POST /chat/:sessionId/queue enqueues a message and forwards attachments', async () => {
    const sessionId = randomUUID();
    const attachmentId = randomUUID();
    const item = buildQueuedMessage('siguiente');
    vi.mocked(chatService.enqueueMessage).mockResolvedValue({
      status: 202,
      item,
      count: 2,
    } as never);

    const res = await app.request(`/chat/${sessionId}/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'siguiente', attachmentIds: [attachmentId] }),
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ item, count: 2 });
    expect(chatService.enqueueMessage).toHaveBeenCalledWith(sessionId, 'siguiente', [attachmentId]);
  });

  it('POST /chat/:sessionId/queue returns 400 when message and attachments are empty', async () => {
    const res = await app.request(`/chat/${randomUUID()}/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '   ' }),
    });
    expect(res.status).toBe(400);
    expect(chatService.enqueueMessage).not.toHaveBeenCalled();
  });

  it('POST /chat/:sessionId/queue rejects more than five attachments', async () => {
    const attachmentIds = Array.from({ length: 6 }, () => randomUUID());
    const res = await app.request(`/chat/${randomUUID()}/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hola', attachmentIds }),
    });
    expect(res.status).toBe(400);
  });

  it.each([403, 404, 409, 429] as const)(
    'POST /chat/:sessionId/queue maps service status %i',
    async (status) => {
      vi.mocked(chatService.enqueueMessage).mockResolvedValue({
        status,
        error: `error-${status}`,
      } as never);
      const res = await app.request(`/chat/${randomUUID()}/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hola' }),
      });
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: `error-${status}` });
    },
  );

  it('POST /chat/:sessionId/redirect redirects the active run', async () => {
    const sessionId = randomUUID();
    const item = buildQueuedMessage('redirigir');
    vi.mocked(chatService.redirectActiveRun).mockResolvedValue({ status: 202, item } as never);

    const res = await app.request(`/chat/${sessionId}/redirect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'redirigir' }),
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ item });
    expect(chatService.redirectActiveRun).toHaveBeenCalledWith(sessionId, 'redirigir', undefined);
  });

  it('POST /chat/:sessionId/redirect returns 400 with empty message and no attachments', async () => {
    const res = await app.request(`/chat/${randomUUID()}/redirect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it.each([400, 403, 404, 409] as const)(
    'POST /chat/:sessionId/redirect maps service status %i',
    async (status) => {
      vi.mocked(chatService.redirectActiveRun).mockResolvedValue({
        status,
        error: `redirect-${status}`,
      } as never);
      const res = await app.request(`/chat/${randomUUID()}/redirect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'redirigir' }),
      });
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: `redirect-${status}` });
    },
  );

  it('DELETE /chat/:sessionId/queue clears the queue', async () => {
    const sessionId = randomUUID();
    vi.mocked(chatService.clearQueuedMessages).mockReturnValue(3);

    const res = await app.request(`/chat/${sessionId}/queue`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cleared: 3 });
    expect(chatService.clearQueuedMessages).toHaveBeenCalledWith(sessionId);
  });

  it('DELETE /chat/:sessionId/queue/:queueId removes an item or returns 404', async () => {
    const sessionId = randomUUID();
    const queueId = randomUUID();
    vi.mocked(chatService.removeQueuedMessage).mockReturnValueOnce(true);

    const removed = await app.request(`/chat/${sessionId}/queue/${queueId}`, {
      method: 'DELETE',
    });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ removed: true });
    expect(chatService.removeQueuedMessage).toHaveBeenCalledWith(sessionId, queueId);

    vi.mocked(chatService.removeQueuedMessage).mockReturnValueOnce(false);
    const missing = await app.request(`/chat/${sessionId}/queue/${randomUUID()}`, {
      method: 'DELETE',
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'Queued message not found' });
  });
});
