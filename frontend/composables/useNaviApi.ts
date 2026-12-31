import type {
  ActiveRunSnapshot,
  ApprovalSubmission,
  CreateScheduleInput,
  EnsurePrototypeSessionResponse,
  ForYouResponse,
  GlobalSearchResult,
  McpService,
  McpTool,
  Message,
  PendingApproval,
  PromotePrototypeResponse,
  PrototypeFileContent,
  PrototypeSummary,
  PreviewTokenResponse,
  ProvidersStatus,
  QueuedMessage,
  RewindResponse,
  ScheduledTask,
  Session,
  SessionArtifactsResponse,
  SkillDocument,
  SkillSummary,
  UpdateScheduleInput,
  UploadedFile,
  UserQuestion,
} from '~/lib/types';

const AUDIO_FILE_NAME_BY_MIME: Record<string, string> = {
  'audio/mp4': 'voice.mp4',
  'audio/webm': 'voice.webm',
  'audio/ogg': 'voice.ogg',
  'audio/mpeg': 'voice.mp3',
};

function defaultAudioFileName(blob: Blob): string {
  const normalized = blob.type.split(';')[0]?.trim().toLowerCase() ?? '';
  return AUDIO_FILE_NAME_BY_MIME[normalized] ?? 'voice.wav';
}

