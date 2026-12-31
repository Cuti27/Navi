import type {
  ActiveRunSnapshot,
  ApprovalPayload,
  ErrorEvent,
  QueuedMessage,
  StatusEvent,
  ToolSummaryCall,
  UIMessage,
  UploadedFile,
  UserQuestion,
} from '~/lib/types';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  modelId: string;
}

export function useSseChat() {
  const api = useNaviApi();
  const agent = useAgentStore();
  const feedback = usePwaFeedback();

  const messages = ref<UIMessage[]>([]);
  const isStreaming = ref(false);
  const error = ref<string | null>(null);
  const statusMessage = ref<string | null>(null);
  const pendingApprovals = ref<ApprovalPayload[]>([]);
  const currentToolCalls = ref<ToolSummaryCall[]>([]);
  const notifyOnFinish = ref(false);
  const queuedMessages = ref<QueuedMessage[]>([]);
  const openQuestions = ref<UserQuestion[]>([]);
  const tokenUsage = ref<TokenUsage | null>(null);

  let abortController: AbortController | null = null;

  function resetMessages() {
    messages.value = [];
    statusMessage.value = null;
    pendingApprovals.value = [];
    currentToolCalls.value = [];
    notifyOnFinish.value = false;
    queuedMessages.value = [];
    openQuestions.value = [];
    tokenUsage.value = null;
  }

  function loadHistory(
    backendMessages: Array<{
      id: string;
      role: string;
      content: string;
      createdAt: string;
      parts?: unknown;
      imageUrl?: string | null;
    }>,
  ) {
    messages.value = backendMessages
      .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content.trim() !== ''))
      .map((m) => {
        // Map persisted file parts (e.g. { type: "file", id, mediaType }) back
        // to images so generated files render again after a page reload.
        const parts = Array.isArray(m.parts) ? m.parts : [];
        const images = parts
          .filter(
            (p): p is { type: string; id: string; mediaType?: string } =>
              typeof p === 'object' && p !== null && (p as { type?: string }).type === 'file',
          )
          .map((p) => ({
            id: p.id,
            mediaType: p.mediaType ?? 'application/octet-stream',
            url: `${api.baseURL}/files/${p.id}`,
          }));

        return {
          id: m.id,
          role: m.role as 'user' | 'assistant',
          content: m.content,
          images: images.length > 0 ? images : undefined,
          createdAt: m.createdAt,
        };
      });
  }

  async function loadPendingApprovals(sessionId: string) {
    try {
      const approvals = await api.getPendingApprovals(sessionId);
      pendingApprovals.value = approvals
        .filter((a) => a.status === 'pending')
        .map((a) => ({
          approvalId: a.id,
          toolCallId: a.toolCallId,
          toolName: a.toolName,
          description: a.description ?? `Navi quiere ejecutar '${a.toolName}'`,
          input: a.input,
          signature: a.signature ?? undefined,
        }));
      if (pendingApprovals.value.length > 0) {
        agent.setState('awaiting-approval');
      }
    } catch (err) {
      console.error('Failed to load pending approvals', err);
    }
  }

  function addUserMessage(text: string, attachments: UploadedFile[] = []) {
    messages.value.push({
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      ...(attachments.length > 0
        ? {
            images: attachments.map((f) => ({
              id: f.id,
              mediaType: f.mediaType,
              url: `${api.baseURL}/files/${f.id}`,
            })),
          }
        : {}),
      createdAt: new Date().toISOString(),
    });
  }

  function addAssistantPlaceholder() {
    messages.value.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    });
  }

  function appendToLastAssistant(text: string) {
    const last = messages.value[messages.value.length - 1];
    if (last && last.role === 'assistant') {
      messages.value[messages.value.length - 1] = {
        ...last,
        content: last.content + text,
      };
    }
  }

  function removePendingApproval(approvalId: string) {
    pendingApprovals.value = pendingApprovals.value.filter((a) => a.approvalId !== approvalId);
  }

  function pruneEmptyAssistantBeforeTool() {
    const len = messages.value.length;
    if (len < 2) return;
    const beforeTool = messages.value[len - 2];
    if (beforeTool?.role === 'assistant' && beforeTool.content === '') {
      messages.value = messages.value.filter((_, idx) => idx !== len - 2);
    }
  }

  function pruneTrailingEmptyAssistant() {
    const last = messages.value[messages.value.length - 1];
    // Keep the assistant message if it carries generated images, even when it
    // has no text content (a model can emit a file part with no text-delta).
    if (last?.role === 'assistant' && last.content === '' && !last.images?.length) {
      messages.value = messages.value.slice(0, -1);
    }
  }

  function pushToolSummary() {
    if (currentToolCalls.value.length === 0) return;

    const count = currentToolCalls.value.length;
    const label = `${count} tool${count > 1 ? 's' : ''} llamada${count > 1 ? 's' : ''}`;

    messages.value.push({
      id: crypto.randomUUID(),
      role: 'tool-summary',
      content: label,
      meta: { calls: [...currentToolCalls.value] },
      createdAt: new Date().toISOString(),
    });

    currentToolCalls.value = [];
  }

  function parseSseEvents(buffer: string): Array<{ event: string; data: string }> {
    const events: Array<{ event: string; data: string }> = [];
    const blocks = buffer.split('\n\n');
    for (const block of blocks) {
      if (!block.trim()) continue;
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        // Ignore SSE comments such as ": keepalive".
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          // Per the SSE spec, consecutive "data:" lines are concatenated
          // with "\n". Only the single optional space after "data:" is stripped.
          let d = line.slice(5);
          if (d.startsWith(' ')) d = d.slice(1);
          dataLines.push(d);
        }
      }
      const data = dataLines.join('\n');
      if (data || event !== 'message') {
        events.push({ event, data });
      }
    }
    return events;
  }

  async function readStream(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    onEvent: (event: string, data: string) => void,
  ) {
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      const events = parseSseEvents(parts.join('\n\n'));
      for (const ev of events) {
        onEvent(ev.event, ev.data);
      }
    }
    if (buffer.trim()) {
      const events = parseSseEvents(buffer);
      for (const ev of events) onEvent(ev.event, ev.data);
    }
  }

  function handleEvent(event: string, data: string) {
    if (event === 'message') {
      let text = data;
      try {
        text = JSON.parse(data);
      } catch {
        // legacy backends sent raw text; keep it as-is
      }

      // After a tool-result/tool-denied event the assistant continues the
      // same stream with a new assistant message. Make sure there is a
      // placeholder to append to.
      const last = messages.value[messages.value.length - 1];
      if (!last || last.role !== 'assistant') {
        addAssistantPlaceholder();
      }

      statusMessage.value = null;
      appendToLastAssistant(text);
      agent.setState('thinking');
      return;
    }

    if (event === 'status') {
      try {
        const payload: Partial<StatusEvent> = JSON.parse(data);
        if (typeof payload.message === 'string' && payload.message.trim()) {
          statusMessage.value = payload.message.trim();
          agent.setState(payload.phase === 'tool' ? 'tool-calling' : 'thinking');
        }
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'error') {
      try {
        const payload: Partial<ErrorEvent> = JSON.parse(data);
        error.value =
          typeof payload.message === 'string' && payload.message.trim()
            ? payload.message.trim()
            : 'Error al generar la respuesta';
      } catch {
        error.value = 'Error al generar la respuesta';
      }
      statusMessage.value = null;
      pruneTrailingEmptyAssistant();
      agent.setState('error');
      return;
    }

    if (event === 'file') {
      try {
        const payload = JSON.parse(data);
        const last = messages.value[messages.value.length - 1];
        if (!last || last.role !== 'assistant') {
          addAssistantPlaceholder();
        }
        const assistant = messages.value[messages.value.length - 1];
        if (assistant) {
          messages.value[messages.value.length - 1] = {
            ...assistant,
            images: [
              ...(assistant.images ?? []),
              { id: payload.id, mediaType: payload.mediaType, url: payload.url },
            ],
          };
        }
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'queue-updated') {
      try {
        const payload = JSON.parse(data) as { items?: unknown };
        queuedMessages.value = Array.isArray(payload.items)
          ? (payload.items as QueuedMessage[])
          : [];
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'redirecting') {
      statusMessage.value = 'Redirigiendo respuesta...';
      return;
    }

    if (event === 'queued-message-started') {
      try {
        const payload = JSON.parse(data) as {
          id?: string;
          message?: string;
          attachmentIds?: string[];
        };
        const messageText = typeof payload.message === 'string' ? payload.message : '';
        const last = messages.value[messages.value.length - 1];
        if (!last || last.role !== 'user' || last.content !== messageText) {
          addUserMessage(messageText);
        }
        addAssistantPlaceholder();
        statusMessage.value = 'Procesando mensaje en cola...';
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'usage') {
      try {
        const payload = JSON.parse(data) as Partial<TokenUsage>;
        if (payload && typeof payload === 'object') {
          tokenUsage.value = {
            inputTokens: Number(payload.inputTokens ?? 0),
            outputTokens: Number(payload.outputTokens ?? 0),
            totalInputTokens: Number(payload.totalInputTokens ?? 0),
            totalOutputTokens: Number(payload.totalOutputTokens ?? 0),
            modelId: typeof payload.modelId === 'string' ? payload.modelId : '',
          };
        }
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'user-question') {
      try {
        const payload = JSON.parse(data) as UserQuestion & { type?: string };
        if (payload && typeof payload.id === 'string') {
          if (!openQuestions.value.some((item) => item.id === payload.id)) {
            openQuestions.value.push(payload);
          }
        }
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'tool-approval-request') {
      try {
        const payload = JSON.parse(data);
        if (!pendingApprovals.value.some((a) => a.approvalId === payload.approvalId)) {
          pendingApprovals.value.push({
            approvalId: payload.approvalId,
            toolCallId: payload.toolCallId,
            toolName: payload.toolName,
            description: payload.description || `Navi quiere ejecutar '${payload.toolName}'`,
            input: payload.input,
            signature: payload.signature,
          });
        }
        statusMessage.value = null;
        agent.setState('awaiting-approval');
        void feedback.notify({
          title: 'Navi solicita aprobación',
          body: payload.description || `Navi quiere ejecutar '${payload.toolName}'`,
          tag: `approval-${payload.approvalId}`,
        });
      } catch {
        // ignore malformed event
      }
      return;
    }

    if (event === 'tool-result') {
      try {
        const payload = JSON.parse(data);
        currentToolCalls.value.push({
          toolName: payload.toolName,
          input: payload.input,
        });
        pruneEmptyAssistantBeforeTool();
        agent.setState('tool-calling');
      } catch {
        // ignore
      }
      return;
    }

    if (event === 'tool-output-denied') {
      try {
        pruneEmptyAssistantBeforeTool();
        agent.setState('tool-calling');
      } catch {
        // ignore
      }
      return;
    }

    if (event === 'done') {
      statusMessage.value = null;
      try {
        const payload = JSON.parse(data);
        if (payload.reason === 'awaiting-approval') {
          agent.setState('awaiting-approval');
        } else if (payload.reason === 'error') {
          agent.setState('error');
          pruneTrailingEmptyAssistant();
          pushToolSummary();
        } else if (payload.reason === 'cancelled') {
          agent.setState('idle');
          pruneTrailingEmptyAssistant();
          pushToolSummary();
          notifyOnFinish.value = false;
        } else {
          agent.setState('idle');
          pruneTrailingEmptyAssistant();
          pushToolSummary();
        }
      } catch {
        agent.setState('idle');
        pruneTrailingEmptyAssistant();
        pushToolSummary();
      }
      // Force the UI out of streaming mode immediately. Some browsers do not
      // fire reader.done promptly even after the server closes the connection.
      isStreaming.value = false;
      abortController?.abort();
      return;
    }
  }

  function detach() {
    abortController?.abort();
    abortController = null;
    isStreaming.value = false;
    statusMessage.value = null;
  }

  // Backwards-compatible alias. Leaving the chat only detaches the local
  // SSE reader; the background run keeps going on the server.
  const cancel = detach;

  async function stopGeneration(sessionId: string) {
    await api.cancelChat(sessionId).catch(() => {});
    detach();
    notifyOnFinish.value = false;
    pruneTrailingEmptyAssistant();
    agent.setState('idle');
  }

  async function toggleNotifyOnFinish(sessionId: string) {
    const res = await api.setNotifyOnFinish(sessionId, !notifyOnFinish.value);
    notifyOnFinish.value = res.notifyOnFinish;
  }

  async function attachToActiveRun(sessionId: string, activeRun: ActiveRunSnapshot) {
    if (isStreaming.value) return;
    error.value = null;
    isStreaming.value = true;
    notifyOnFinish.value = activeRun.notifyOnFinish;
    if (Array.isArray(activeRun.queuedMessages)) {
      queuedMessages.value = activeRun.queuedMessages;
    }
    statusMessage.value = activeRun.statusMessage ?? 'Trabajando...';
    agent.setState(activeRun.state === 'tool-calling' ? 'tool-calling' : 'thinking');

    const last = messages.value[messages.value.length - 1];
    if (!last || last.role !== 'assistant' || last.content !== '') {
      addAssistantPlaceholder();
    }

    abortController = new AbortController();

    try {
      const response = await api.attachSessionStream(sessionId, abortController.signal);
      if (!response.body) throw new Error('Respuesta sin cuerpo de stream');
      const reader = response.body.getReader();
      await readStream(reader, handleEvent);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      error.value = err instanceof Error ? err.message : 'Error de conexión';
      pruneTrailingEmptyAssistant();
      agent.setState('error');
    } finally {
      abortController = null;
      statusMessage.value = null;
      isStreaming.value = false;
      notifyOnFinish.value = false;
    }
  }

  async function sendMessage(
    sessionId: string,
    userMessage: string,
    attachments: UploadedFile[] = [],
  ) {
    if (isStreaming.value) return;
    if (!userMessage.trim() && attachments.length === 0) return;
    error.value = null;
    isStreaming.value = true;
    statusMessage.value = 'Pensando...';
    agent.setState('thinking');

    // If the user starts typing while a tool approval is pending, cancel all
    // pending approvals and continue with the new message.
    const cancelPendingApprovals = pendingApprovals.value.length > 0;
    if (cancelPendingApprovals) {
      pendingApprovals.value = [];
    }

    currentToolCalls.value = [];

    addUserMessage(userMessage, attachments);
    addAssistantPlaceholder();

    abortController = new AbortController();

    try {
      const response = await api.sendMessage(
        sessionId,
        userMessage,
        cancelPendingApprovals,
        abortController.signal,
        attachments.length > 0 ? attachments.map((f) => f.id) : undefined,
      );
      if (!response.body) throw new Error('Respuesta sin cuerpo de stream');
      const reader = response.body.getReader();
      await readStream(reader, handleEvent);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      error.value = err instanceof Error ? err.message : 'Error de conexión';
      pruneTrailingEmptyAssistant();
      agent.setState('error');
    } finally {
      abortController = null;
      statusMessage.value = null;
      isStreaming.value = false;
      notifyOnFinish.value = false;
    }
  }

  async function submitApproval(
    sessionId: string,
    approvalId: string,
    approved: boolean,
    reason?: string,
  ) {
    if (isStreaming.value) return;

    const approval = pendingApprovals.value.find((a) => a.approvalId === approvalId);
    if (!approval) return;

    // Record the user's choice on this approval. We only send the batch to
    // the backend once every pending approval from the current step has been
    // answered. The AI SDK requires all tool calls in a step to be resolved
    // together; sending partial responses leaves tool calls without results
    // and causes a MissingToolResultsError.
    approval.response = { approvalId, approved, reason };

    const unanswered = pendingApprovals.value.filter((a) => a.response === undefined);
    if (unanswered.length > 0) {
      return;
    }

    error.value = null;
    isStreaming.value = true;
    statusMessage.value = 'Procesando aprobación...';
    agent.setState('thinking');

    const responses = pendingApprovals.value.map((a) => a.response!);
    pendingApprovals.value = [];

    abortController = new AbortController();

    try {
      const response = await api.submitApprovals(
        {
          sessionId,
          responses,
        },
        abortController.signal,
      );
      if (!response.body) throw new Error('Respuesta sin cuerpo de stream');
      const reader = response.body.getReader();
      addAssistantPlaceholder();
      await readStream(reader, handleEvent);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      error.value = err instanceof Error ? err.message : 'Error al enviar aprobación';
      pruneTrailingEmptyAssistant();
      agent.setState('error');
    } finally {
      abortController = null;
      statusMessage.value = null;
      isStreaming.value = false;
      notifyOnFinish.value = false;
    }
  }

  async function loadOpenQuestions(sessionId: string) {
    try {
      const questions = await api.getSessionQuestions?.(sessionId, 'open');
      openQuestions.value = Array.isArray(questions) ? questions : [];
      return questions;
    } catch (err) {
      console.error('Failed to load open questions', err);
      return undefined;
    }
  }

  async function answerOpenQuestion(
    questionId: string,
    body: { selectedOptionId?: string; answerText?: string; continueInBackground?: boolean },
  ) {
    const result = await api.answerQuestion?.(questionId, body);
    openQuestions.value = openQuestions.value.filter((question) => question.id !== questionId);
    return result;
  }

  async function dismissOpenQuestion(questionId: string) {
    const result = await api.dismissQuestion?.(questionId);
    openQuestions.value = openQuestions.value.filter((question) => question.id !== questionId);
    return result;
  }

  async function enqueueMessage(
    sessionId: string,
    message: string,
    attachments: UploadedFile[] = [],
  ) {
    const attachmentIds = attachments.length > 0 ? attachments.map((file) => file.id) : undefined;
    return api.enqueueMessage?.(sessionId, message, attachmentIds);
  }

  async function redirectRun(sessionId: string, message: string, attachments: UploadedFile[] = []) {
    const attachmentIds = attachments.length > 0 ? attachments.map((file) => file.id) : undefined;
    return api.redirectRun?.(sessionId, message, attachmentIds);
  }

  async function removeQueuedMessage(sessionId: string, queueId: string) {
    const result = await api.removeQueuedMessage?.(sessionId, queueId);
    queuedMessages.value = queuedMessages.value.filter((item) => item.id !== queueId);
    return result;
  }

  async function clearQueue(sessionId: string) {
    const result = await api.clearQueue?.(sessionId);
    queuedMessages.value = [];
    return result;
  }

  return {
    messages,
    isStreaming,
    error,
    statusMessage,
    pendingApprovals,
    notifyOnFinish,
    queuedMessages,
    openQuestions,
    tokenUsage,
    sendMessage,
    submitApproval,
    loadHistory,
    loadPendingApprovals,
    resetMessages,
    detach,
    cancel,
    stopGeneration,
    toggleNotifyOnFinish,
    attachToActiveRun,
    loadOpenQuestions,
    answerOpenQuestion,
    dismissOpenQuestion,
    enqueueMessage,
    redirectRun,
    removeQueuedMessage,
    clearQueue,
  };
}
