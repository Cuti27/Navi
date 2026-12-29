import type {
  ActiveRunSnapshot,
  ApprovalSubmission,
  McpService,
  McpTool,
  Message,
  PendingApproval,
  PromotePrototypeResponse,
  PrototypeSummary,
  PreviewTokenResponse,
  ProvidersStatus,
  Session,
  UploadedFile,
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

  async function updateSession(id: string, title: string): Promise<Session> {
    return $fetch<Session>(`/sessions/${id}`, {
      baseURL,
      method: 'PATCH',
      body: { title },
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
    downloadPrototypeZip,
  };
}