export function useNaviApi() {
  const config = useRuntimeConfig();
  const auth = useAuthStore();

  const baseURL = config.public.apiBase as string;

  const authHeaders = () => ({
    Authorization: `Bearer ${auth.token}`,
    'Content-Type': 'application/json',
  });

  async function getSessions(): Promise<Session[]> {
    return $fetch<Session[]>('/sessions', { baseURL, headers: authHeaders() });
  }

  async function createSession(title?: string): Promise<Session> {
    return $fetch<Session>('/sessions', {
      baseURL,
      method: 'POST',
      body: { title },
      headers: authHeaders(),
    });
  }

  async function getSession(
    id: string,
  ): Promise<{ session: Session; messages: Message[]; activeRun?: ActiveRunSnapshot | null }> {
    return $fetch<{ session: Session; messages: Message[]; activeRun?: ActiveRunSnapshot | null }>(
      `/sessions/${id}`,
      {
        baseURL,
        headers: authHeaders(),
      },
    );
  }

  async function updateSession(
    id: string,
    data: string | { title?: string; modelOverride?: string | null },
  ): Promise<Session> {
    const body = typeof data === 'string' ? { title: data } : data;
    return $fetch<Session>(`/sessions/${id}`, {
      baseURL,
      method: 'PATCH',
      body,
      headers: authHeaders(),
    });
  }

  async function deleteSession(id: string): Promise<void> {
    await $fetch(`/sessions/${id}`, {
      baseURL,
      method: 'DELETE',
      headers: authHeaders(),
    });
  }

  async function getPendingApprovals(sessionId: string): Promise<PendingApproval[]> {
    return $fetch<PendingApproval[]>('/chat/approvals', {
      baseURL,
      query: { sessionId },
      headers: authHeaders(),
    });
  }

  async function sendMessage(
    sessionId: string,
    message: string,
    cancelPendingApprovals = false,
    signal?: AbortSignal,
    attachmentIds?: string[],
  ): Promise<Response> {
    const body: {
      sessionId: string;
      message: string;
      cancelPendingApprovals: boolean;
      attachmentIds?: string[];
    } = { sessionId, message, cancelPendingApprovals };
    if (attachmentIds && attachmentIds.length > 0) {
      body.attachmentIds = attachmentIds;
    }
    const response = await fetch(`${baseURL}/chat`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Error ${response.status}: ${text || 'Error inesperado del servidor'}`);
    }
    return response;
  }

  async function getFile(id: string): Promise<Blob> {
    return $fetch<Blob>(`/files/${id}`, {
      baseURL,
      headers: authHeaders(),
      responseType: 'blob',
    });
  }

  async function uploadFile(
    sessionId: string,
    file: Blob,
    fileName?: string,
  ): Promise<UploadedFile> {
    const fd = new FormData();
    fd.append('sessionId', sessionId);
    const inferredName =
      'name' in file && typeof file.name === 'string' && file.name ? file.name : 'upload';
    const name = fileName ?? inferredName;
    fd.append('file', file, name);
    return $fetch<UploadedFile>('/files', {
      baseURL,
      method: 'POST',
      body: fd,
      headers: { Authorization: `Bearer ${auth.token}` },
    });
  }

  async function transcribeAudio(blob: Blob, fileName?: string): Promise<{ text: string }> {
    const fd = new FormData();
    fd.append('audio', blob, fileName ?? defaultAudioFileName(blob));
    return $fetch<{ text: string }>('/chat/transcribe', {
      baseURL,
      method: 'POST',
      body: fd,
      headers: { Authorization: `Bearer ${auth.token}` },
    });
  }

  async function attachSessionStream(sessionId: string, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(`${baseURL}/sessions/${sessionId}/stream`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${auth.token}` },
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Error ${response.status}: ${text || 'Error inesperado del servidor'}`);
    }
    return response;
  }

  async function openSessionsEvents(signal?: AbortSignal): Promise<Response> {
    const response = await fetch(`${baseURL}/sessions/events`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${auth.token}` },
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Error ${response.status}: ${text || 'Error inesperado del servidor'}`);
    }
    return response;
  }

  async function cancelChat(sessionId: string): Promise<{ cancelled: boolean }> {
    return $fetch<{ cancelled: boolean }>(`/chat/${sessionId}/cancel`, {
      baseURL,
      method: 'POST',
      headers: authHeaders(),
    });
  }

  async function setNotifyOnFinish(
    sessionId: string,
    enabled: boolean,
  ): Promise<{ active: boolean; notifyOnFinish: boolean }> {
    return $fetch<{ active: boolean; notifyOnFinish: boolean }>(
      `/chat/${sessionId}/notify-on-finish`,
      {
        baseURL,
        method: 'POST',
        body: { enabled },
        headers: authHeaders(),
      },
    );
  }

  async function submitApprovals(
    body: ApprovalSubmission,
    signal?: AbortSignal,
  ): Promise<Response> {
    const response = await fetch(`${baseURL}/chat/approvals`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Error ${response.status}: ${text || 'Error inesperado del servidor'}`);
    }
    return response;
  }

  async function getProvidersStatus(): Promise<ProvidersStatus> {
    return $fetch<ProvidersStatus>('/providers/status', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function getMcpServices(): Promise<McpService[]> {
    return $fetch<McpService[]>('/mcp/services', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function getMcpTools(): Promise<McpTool[]> {
    return $fetch<McpTool[]>('/mcp/tools', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function toggleMcpTool(name: string, enabled: boolean): Promise<McpTool> {
    return $fetch<McpTool>(`/mcp/tools/${encodeURIComponent(name)}`, {
      baseURL,
      method: 'PATCH',
      body: { enabled },
      headers: authHeaders(),
    });
  }

  async function getPrototypes(): Promise<PrototypeSummary[]> {
    return $fetch<PrototypeSummary[]>('/prototypes', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function createPrototypePreviewToken(slug: string): Promise<PreviewTokenResponse> {
    return $fetch<PreviewTokenResponse>(`/prototypes/${encodeURIComponent(slug)}/preview-token`, {
      baseURL,
      method: 'POST',
      headers: authHeaders(),
    });
  }

  async function promotePrototype(slug: string): Promise<PromotePrototypeResponse> {
    return $fetch<PromotePrototypeResponse>(`/prototypes/${encodeURIComponent(slug)}/promote`, {
      baseURL,
      method: 'POST',
      headers: authHeaders(),
    });
  }

  async function deletePrototype(slug: string): Promise<void> {
    await $fetch(`/prototypes/${encodeURIComponent(slug)}`, {
      baseURL,
      method: 'DELETE',
      headers: authHeaders(),
    });
  }

  async function setPrototypePin(
    slug: string,
    pin: string,
  ): Promise<{ slug: string; protected: boolean }> {
    return $fetch<{ slug: string; protected: boolean }>(
      `/prototypes/${encodeURIComponent(slug)}/pin`,
      {
        baseURL,
        method: 'PUT',
        body: { pin },
        headers: authHeaders(),
      },
    );
  }

  async function clearPrototypePin(slug: string): Promise<{ slug: string; protected: boolean }> {
    return $fetch<{ slug: string; protected: boolean }>(
      `/prototypes/${encodeURIComponent(slug)}/pin`,
      {
        baseURL,
        method: 'DELETE',
        headers: authHeaders(),
      },
    );
  }

  async function ensurePrototypeSession(slug: string): Promise<EnsurePrototypeSessionResponse> {
    return $fetch<EnsurePrototypeSessionResponse>(
      `/prototypes/${encodeURIComponent(slug)}/session`,
      {
        baseURL,
        method: 'POST',
        headers: authHeaders(),
      },
    );
  }

  async function getPrototypeFile(slug: string, filePath: string): Promise<PrototypeFileContent> {
    return $fetch<PrototypeFileContent>(`/prototypes/${encodeURIComponent(slug)}/file`, {
      baseURL,
      query: { path: filePath },
      headers: authHeaders(),
    });
  }

  async function downloadPrototypeZip(slug: string): Promise<Blob> {
    const response = await fetch(`${baseURL}/prototypes/${encodeURIComponent(slug)}/download`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Error ${response.status}: ${text || 'Error inesperado del servidor'}`);
    }
    return response.blob();
  }

  async function getForYou(): Promise<ForYouResponse> {
    return $fetch<ForYouResponse>('/for-you', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function getSessionQuestions(
    sessionId: string,
    status?: UserQuestion['status'],
  ): Promise<UserQuestion[]> {
    return $fetch<UserQuestion[]>(`/sessions/${sessionId}/questions`, {
      baseURL,
      headers: authHeaders(),
      ...(status ? { query: { status } } : {}),
    });
  }

  async function answerQuestion(
    questionId: string,
    body: { selectedOptionId?: string; answerText?: string; continueInBackground?: boolean },
  ): Promise<{ question: UserQuestion; formattedReply: string; continued: boolean }> {
    return $fetch<{ question: UserQuestion; formattedReply: string; continued: boolean }>(
      `/questions/${encodeURIComponent(questionId)}/answer`,
      {
        baseURL,
        method: 'POST',
        body,
        headers: authHeaders(),
      },
    );
  }

  async function dismissQuestion(questionId: string): Promise<{ question: UserQuestion }> {
    return $fetch<{ question: UserQuestion }>(
      `/questions/${encodeURIComponent(questionId)}/dismiss`,
      {
        baseURL,
        method: 'POST',
        headers: authHeaders(),
      },
    );
  }

  async function markSessionRead(
    sessionId: string,
  ): Promise<{ sessionId: string; lastReadAt: string }> {
    return $fetch<{ sessionId: string; lastReadAt: string }>(`/sessions/${sessionId}/mark-read`, {
      baseURL,
      method: 'POST',
      headers: authHeaders(),
    });
  }

  async function getSessionArtifacts(sessionId: string): Promise<SessionArtifactsResponse> {
    return $fetch<SessionArtifactsResponse>(`/sessions/${sessionId}/artifacts`, {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function getQueue(sessionId: string): Promise<{ items: QueuedMessage[]; count: number }> {
    return $fetch<{ items: QueuedMessage[]; count: number }>(`/chat/${sessionId}/queue`, {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function enqueueMessage(
    sessionId: string,
    message: string,
    attachmentIds?: string[],
  ): Promise<{ item: QueuedMessage; count: number }> {
    const body: { message: string; attachmentIds?: string[] } = { message };
    if (attachmentIds && attachmentIds.length > 0) {
      body.attachmentIds = attachmentIds;
    }
    return $fetch<{ item: QueuedMessage; count: number }>(`/chat/${sessionId}/queue`, {
      baseURL,
      method: 'POST',
      body,
      headers: authHeaders(),
    });
  }

  async function redirectRun(
    sessionId: string,
    message: string,
    attachmentIds?: string[],
  ): Promise<{ item: QueuedMessage }> {
    const body: { message: string; attachmentIds?: string[] } = { message };
    if (attachmentIds && attachmentIds.length > 0) {
      body.attachmentIds = attachmentIds;
    }
    return $fetch<{ item: QueuedMessage }>(`/chat/${sessionId}/redirect`, {
      baseURL,
      method: 'POST',
      body,
      headers: authHeaders(),
    });
  }

  async function clearQueue(sessionId: string): Promise<{ cleared: number }> {
    return $fetch<{ cleared: number }>(`/chat/${sessionId}/queue`, {
      baseURL,
      method: 'DELETE',
      headers: authHeaders(),
    });
  }

  async function removeQueuedMessage(
    sessionId: string,
    queueId: string,
  ): Promise<{ removed: boolean }> {
    return $fetch<{ removed: boolean }>(`/chat/${sessionId}/queue/${encodeURIComponent(queueId)}`, {
      baseURL,
      method: 'DELETE',
      headers: authHeaders(),
    });
  }

  async function searchGlobal(
    query: string,
    opts?: { limit?: number; sessionId?: string },
  ): Promise<GlobalSearchResult> {
    const params: { q: string; limit?: number; sessionId?: string } = { q: query };
    if (opts?.limit !== undefined) params.limit = opts.limit;
    if (opts?.sessionId !== undefined) params.sessionId = opts.sessionId;
    return $fetch<GlobalSearchResult>('/search', {
      baseURL,
      query: params,
      headers: authHeaders(),
    });
  }

  async function rewindSession(
    sessionId: string,
    body: { messageId: string; title?: string },
  ): Promise<RewindResponse> {
    return $fetch<RewindResponse>(`/sessions/${sessionId}/rewind`, {
      baseURL,
      method: 'POST',
      body,
      headers: authHeaders(),
    });
  }

  async function getSkills(): Promise<{ skills: SkillSummary[]; count: number }> {
    return $fetch<{ skills: SkillSummary[]; count: number }>('/skills', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function getSkill(slug: string): Promise<SkillDocument> {
    return $fetch<SkillDocument>(`/skills/${encodeURIComponent(slug)}`, {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function reloadSkills(): Promise<{ skills: SkillSummary[]; count: number }> {
    return $fetch<{ skills: SkillSummary[]; count: number }>('/skills/reload', {
      baseURL,
      method: 'POST',
      headers: authHeaders(),
    });
  }

  async function getSchedules(): Promise<ScheduledTask[]> {
    return $fetch<ScheduledTask[]>('/schedules', {
      baseURL,
      headers: authHeaders(),
    });
  }

  async function createSchedule(body: CreateScheduleInput): Promise<ScheduledTask> {
    return $fetch<ScheduledTask>('/schedules', {
      baseURL,
      method: 'POST',
      body,
      headers: authHeaders(),
    });
  }

  async function updateSchedule(id: string, body: UpdateScheduleInput): Promise<ScheduledTask> {
    return $fetch<ScheduledTask>(`/schedules/${encodeURIComponent(id)}`, {
      baseURL,
      method: 'PATCH',
      body,
      headers: authHeaders(),
    });
  }

  async function deleteSchedule(id: string): Promise<void> {
    await $fetch<void>(`/schedules/${encodeURIComponent(id)}`, {
      baseURL,
      method: 'DELETE',
      headers: authHeaders(),
    });
  }

  async function runScheduleNow(id: string): Promise<ScheduledTask> {
    return $fetch<ScheduledTask>(`/schedules/${encodeURIComponent(id)}/run-now`, {
      baseURL,
      method: 'POST',
      headers: authHeaders(),
    });
  }

  return {
    baseURL,
    getSessions,
    createSession,
    getSession,
    updateSession,
    deleteSession,
    getPendingApprovals,
    getFile,
    uploadFile,
    sendMessage,
    transcribeAudio,
    attachSessionStream,
    openSessionsEvents,
    cancelChat,
    setNotifyOnFinish,
    submitApprovals,
    getProvidersStatus,
    getMcpServices,
    getMcpTools,
    toggleMcpTool,
    getPrototypes,
    createPrototypePreviewToken,
    promotePrototype,
    deletePrototype,
    setPrototypePin,
    clearPrototypePin,
    ensurePrototypeSession,
    getPrototypeFile,
    downloadPrototypeZip,
    getForYou,
    getSessionQuestions,
    answerQuestion,
    dismissQuestion,
    markSessionRead,
    getSessionArtifacts,
    getQueue,
    enqueueMessage,
    redirectRun,
    clearQueue,
    removeQueuedMessage,
    searchGlobal,
    rewindSession,
    getSkills,
    getSkill,
    reloadSkills,
    getSchedules,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    runScheduleNow,
  };
}
