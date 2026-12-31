import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useAuthStore } from '~/stores/auth';
import { useAgentStore } from '~/stores/agent';
import { useSseChat } from '../useSseChat';

const apiBase = 'http://localhost:3000/api/v1';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase },
}));

function stubFetch(handler: (url: string, options?: RequestInit) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(handler));
}

function makeSseResponse(...chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('useSseChat', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const auth = useAuthStore();
    auth.setToken('test-token');
  });

  it('loadHistory maps backend messages to UIMessages', () => {
    const chat = useSseChat();
    chat.loadHistory([
      { id: '1', role: 'user', content: 'Hello', createdAt: new Date().toISOString() },
      { id: '2', role: 'assistant', content: 'Hi!', createdAt: new Date().toISOString() },
    ]);
    expect(chat.messages.value).toHaveLength(2);
    expect(chat.messages.value[0].role).toBe('user');
    expect(chat.messages.value[1].role).toBe('assistant');
  });

  it('loadHistory filters out non-user/assistant roles', () => {
    const chat = useSseChat();
    chat.loadHistory([
      { id: '1', role: 'user', content: 'Hello', createdAt: '' },
      { id: '2', role: 'system', content: 'System msg', createdAt: '' },
      { id: '3', role: 'tool', content: 'Tool output', createdAt: '' },
    ]);
    expect(chat.messages.value).toHaveLength(1);
  });

  it('resetMessages clears messages and pending approvals', () => {
    const chat = useSseChat();
    chat.loadHistory([{ id: '1', role: 'user', content: 'Test', createdAt: '' }]);
    chat.pendingApprovals.value = [
      {
        approvalId: 'a1',
        toolCallId: 'c1',
        toolName: 'test_tool',
        description: '¿Permites?',
      },
    ];
    chat.notifyOnFinish.value = true;

    chat.resetMessages();

    expect(chat.messages.value).toHaveLength(0);
    expect(chat.pendingApprovals.value).toHaveLength(0);
    expect(chat.notifyOnFinish.value).toBe(false);
  });

  it('sendMessage sends and processes SSE stream', async () => {
    stubFetch(() =>
      makeSseResponse('data: Hola\n\n', 'event: done\ndata: {"reason":"complete"}\n\n'),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-1', 'Hola');
    expect(chat.messages.value.length).toBeGreaterThan(0);
    expect(chat.isStreaming.value).toBe(false);
  });

  it('renders assistant text that arrives after a tool result in the same bubble', async () => {
    stubFetch(() =>
      makeSseResponse(
        'data: "Voy a consultar."\n\n',
        'event: tool-result\ndata: {"toolCallId":"c1","toolName":"ask_question","input":{"repoName":"foo/bar"},"output":{"ok":true}}\n\n',
        'data: " He encontrado la respuesta."\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-3', 'Consulta');

    const assistantMessages = chat.messages.value.filter((m) => m.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0].content).toBe('Voy a consultar. He encontrado la respuesta.');
  });

  it('adds a tool-summary message after the response completes', async () => {
    stubFetch(() =>
      makeSseResponse(
        'event: tool-result\ndata: {"toolCallId":"c1","toolName":"ask_question","input":{"repoName":"foo/bar"},"output":{"ok":true}}\n\n',
        'data: "Respuesta."\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-5', 'Consulta');

    const summaries = chat.messages.value.filter((m) => m.role === 'tool-summary');
    expect(summaries).toHaveLength(1);
    expect(summaries[0].content).toContain('1 tool llamada');
    expect((summaries[0].meta as any).calls[0].toolName).toBe('ask_question');
  });

  it('prunes empty assistant placeholder when tool is called before any text', async () => {
    stubFetch(() =>
      makeSseResponse(
        'event: tool-result\ndata: {"toolCallId":"c1","toolName":"ask_question","output":{"ok":true}}\n\n',
        'data: "Respuesta tras la tool."\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-4', 'Consulta');

    const assistantMessages = chat.messages.value.filter((m) => m.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0].content).toBe('Respuesta tras la tool.');
  });

  it('sendMessage stores tool approval requests in pendingApprovals', async () => {
    stubFetch(() =>
      makeSseResponse(
        'data: Necesito aprobación\n\n',
        'event: tool-approval-request\ndata: {"approvalId":"a1","toolCallId":"c1","toolName":"test_tool","description":"¿Permites?"}\n\n',
        'event: done\ndata: {"reason":"awaiting-approval"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-2', 'Ejecuta algo');

    expect(chat.pendingApprovals.value).toHaveLength(1);
    expect(chat.pendingApprovals.value[0].approvalId).toBe('a1');
    expect(chat.pendingApprovals.value[0].toolName).toBe('test_tool');
    expect(chat.isStreaming.value).toBe(false);
  });

  it('submitApproval removes the pending approval and reads response stream', async () => {
    stubFetch(() =>
      makeSseResponse('data: Ejecutado\n\n', 'event: done\ndata: {"reason":"complete"}\n\n'),
    );

    const chat = useSseChat();
    chat.pendingApprovals.value = [
      {
        approvalId: 'approval-1',
        toolCallId: 'c1',
        toolName: 'test_tool',
        description: '¿Permites?',
      },
    ];

    await chat.submitApproval('session-1', 'approval-1', true);

    expect(chat.pendingApprovals.value).toHaveLength(0);
    expect(chat.isStreaming.value).toBe(false);
  });

  it('submitApproval waits for every pending approval before sending the batch', async () => {
    stubFetch((url, options) => {
      expect(url).toBe(`${apiBase}/chat/approvals`);
      expect(options?.method).toBe('POST');
      const body = JSON.parse(options?.body as string);
      expect(body.responses).toHaveLength(2);
      expect(body.responses).toContainEqual({
        approvalId: 'approval-1',
        approved: true,
      });
      expect(body.responses).toContainEqual({
        approvalId: 'approval-2',
        approved: false,
        reason: 'Usuario canceló la acción',
      });

      return makeSseResponse('data: Ejecutado\n\n', 'event: done\ndata: {"reason":"complete"}\n\n');
    });

    const chat = useSseChat();
    chat.pendingApprovals.value = [
      {
        approvalId: 'approval-1',
        toolCallId: 'c1',
        toolName: 'test_tool',
        description: '¿Permites?',
      },
      {
        approvalId: 'approval-2',
        toolCallId: 'c2',
        toolName: 'test_tool',
        description: '¿Permites?',
      },
    ];

    await chat.submitApproval('session-1', 'approval-1', true);

    expect(chat.pendingApprovals.value).toHaveLength(2);
    expect(chat.isStreaming.value).toBe(false);

    await chat.submitApproval('session-1', 'approval-2', false, 'Usuario canceló la acción');

    expect(chat.pendingApprovals.value).toHaveLength(0);
    expect(chat.isStreaming.value).toBe(false);
  });

  it('cancel aborts an active stream', async () => {
    stubFetch(() =>
      makeSseResponse('data: Inicio\n\n', 'event: done\ndata: {"reason":"complete"}\n\n'),
    );

    const chat = useSseChat();
    const promise = chat.sendMessage('session-1', 'Cancel me');
    chat.cancel();
    await promise;
    // After cancel, isStreaming should be false
    expect(chat.isStreaming.value).toBe(false);
  });

  it('loadHistory maps file parts to images', () => {
    const chat = useSseChat();
    chat.loadHistory([
      {
        id: 'msg-1',
        role: 'assistant',
        content: 'Aquí tienes la imagen',
        createdAt: '',
        parts: [
          { type: 'text', text: 'Aquí tienes la imagen' },
          { type: 'file', id: 'file-1', mediaType: 'image/png' },
        ],
      },
    ]);
    const assistant = chat.messages.value[0];
    expect(assistant.images).toHaveLength(1);
    expect(assistant.images![0]).toEqual({
      id: 'file-1',
      mediaType: 'image/png',
      url: `${apiBase}/files/file-1`,
    });
  });

  it('loadHistory leaves images undefined when there are no file parts', () => {
    const chat = useSseChat();
    chat.loadHistory([{ id: 'msg-1', role: 'assistant', content: 'Hola', createdAt: '' }]);
    expect(chat.messages.value[0].images).toBeUndefined();
  });

  it('attaches a file event to the last assistant message', async () => {
    stubFetch(() =>
      makeSseResponse(
        'data: "Aquí tienes la imagen"\n\n',
        'event: file\ndata: {"id":"file-1","mediaType":"image/png","url":"/api/v1/files/file-1"}\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-6', 'Genera una imagen');
    const assistant = chat.messages.value.find((m) => m.role === 'assistant');
    expect(assistant).toBeDefined();
    expect(assistant!.content).toBe('Aquí tienes la imagen');
    expect(assistant!.images).toHaveLength(1);
    expect(assistant!.images![0]).toEqual({
      id: 'file-1',
      mediaType: 'image/png',
      url: '/api/v1/files/file-1',
    });
  });

  it('accumulates multiple file events on the same assistant message', async () => {
    stubFetch(() =>
      makeSseResponse(
        'event: file\ndata: {"id":"file-1","mediaType":"image/png","url":"/api/v1/files/file-1"}\n\n',
        'event: file\ndata: {"id":"file-2","mediaType":"image/jpeg","url":"/api/v1/files/file-2"}\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-7', 'Genera dos imágenes');
    const assistant = chat.messages.value.find((m) => m.role === 'assistant');
    expect(assistant).toBeDefined();
    expect(assistant!.images).toHaveLength(2);
    expect(assistant!.images!.map((i) => i.id)).toEqual(['file-1', 'file-2']);
  });

  it('updates statusMessage and agent state from status events and clears on text', async () => {
    const chunks = [
      'event: status\ndata: {"type":"status","phase":"thinking","message":"Pensando..."}\n\n',
      'event: status\ndata: {"type":"status","phase":"tool","message":"Escribiendo archivos del prototipo...","toolName":"prototype_write_files"}\n\n',
      'data: "Listo"\n\n',
      'event: done\ndata: {"reason":"complete"}\n\n',
    ];
    const encoder = new TextEncoder();
    let index = 0;
    const observed: Array<{ status: string | null; state: string }> = [];
    let chat: ReturnType<typeof useSseChat>;
    let agent: ReturnType<typeof useAgentStore>;

    stubFetch(() => {
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (index >= chunks.length) {
              controller.close();
              return;
            }
            // Observe state after the previous chunk was processed.
            observed.push({
              status: chat.statusMessage.value,
              state: agent.state,
            });
            controller.enqueue(encoder.encode(chunks[index]));
            index += 1;
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    chat = useSseChat();
    agent = useAgentStore();
    agent.setState('thinking');
    await chat.sendMessage('session-status', 'Crea un prototipo');

    // Before first chunk: initial "Pensando..." status.
    expect(observed[0]).toEqual({ status: 'Pensando...', state: 'thinking' });
    // After thinking status chunk.
    expect(observed[1]).toEqual({ status: 'Pensando...', state: 'thinking' });
    // After tool status chunk.
    expect(observed[2]).toEqual({
      status: 'Escribiendo archivos del prototipo...',
      state: 'tool-calling',
    });
    // After text delta clears statusMessage.
    expect(observed[3]).toEqual({ status: null, state: 'thinking' });
    // After done.
    expect(chat.statusMessage.value).toBeNull();
    expect(chat.isStreaming.value).toBe(false);
    expect(agent.state).toBe('idle');
  });

  it('propagates error events and prunes the empty assistant bubble', async () => {
    stubFetch(() =>
      makeSseResponse(
        'event: status\ndata: {"type":"status","phase":"thinking","message":"Pensando..."}\n\n',
        'event: error\ndata: {"type":"error","message":"El proveedor falló"}\n\n',
        'event: done\ndata: {"reason":"error","pendingCount":0}\n\n',
      ),
    );

    const chat = useSseChat();
    const agent = useAgentStore();
    await chat.sendMessage('session-error', 'Hola');

    expect(chat.error.value).toBe('El proveedor falló');
    expect(chat.statusMessage.value).toBeNull();
    expect(agent.state).toBe('error');
    expect(chat.messages.value.filter((m) => m.role === 'assistant')).toHaveLength(0);
    expect(chat.isStreaming.value).toBe(false);
  });

  it('ignores SSE keepalive comments without breaking text deltas', async () => {
    stubFetch(() =>
      makeSseResponse(
        ': keepalive\n\n',
        'data: "Hola"\n\n',
        ': keepalive\n\n',
        'data: " mundo"\n\n',
        ': keepalive\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-keepalive', 'Hola');

    const assistantMessages = chat.messages.value.filter((m) => m.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0].content).toBe('Hola mundo');
    expect(chat.isStreaming.value).toBe(false);
  });

  it('keeps an assistant message that only contains images after done', async () => {
    stubFetch(() =>
      makeSseResponse(
        'event: file\ndata: {"id":"file-1","mediaType":"image/png","url":"/api/v1/files/file-1"}\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-8', 'Genera una imagen');
    const assistant = chat.messages.value.find((m) => m.role === 'assistant');
    expect(assistant).toBeDefined();
    expect(assistant!.content).toBe('');
    expect(assistant!.images).toHaveLength(1);
  });

  it('detach aborts the local SSE stream without cancelling the backend run', async () => {
    const fetchMock = vi.fn((_url: string, options?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const ofetchSpy = vi.fn();
    vi.stubGlobal('$fetch', ofetchSpy);

    const chat = useSseChat();
    const promise = chat.sendMessage('session-detach', 'Hola');
    await Promise.resolve();
    expect(chat.isStreaming.value).toBe(true);
    expect(chat.statusMessage.value).toBe('Pensando...');

    chat.detach();
    await promise;

    expect(chat.isStreaming.value).toBe(false);
    expect(chat.statusMessage.value).toBeNull();
    expect(ofetchSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(chat.cancel).toBe(chat.detach);
  });

  it('stopGeneration cancels on the backend, detaches and prunes empty assistants', async () => {
    const ofetchSpy = vi.fn().mockResolvedValue({ cancelled: true });
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();
    const agent = useAgentStore();
    agent.setState('thinking');
    chat.messages.value = [
      { id: 'u1', role: 'user', content: 'Hola' },
      { id: 'a1', role: 'assistant', content: '' },
    ];
    chat.isStreaming.value = true;
    chat.statusMessage.value = 'Pensando...';
    chat.notifyOnFinish.value = true;

    await chat.stopGeneration('session-stop');

    expect(ofetchSpy).toHaveBeenCalledWith(
      '/chat/session-stop/cancel',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(chat.isStreaming.value).toBe(false);
    expect(chat.statusMessage.value).toBeNull();
    expect(chat.notifyOnFinish.value).toBe(false);
    expect(agent.state).toBe('idle');
    expect(chat.messages.value.filter((m) => m.role === 'assistant')).toHaveLength(0);
  });

  it('stopGeneration ignores cancel endpoint failures', async () => {
    const ofetchSpy = vi.fn().mockRejectedValue(new Error('network'));
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();
    chat.isStreaming.value = true;

    await expect(chat.stopGeneration('session-stop')).resolves.toBeUndefined();

    expect(chat.isStreaming.value).toBe(false);
  });

  it('toggleNotifyOnFinish updates the notify flag from the backend response', async () => {
    const ofetchSpy = vi.fn().mockResolvedValueOnce({ active: true, notifyOnFinish: true });
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();

    await chat.toggleNotifyOnFinish('session-notify');

    expect(ofetchSpy).toHaveBeenCalledWith(
      '/chat/session-notify/notify-on-finish',
      expect.objectContaining({
        method: 'POST',
        body: { enabled: true },
      }),
    );
    expect(chat.notifyOnFinish.value).toBe(true);

    ofetchSpy.mockResolvedValueOnce({ active: true, notifyOnFinish: false });
    await chat.toggleNotifyOnFinish('session-notify');
    expect(ofetchSpy).toHaveBeenLastCalledWith(
      '/chat/session-notify/notify-on-finish',
      expect.objectContaining({ body: { enabled: false } }),
    );
    expect(chat.notifyOnFinish.value).toBe(false);
  });

  it('sendMessage accepts attachments with empty text and sends attachment ids', async () => {
    let sentBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, options?: RequestInit) => {
        sentBody = JSON.parse(options?.body as string);
        return makeSseResponse('data: "Visto"\n\n', 'event: done\ndata: {"reason":"complete"}\n\n');
      }),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-9', '', [
      {
        id: 'file-1',
        mediaType: 'image/jpeg',
        fileName: 'foto.jpg',
        size: 123,
        url: '/api/v1/files/file-1',
      },
    ]);

    expect(sentBody).toEqual({
      sessionId: 'session-9',
      message: '',
      cancelPendingApprovals: false,
      attachmentIds: ['file-1'],
    });
    const userMessage = chat.messages.value.find((m) => m.role === 'user');
    expect(userMessage).toBeDefined();
    expect(userMessage!.content).toBe('');
    expect(userMessage!.images).toEqual([
      {
        id: 'file-1',
        mediaType: 'image/jpeg',
        url: `${apiBase}/files/file-1`,
      },
    ]);
  });

  it('does not send an empty message without attachments', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const chat = useSseChat();

    await chat.sendMessage('session-10', '   ');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(chat.messages.value).toHaveLength(0);
  });

  it('handles a done event with reason cancelled and clears notify', async () => {
    stubFetch(() =>
      makeSseResponse(
        'data: "Parcial"\n\n',
        'event: done\ndata: {"reason":"cancelled","pendingCount":0}\n\n',
      ),
    );
    const chat = useSseChat();
    const agent = useAgentStore();
    chat.notifyOnFinish.value = true;

    await chat.sendMessage('session-11', 'Hola');

    const assistant = chat.messages.value.find((m) => m.role === 'assistant');
    expect(assistant?.content).toBe('Parcial');
    expect(agent.state).toBe('idle');
    expect(chat.notifyOnFinish.value).toBe(false);
    expect(chat.isStreaming.value).toBe(false);
  });

  it('attachToActiveRun restores state, placeholder and reads the session stream', async () => {
    const fetchMock = vi.fn((url: string) => {
      expect(url).toBe(`${apiBase}/sessions/session-attach/stream`);
      return makeSseResponse(
        'data: "Hola desde el run"\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const chat = useSseChat();
    const agent = useAgentStore();
    chat.loadHistory([
      { id: 'u1', role: 'user', content: 'Pregunta', createdAt: new Date().toISOString() },
    ]);

    const activeRun = {
      runId: 'run-1',
      sessionId: 'session-attach',
      state: 'tool-calling' as const,
      statusMessage: 'Ejecutando herramienta...',
      startedAt: new Date().toISOString(),
      notifyOnFinish: true,
      accumulatedText: '',
      toolResults: [],
      files: [],
      pendingApprovals: [],
    };

    const promise = chat.attachToActiveRun('session-attach', activeRun);

    expect(chat.isStreaming.value).toBe(true);
    expect(chat.notifyOnFinish.value).toBe(true);
    expect(chat.statusMessage.value).toBe('Ejecutando herramienta...');
    expect(agent.state).toBe('tool-calling');
    expect(chat.messages.value.filter((m) => m.role === 'assistant')).toHaveLength(1);

    await promise;

    const assistant = chat.messages.value.find((m) => m.role === 'assistant');
    expect(assistant?.content).toBe('Hola desde el run');
    expect(chat.isStreaming.value).toBe(false);
    expect(chat.notifyOnFinish.value).toBe(false);
    expect(agent.state).toBe('idle');
  });

  it('attachToActiveRun does nothing while already streaming', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const chat = useSseChat();
    chat.isStreaming.value = true;

    await chat.attachToActiveRun('session-attach', {
      runId: 'run-1',
      sessionId: 'session-attach',
      state: 'thinking',
      statusMessage: 'Pensando...',
      startedAt: new Date().toISOString(),
      notifyOnFinish: false,
      accumulatedText: '',
      toolResults: [],
      files: [],
      pendingApprovals: [],
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(chat.messages.value).toHaveLength(0);
  });

  it('resetMessages clears queued messages, open questions and token usage', () => {
    const chat = useSseChat();
    chat.queuedMessages.value = [
      {
        id: 'q1',
        message: 'Pendiente',
        attachmentIds: [],
        enqueuedAt: new Date().toISOString(),
      },
    ];
    chat.openQuestions.value = [
      {
        id: 'question-1',
        sessionId: 'session-1',
        title: '¿Color?',
        prompt: 'Elige uno',
        options: [],
        allowFreeText: true,
        requiresTap: false,
        status: 'open',
        createdAt: new Date().toISOString(),
      },
    ];
    chat.tokenUsage.value = {
      inputTokens: 1,
      outputTokens: 2,
      totalInputTokens: 3,
      totalOutputTokens: 4,
      modelId: 'test-model',
    };

    chat.resetMessages();

    expect(chat.queuedMessages.value).toEqual([]);
    expect(chat.openQuestions.value).toEqual([]);
    expect(chat.tokenUsage.value).toBeNull();
  });

  it('handles queue-updated and queued-message-started events', async () => {
    const queuedItem = {
      id: 'q1',
      message: 'Mensaje en cola',
      attachmentIds: [],
      enqueuedAt: '2026-01-01T10:00:00.000Z',
    };
    stubFetch(() =>
      makeSseResponse(
        `event: queue-updated\ndata: ${JSON.stringify({ count: 1, items: [queuedItem] })}\n\n`,
        'event: queued-message-started\ndata: {"id":"q1","message":"Mensaje en cola","attachmentIds":[]}\n\n',
        'data: "Respuesta a la cola"\n\n',
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-queue', 'Primero');

    expect(chat.queuedMessages.value).toEqual([queuedItem]);
    const userMessages = chat.messages.value.filter((message) => message.role === 'user');
    expect(userMessages.map((message) => message.content)).toContain('Mensaje en cola');
    const assistantMessages = chat.messages.value.filter((message) => message.role === 'assistant');
    expect(assistantMessages.some((message) => message.content === 'Respuesta a la cola')).toBe(
      true,
    );
  });

  it('sets statusMessage on redirecting and queued-message-started events', async () => {
    const chunks = [
      'event: redirecting\ndata: {"messageId":"m1","message":"Nuevo rumbo"}\n\n',
      'event: queued-message-started\ndata: {"id":"q1","message":"Siguiente","attachmentIds":[]}\n\n',
      'data: "Hecho"\n\n',
      'event: done\ndata: {"reason":"complete"}\n\n',
    ];
    const encoder = new TextEncoder();
    let index = 0;
    const observed: Array<string | null> = [];
    let chat: ReturnType<typeof useSseChat>;

    stubFetch(() => {
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (index >= chunks.length) {
              controller.close();
              return;
            }
            observed.push(chat.statusMessage.value);
            controller.enqueue(encoder.encode(chunks[index]));
            index += 1;
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    });

    chat = useSseChat();
    await chat.sendMessage('session-redirect', 'Hola');

    expect(observed).toContain('Redirigiendo respuesta...');
    expect(observed).toContain('Procesando mensaje en cola...');
  });

  it('handles usage events and stores token usage', async () => {
    const usage = {
      inputTokens: 12,
      outputTokens: 8,
      totalInputTokens: 15,
      totalOutputTokens: 12,
      modelId: 'gpt-test',
    };
    stubFetch(() =>
      makeSseResponse(
        `event: usage\ndata: ${JSON.stringify(usage)}\n\n`,
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-usage', 'Hola');

    expect(chat.tokenUsage.value).toEqual(usage);
  });

  it('handles user-question events without duplicating questions', async () => {
    const question = {
      id: 'question-1',
      sessionId: 'session-1',
      title: '¿Qué opción?',
      prompt: 'Elige una',
      options: [{ id: 'a', label: 'A' }],
      allowFreeText: true,
      requiresTap: false,
      status: 'open',
      createdAt: '2026-01-01T10:00:00.000Z',
    };
    stubFetch(() =>
      makeSseResponse(
        `event: user-question\ndata: ${JSON.stringify({ type: 'user-question', ...question })}\n\n`,
        `event: user-question\ndata: ${JSON.stringify({ type: 'user-question', ...question })}\n\n`,
        'event: done\ndata: {"reason":"complete"}\n\n',
      ),
    );

    const chat = useSseChat();
    await chat.sendMessage('session-question', 'Hola');

    expect(chat.openQuestions.value).toHaveLength(1);
    expect(chat.openQuestions.value[0].id).toBe('question-1');
    expect(chat.openQuestions.value[0].title).toBe('¿Qué opción?');
  });

  it('attachToActiveRun restores queued messages from the snapshot', async () => {
    const queued = [
      {
        id: 'q1',
        message: 'Pendiente',
        attachmentIds: [],
        enqueuedAt: '2026-01-01T10:00:00.000Z',
      },
    ];
    const fetchMock = vi.fn(() => makeSseResponse('event: done\ndata: {"reason":"complete"}\n\n'));
    vi.stubGlobal('fetch', fetchMock);
    const chat = useSseChat();

    const promise = chat.attachToActiveRun('session-attach', {
      runId: 'run-1',
      sessionId: 'session-attach',
      state: 'thinking',
      statusMessage: 'Pensando...',
      startedAt: new Date().toISOString(),
      notifyOnFinish: false,
      accumulatedText: '',
      toolResults: [],
      files: [],
      pendingApprovals: [],
      queuedCount: 1,
      queuedMessages: queued,
    });

    expect(chat.queuedMessages.value).toEqual(queued);
    await promise;
  });

  it('loadOpenQuestions loads open questions for the session', async () => {
    const question = {
      id: 'q1',
      sessionId: 'session-1',
      title: '¿Seguir?',
      prompt: 'Elige',
      options: [],
      allowFreeText: true,
      requiresTap: false,
      status: 'open',
      createdAt: '2026-01-01T10:00:00.000Z',
    };
    const ofetchSpy = vi.fn().mockResolvedValue([question]);
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();

    await chat.loadOpenQuestions('session-1');

    expect(ofetchSpy).toHaveBeenCalledWith(
      '/sessions/session-1/questions',
      expect.objectContaining({ query: { status: 'open' } }),
    );
    expect(chat.openQuestions.value).toEqual([question]);
  });

  it('answerOpenQuestion posts the answer and removes the question locally', async () => {
    const response = {
      question: { id: 'q1', status: 'answered' },
      formattedReply: 'Respuesta',
      continued: true,
    };
    const ofetchSpy = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();
    chat.openQuestions.value = [
      {
        id: 'q1',
        sessionId: 'session-1',
        title: '¿Seguir?',
        prompt: 'Elige',
        options: [],
        allowFreeText: true,
        requiresTap: false,
        status: 'open',
        createdAt: '2026-01-01T10:00:00.000Z',
      },
    ];

    const result = await chat.answerOpenQuestion('q1', {
      selectedOptionId: 'opt-1',
      continueInBackground: true,
    });

    expect(ofetchSpy).toHaveBeenCalledWith(
      '/questions/q1/answer',
      expect.objectContaining({
        method: 'POST',
        body: { selectedOptionId: 'opt-1', continueInBackground: true },
      }),
    );
    expect(result).toEqual(response);
    expect(chat.openQuestions.value).toEqual([]);
  });

  it('dismissOpenQuestion posts dismiss and removes the question locally', async () => {
    const ofetchSpy = vi.fn().mockResolvedValue({ question: { id: 'q1', status: 'dismissed' } });
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();
    chat.openQuestions.value = [
      {
        id: 'q1',
        sessionId: 'session-1',
        title: '¿Seguir?',
        prompt: 'Elige',
        options: [],
        allowFreeText: true,
        requiresTap: false,
        status: 'open',
        createdAt: '2026-01-01T10:00:00.000Z',
      },
    ];

    await chat.dismissOpenQuestion('q1');

    expect(ofetchSpy).toHaveBeenCalledWith(
      '/questions/q1/dismiss',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(chat.openQuestions.value).toEqual([]);
  });

  it('enqueueMessage and redirectRun send attachment ids', async () => {
    const ofetchSpy = vi
      .fn()
      .mockResolvedValueOnce({ item: { id: 'q1' }, count: 1 })
      .mockResolvedValueOnce({ item: { id: 'q2' } });
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();
    const attachment = {
      id: 'file-1',
      mediaType: 'image/png',
      fileName: 'foto.png',
      size: 10,
      url: '/api/v1/files/file-1',
    };

    await chat.enqueueMessage('session-1', 'Mensaje', [attachment]);
    expect(ofetchSpy).toHaveBeenNthCalledWith(
      1,
      '/chat/session-1/queue',
      expect.objectContaining({
        method: 'POST',
        body: { message: 'Mensaje', attachmentIds: ['file-1'] },
      }),
    );

    await chat.redirectRun('session-1', 'Redirigir', [attachment]);
    expect(ofetchSpy).toHaveBeenNthCalledWith(
      2,
      '/chat/session-1/redirect',
      expect.objectContaining({
        method: 'POST',
        body: { message: 'Redirigir', attachmentIds: ['file-1'] },
      }),
    );
  });

  it('removeQueuedMessage and clearQueue update local state', async () => {
    const ofetchSpy = vi
      .fn()
      .mockResolvedValueOnce({ removed: true })
      .mockResolvedValueOnce({ cleared: 1 });
    vi.stubGlobal('$fetch', ofetchSpy);
    const chat = useSseChat();
    chat.queuedMessages.value = [
      { id: 'q1', message: 'Uno', attachmentIds: [], enqueuedAt: '2026-01-01T10:00:00.000Z' },
      { id: 'q2', message: 'Dos', attachmentIds: [], enqueuedAt: '2026-01-01T10:01:00.000Z' },
    ];

    await chat.removeQueuedMessage('session-1', 'q1');
    expect(ofetchSpy).toHaveBeenNthCalledWith(
      1,
      '/chat/session-1/queue/q1',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(chat.queuedMessages.value.map((item) => item.id)).toEqual(['q2']);

    await chat.clearQueue('session-1');
    expect(ofetchSpy).toHaveBeenNthCalledWith(
      2,
      '/chat/session-1/queue',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(chat.queuedMessages.value).toEqual([]);
  });
});
