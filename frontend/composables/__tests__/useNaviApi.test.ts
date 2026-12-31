import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useAuthStore } from '~/stores/auth';

const apiBase = 'http://localhost:3000/api/v1';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase },
}));

describe('useNaviApi', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const auth = useAuthStore();
    auth.setToken('test-token');
  });

  it('getSessions returns sessions', async () => {
    const mockFetch = vi.fn().mockResolvedValue([{ id: '1', title: 'Chat 1' }]);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const sessions = await api.getSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].title).toBe('Chat 1');
  });

  it('createSession creates a session', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ id: 'new-id', title: 'New Chat' });
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const session = await api.createSession('New Chat');
    expect(session.id).toBe('new-id');
  });

  it('deleteSession returns void on success', async () => {
    const mockFetch = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.deleteSession('some-id')).resolves.toBeUndefined();
  });

  it('getPendingApprovals returns approvals', async () => {
    const mockFetch = vi.fn().mockResolvedValue([]);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const approvals = await api.getPendingApprovals('s1');
    expect(approvals).toEqual([]);
  });

  it('getPrototypes fetches prototypes with auth header', async () => {
    const prototypes = [{ slug: 'demo', title: 'Demo' }];
    const mockFetch = vi.fn().mockResolvedValue(prototypes);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.getPrototypes();

    expect(result).toEqual(prototypes);
    expect(mockFetch).toHaveBeenCalledWith('/prototypes', {
      baseURL: apiBase,
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('createPrototypePreviewToken posts to encoded slug preview-token endpoint', async () => {
    const tokenResponse = {
      previewUrl: 'http://localhost:3002/p/demo/tok/',
      expiresAt: new Date().toISOString(),
    };
    const mockFetch = vi.fn().mockResolvedValue(tokenResponse);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.createPrototypePreviewToken('demo card');

    expect(result).toEqual(tokenResponse);
    expect(mockFetch).toHaveBeenCalledWith('/prototypes/demo%20card/preview-token', {
      baseURL: apiBase,
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('promotePrototype posts to encoded slug promote endpoint', async () => {
    const promoteResponse = {
      slug: 'demo',
      projectPath: 'projects/demo',
      promotedAt: new Date().toISOString(),
    };
    const mockFetch = vi.fn().mockResolvedValue(promoteResponse);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.promotePrototype('demo');

    expect(result).toEqual(promoteResponse);
    expect(mockFetch).toHaveBeenCalledWith('/prototypes/demo/promote', {
      baseURL: apiBase,
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('deletePrototype sends DELETE to encoded slug endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.deletePrototype('demo/card')).resolves.toBeUndefined();

    expect(mockFetch).toHaveBeenCalledWith('/prototypes/demo%2Fcard', {
      baseURL: apiBase,
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('ensurePrototypeSession posts to the encoded slug session endpoint', async () => {
    const ensured = { sessionId: 'session-demo', created: false };
    const mockFetch = vi.fn().mockResolvedValue(ensured);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.ensurePrototypeSession('demo card');

    expect(result).toEqual(ensured);
    expect(mockFetch).toHaveBeenCalledWith('/prototypes/demo%20card/session', {
      baseURL: apiBase,
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('getPrototypeFile fetches a prototype file by path query', async () => {
    const file = {
      slug: 'demo',
      path: 'src/index.html',
      content: '<h1>Hola</h1>',
      size: 14,
      mediaType: 'text/html',
    };
    const mockFetch = vi.fn().mockResolvedValue(file);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.getPrototypeFile('demo/card', 'src/index.html');

    expect(result).toEqual(file);
    expect(mockFetch).toHaveBeenCalledWith('/prototypes/demo%2Fcard/file', {
      baseURL: apiBase,
      query: { path: 'src/index.html' },
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('getSession requests session detail including activeRun type', async () => {
    const payload = { session: { id: 's1', title: 'Chat' }, messages: [], activeRun: null };
    const mockFetch = vi.fn().mockResolvedValue(payload);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.getSession('s1');

    expect(result).toEqual(payload);
    expect(mockFetch).toHaveBeenCalledWith('/sessions/s1', {
      baseURL: apiBase,
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('sendMessage includes attachmentIds only when non-empty', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('data: ok\n\n', { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();

    await api.sendMessage('s1', 'hola', false, undefined, []);
    const firstBody = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(firstBody).toEqual({
      sessionId: 's1',
      message: 'hola',
      cancelPendingApprovals: false,
    });

    await api.sendMessage('s1', 'con imagen', true, undefined, ['f1', 'f2']);
    const secondBody = JSON.parse(mockFetch.mock.calls[1][1].body);
    expect(secondBody).toEqual({
      sessionId: 's1',
      message: 'con imagen',
      cancelPendingApprovals: true,
      attachmentIds: ['f1', 'f2'],
    });
  });

  it('uploadFile sends multipart form data with sessionId and file', async () => {
    const uploaded = {
      id: 'f1',
      mediaType: 'image/png',
      fileName: 'foto.png',
      size: 4,
      url: '/api/v1/files/f1',
    };
    const mockFetch = vi.fn().mockResolvedValue(uploaded);
    vi.stubGlobal('$fetch', mockFetch);
    const appendSpy = vi.spyOn(FormData.prototype, 'append');

    try {
      const { useNaviApi } = await import('../useNaviApi');
      const api = useNaviApi();
      const result = await api.uploadFile(
        's1',
        new Blob(['data'], { type: 'image/png' }),
        'foto.png',
      );

      expect(result).toEqual(uploaded);
      expect(mockFetch).toHaveBeenCalledWith('/files', {
        baseURL: apiBase,
        method: 'POST',
        body: expect.any(FormData),
        headers: { Authorization: 'Bearer test-token' },
      });
      const fd = mockFetch.mock.calls[0][1].body as FormData;
      expect(fd.get('sessionId')).toBe('s1');
      expect(fd.get('file')).toBeInstanceOf(File);
      expect(appendSpy).toHaveBeenCalledWith('file', expect.any(Blob), 'foto.png');
    } finally {
      appendSpy.mockRestore();
    }
  });

  it('transcribeAudio deduces file name extension from blob type', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ text: 'hola' });
    vi.stubGlobal('$fetch', mockFetch);
    const appendSpy = vi.spyOn(FormData.prototype, 'append');

    try {
      const { useNaviApi } = await import('../useNaviApi');
      const api = useNaviApi();

      const cases: Array<[string, string]> = [
        ['audio/mp4', 'voice.mp4'],
        ['audio/webm;codecs=opus', 'voice.webm'],
        ['audio/ogg', 'voice.ogg'],
        ['audio/mpeg', 'voice.mp3'],
        ['audio/x-unknown', 'voice.wav'],
      ];
      await Promise.all(
        cases.map(([mime]) => api.transcribeAudio(new Blob(['x'], { type: mime }))),
      );
      expect(mockFetch.mock.calls.every((call) => call[0] === '/chat/transcribe')).toBe(true);
      expect(
        mockFetch.mock.calls.every(
          (call) => (call[1].body as FormData).get('audio') instanceof File,
        ),
      ).toBe(true);
      const audioNames = appendSpy.mock.calls
        .filter(([name]) => name === 'audio')
        .map(([, , fileName]) => fileName);
      expect(audioNames).toEqual(cases.map(([, expectedName]) => expectedName));

      appendSpy.mockClear();
      await api.transcribeAudio(new Blob(['x'], { type: 'audio/mp4' }), 'custom.mp4');
      expect(appendSpy).toHaveBeenCalledWith('audio', expect.any(Blob), 'custom.mp4');
    } finally {
      appendSpy.mockRestore();
    }
  });

  it('attachSessionStream and openSessionsEvents use authenticated fetch', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);
    const controller = new AbortController();

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const streamRes = await api.attachSessionStream('s1', controller.signal);
    const eventsRes = await api.openSessionsEvents(controller.signal);

    expect(streamRes.status).toBe(200);
    expect(eventsRes.status).toBe(200);
    expect(mockFetch).toHaveBeenNthCalledWith(1, `${apiBase}/sessions/s1/stream`, {
      method: 'GET',
      headers: { Authorization: 'Bearer test-token' },
      signal: controller.signal,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, `${apiBase}/sessions/events`, {
      method: 'GET',
      headers: { Authorization: 'Bearer test-token' },
      signal: controller.signal,
    });
  });

  it('cancelChat posts to cancel endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ cancelled: true });
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.cancelChat('s1')).resolves.toEqual({ cancelled: true });
    expect(mockFetch).toHaveBeenCalledWith('/chat/s1/cancel', {
      baseURL: apiBase,
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('setNotifyOnFinish posts enabled flag', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ active: true, notifyOnFinish: true });
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.setNotifyOnFinish('s1', true)).resolves.toEqual({
      active: true,
      notifyOnFinish: true,
    });
    expect(mockFetch).toHaveBeenCalledWith('/chat/s1/notify-on-finish', {
      baseURL: apiBase,
      method: 'POST',
      body: { enabled: true },
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('getProvidersStatus, getMcpServices and getMcpTools fetch status endpoints', async () => {
    const status = {
      assistant: { provider: 'openai', model: 'gpt', baseUrl: null },
      coder: { provider: 'openai', model: 'gpt', baseUrl: null, inherited: true },
      fallback: null,
      supportedProviders: ['openai'],
    };
    const services = [{ name: 'isopulse', status: 'connected', tools: [] }];
    const tools = [{ name: 'kb_index', serverName: 'isopulse', enabled: true }];
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(status)
      .mockResolvedValueOnce(services)
      .mockResolvedValueOnce(tools);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.getProvidersStatus()).resolves.toEqual(status);
    await expect(api.getMcpServices()).resolves.toEqual(services);
    await expect(api.getMcpTools()).resolves.toEqual(tools);
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/providers/status', {
      baseURL: apiBase,
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/mcp/services', {
      baseURL: apiBase,
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/mcp/tools', {
      baseURL: apiBase,
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('toggleMcpTool patches encoded tool name with enabled state', async () => {
    const tool = { name: 'ns/tool', serverName: 'srv', enabled: false };
    const mockFetch = vi.fn().mockResolvedValue(tool);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.toggleMcpTool('ns/tool', false)).resolves.toEqual(tool);
    expect(mockFetch).toHaveBeenCalledWith('/mcp/tools/ns%2Ftool', {
      baseURL: apiBase,
      method: 'PATCH',
      body: { enabled: false },
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('setPrototypePin and clearPrototypePin call pin endpoint', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ slug: 'demo', protected: true })
      .mockResolvedValueOnce({ slug: 'demo', protected: false });
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.setPrototypePin('demo', '1234')).resolves.toEqual({
      slug: 'demo',
      protected: true,
    });
    await expect(api.clearPrototypePin('demo')).resolves.toEqual({
      slug: 'demo',
      protected: false,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/prototypes/demo/pin', {
      baseURL: apiBase,
      method: 'PUT',
      body: { pin: '1234' },
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/prototypes/demo/pin', {
      baseURL: apiBase,
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
    });
  });

  it('downloadPrototypeZip fetches zip with auth and returns blob', async () => {
    const zip = new Blob(['zip-bytes'], { type: 'application/zip' });
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      blob: vi.fn().mockResolvedValue(zip),
    });
    vi.stubGlobal('fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    const result = await api.downloadPrototypeZip('demo/card');

    expect(result).toBe(zip);
    expect(mockFetch).toHaveBeenCalledWith(`${apiBase}/prototypes/demo%2Fcard/download`, {
      method: 'GET',
      headers: { Authorization: 'Bearer test-token' },
    });
  });

  it('downloadPrototypeZip throws on non-ok response', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      text: vi.fn().mockResolvedValue('Prototype not found'),
    });
    vi.stubGlobal('fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.downloadPrototypeZip('missing')).rejects.toThrow(
      'Error 404: Prototype not found',
    );
  });

  const authHeaders = {
    Authorization: 'Bearer test-token',
    'Content-Type': 'application/json',
  };

  it('updateSession supports legacy string title and object modelOverride payloads', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ id: 's1', title: 'Nuevo' })
      .mockResolvedValueOnce({ id: 's1', title: 'Nuevo', modelOverride: 'openai:gpt-4o' })
      .mockResolvedValueOnce({ id: 's1', title: 'Nuevo', modelOverride: null });
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await api.updateSession('s1', 'Nuevo');
    await api.updateSession('s1', { modelOverride: 'openai:gpt-4o' });
    await api.updateSession('s1', { title: 'Nuevo', modelOverride: null });

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/sessions/s1', {
      baseURL: apiBase,
      method: 'PATCH',
      body: { title: 'Nuevo' },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/sessions/s1', {
      baseURL: apiBase,
      method: 'PATCH',
      body: { modelOverride: 'openai:gpt-4o' },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/sessions/s1', {
      baseURL: apiBase,
      method: 'PATCH',
      body: { title: 'Nuevo', modelOverride: null },
      headers: authHeaders,
    });
  });

  it('getForYou and question/artifact/session inbox methods use exact routes', async () => {
    const forYou = { approvals: [], questions: [], unreadSessions: [], counts: {} };
    const questions = [{ id: 'q1' }];
    const answer = { question: { id: 'q/1' }, formattedReply: 'ok', continued: true };
    const dismissed = { question: { id: 'q1' } };
    const marked = { sessionId: 's1', lastReadAt: '2026-01-01T00:00:00.000Z' };
    const artifacts = { sessionId: 's1', files: [], prototypes: [] };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(forYou)
      .mockResolvedValueOnce(questions)
      .mockResolvedValueOnce(questions)
      .mockResolvedValueOnce(answer)
      .mockResolvedValueOnce(dismissed)
      .mockResolvedValueOnce(marked)
      .mockResolvedValueOnce(artifacts);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.getForYou()).resolves.toEqual(forYou);
    await expect(api.getSessionQuestions('s1')).resolves.toEqual(questions);
    await expect(api.getSessionQuestions('s1', 'open')).resolves.toEqual(questions);
    await expect(
      api.answerQuestion('q/1', {
        selectedOptionId: 'a',
        answerText: 'detalle',
        continueInBackground: true,
      }),
    ).resolves.toEqual(answer);
    await expect(api.dismissQuestion('q1')).resolves.toEqual(dismissed);
    await expect(api.markSessionRead('s1')).resolves.toEqual(marked);
    await expect(api.getSessionArtifacts('s1')).resolves.toEqual(artifacts);

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/for-you', {
      baseURL: apiBase,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/sessions/s1/questions', {
      baseURL: apiBase,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/sessions/s1/questions', {
      baseURL: apiBase,
      headers: authHeaders,
      query: { status: 'open' },
    });
    expect(mockFetch).toHaveBeenNthCalledWith(4, '/questions/q%2F1/answer', {
      baseURL: apiBase,
      method: 'POST',
      body: { selectedOptionId: 'a', answerText: 'detalle', continueInBackground: true },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(5, '/questions/q1/dismiss', {
      baseURL: apiBase,
      method: 'POST',
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(6, '/sessions/s1/mark-read', {
      baseURL: apiBase,
      method: 'POST',
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(7, '/sessions/s1/artifacts', {
      baseURL: apiBase,
      headers: authHeaders,
    });
  });

  it('queue and redirect methods call the exact endpoints and payloads', async () => {
    const item = { id: 'm1', message: 'hola', attachmentIds: [], enqueuedAt: 'now' };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ items: [item], count: 1 })
      .mockResolvedValueOnce({ item, count: 1 })
      .mockResolvedValueOnce({ item, count: 2 })
      .mockResolvedValueOnce({ item })
      .mockResolvedValueOnce({ cleared: 1 })
      .mockResolvedValueOnce({ removed: true });
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.getQueue('s1')).resolves.toEqual({ items: [item], count: 1 });
    await expect(api.enqueueMessage('s1', 'hola')).resolves.toEqual({ item, count: 1 });
    await expect(api.enqueueMessage('s1', 'hola', ['a1'])).resolves.toEqual({ item, count: 2 });
    await expect(api.redirectRun('s1', 'nuevo')).resolves.toEqual({ item });
    await expect(api.clearQueue('s1')).resolves.toEqual({ cleared: 1 });
    await expect(api.removeQueuedMessage('s1', 'q/1')).resolves.toEqual({ removed: true });

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/chat/s1/queue', {
      baseURL: apiBase,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/chat/s1/queue', {
      baseURL: apiBase,
      method: 'POST',
      body: { message: 'hola' },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/chat/s1/queue', {
      baseURL: apiBase,
      method: 'POST',
      body: { message: 'hola', attachmentIds: ['a1'] },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(4, '/chat/s1/redirect', {
      baseURL: apiBase,
      method: 'POST',
      body: { message: 'nuevo' },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(5, '/chat/s1/queue', {
      baseURL: apiBase,
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(6, '/chat/s1/queue/q%2F1', {
      baseURL: apiBase,
      method: 'DELETE',
      headers: authHeaders,
    });
  });

  it('searchGlobal and rewindSession call the exact endpoints and query params', async () => {
    const result = { query: 'hola', sessions: [], messages: [] };
    const rewind = {
      session: { id: 's2', title: 'Rama' },
      draftText: 'hola',
      copiedCount: 1,
      parentSessionId: 's1',
      branchedFromMessageId: 'm1',
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce(rewind);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.searchGlobal('hola')).resolves.toEqual(result);
    await expect(api.searchGlobal('hola', { limit: 5, sessionId: 's1' })).resolves.toEqual(result);
    await expect(api.rewindSession('s1', { messageId: 'm1', title: 'Rama' })).resolves.toEqual(
      rewind,
    );

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/search', {
      baseURL: apiBase,
      query: { q: 'hola' },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/search', {
      baseURL: apiBase,
      query: { q: 'hola', limit: 5, sessionId: 's1' },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/sessions/s1/rewind', {
      baseURL: apiBase,
      method: 'POST',
      body: { messageId: 'm1', title: 'Rama' },
      headers: authHeaders,
    });
  });

  it('skills methods call the exact endpoints', async () => {
    const skills = { skills: [{ slug: 'deploy' }], count: 1 };
    const skill = { slug: 'deploy', content: '# Deploy' };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(skills)
      .mockResolvedValueOnce(skill)
      .mockResolvedValueOnce(skills);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.getSkills()).resolves.toEqual(skills);
    await expect(api.getSkill('deploy/app')).resolves.toEqual(skill);
    await expect(api.reloadSkills()).resolves.toEqual(skills);

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/skills', {
      baseURL: apiBase,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/skills/deploy%2Fapp', {
      baseURL: apiBase,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/skills/reload', {
      baseURL: apiBase,
      method: 'POST',
      headers: authHeaders,
    });
  });

  it('schedule methods call the exact endpoints and payloads', async () => {
    const task = { id: 'sched/1', title: 'Diaria' };
    const createInput = {
      title: 'Diaria',
      prompt: 'Resumen',
      scheduleKind: 'daily' as const,
      rule: { hour: 9, minute: 0 },
      timezone: 'Europe/Madrid',
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce([task])
      .mockResolvedValueOnce(task)
      .mockResolvedValueOnce({ ...task, enabled: false })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(task);
    vi.stubGlobal('$fetch', mockFetch);

    const { useNaviApi } = await import('../useNaviApi');
    const api = useNaviApi();
    await expect(api.getSchedules()).resolves.toEqual([task]);
    await expect(api.createSchedule(createInput)).resolves.toEqual(task);
    await expect(api.updateSchedule('sched/1', { enabled: false })).resolves.toEqual({
      ...task,
      enabled: false,
    });
    await expect(api.deleteSchedule('sched/1')).resolves.toBeUndefined();
    await expect(api.runScheduleNow('sched/1')).resolves.toEqual(task);

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/schedules', {
      baseURL: apiBase,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/schedules', {
      baseURL: apiBase,
      method: 'POST',
      body: createInput,
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/schedules/sched%2F1', {
      baseURL: apiBase,
      method: 'PATCH',
      body: { enabled: false },
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(4, '/schedules/sched%2F1', {
      baseURL: apiBase,
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(mockFetch).toHaveBeenNthCalledWith(5, '/schedules/sched%2F1/run-now', {
      baseURL: apiBase,
      method: 'POST',
      headers: authHeaders,
    });
  });
});
