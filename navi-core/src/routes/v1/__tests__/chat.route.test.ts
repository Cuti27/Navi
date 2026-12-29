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
  } as unknown as ChatService;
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
});
