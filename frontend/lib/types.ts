export type Role = 'user' | 'assistant' | 'system' | 'tool';

export type SessionRunState = 'idle' | 'thinking' | 'tool-calling' | 'awaiting-approval' | 'error';

export interface Session {
  id: string;
  title: string;
  contextSummary: string | null;
  createdAt: string;
  updatedAt: string;
  runState?: SessionRunState;
  statusMessage?: string | null;
  pendingApprovalsCount?: number;
}

export interface ActiveRunSnapshot {
  runId: string;
  sessionId: string;
  state: SessionRunState;
  statusMessage: string | null;
  startedAt: string;
  notifyOnFinish: boolean;
  accumulatedText: string;
  toolResults: Array<{ toolCallId: string; toolName: string; output: unknown }>;
  files: Array<{ id: string; mediaType: string; url: string }>;
  pendingApprovals: Array<{
    approvalId: string;
    toolCallId: string;
    toolName: string;
    input: unknown;
    description: string;
    signature?: string;
  }>;
}

export type UploadedFile = {
  id: string;
  mediaType: string;
  fileName: string | null;
  size: number;
  url: string;
};

export interface Message {
  id: string;
  sessionId: string;
  role: Role;
  content: string;
  imageUrl?: string | null;
  toolCalls?: unknown;
  parts?: unknown;
  createdAt: string;
}

export interface MessageImage {
  id: string;
  mediaType: string;
  url: string;
}

export interface PendingApproval {
  id: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  input: unknown;
  description?: string | null;
  status: 'pending' | 'approved' | 'denied';
  reason?: string | null;
  signature?: string | null;
  createdAt: string;
}

export interface ApprovalResponse {
  approvalId: string;
  approved: boolean;
  reason?: string;
}

export interface ApprovalSubmission {
  sessionId: string;
  responses: ApprovalResponse[];
}

export interface TextDeltaEvent {
  type: 'text-delta';
  text: string;
}

export interface ToolApprovalRequestEvent {
  type: 'tool-approval-request';
  approvalId: string;
  toolCallId: string;
  toolName: string;
  input: unknown;
  description: string;
  signature?: string;
}

export interface ToolResultEvent {
  type: 'tool-result';
  toolCallId: string;
  toolName: string;
  output: unknown;
}

export interface ToolOutputDeniedEvent {
  type: 'tool-output-denied';
  toolCallId: string;
}

export interface StatusEvent {
  type: 'status';
  phase: 'thinking' | 'tool';
  message: string;
  toolName?: string;
}

export interface ErrorEvent {
  type: 'error';
  message: string;
}

export interface DoneEvent {
  type: 'done';
  reason: 'complete' | 'awaiting-approval' | 'error' | 'cancelled';
  pendingCount: number;
}

export interface FileEvent {
  type: 'file';
  id: string;
  mediaType: string;
  url: string;
}

export type SseEvent =
  | TextDeltaEvent
  | ToolApprovalRequestEvent
  | ToolResultEvent
  | ToolOutputDeniedEvent
  | FileEvent
  | StatusEvent
  | ErrorEvent
  | DoneEvent;

export interface ApprovalPayload {
  approvalId: string;
  toolCallId: string;
  toolName: string;
  description?: string;
  input?: unknown;
  signature?: string;
  response?: ApprovalResponse;
}

export interface ToolSummaryCall {
  toolName: string;
  input?: unknown;
}

export interface UIMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool-summary';
  content: string;
  meta?: unknown;
  images?: MessageImage[];
  createdAt?: string;
}

export interface PrototypeSummary {
  slug: string;
  title: string;
  description: string;
  entryFile: string;
  fileCount: number;
  createdAt: string;
  updatedAt: string;
  protected?: boolean;
  previewUrl: string;
  previewExpiresAt: string;
}

export interface ProviderEndpointStatus {
  provider: string;
  model: string;
  baseUrl: string | null;
}

export interface RoleProviderStatus extends ProviderEndpointStatus {
  inherited: boolean;
}

export interface SttStatus {
  provider: 'groq' | 'openai-compatible' | 'local' | 'disabled';
  enabled: boolean;
  model: string | null;
  acceptsRawAudio: boolean;
}

export interface NtfyStatus {
  enabled: boolean;
  url: string | null;
  topic: string | null;
}

export interface ProvidersStatus {
  assistant: ProviderEndpointStatus;
  coder: RoleProviderStatus;
  vision?: RoleProviderStatus;
  fallback: ProviderEndpointStatus | null;
  supportedProviders: string[];
  stt?: SttStatus;
  ntfy?: NtfyStatus;
}

export interface McpService {
  name: string;
  url?: string;
  status: 'connecting' | 'connected' | 'error' | 'disabled';
  tools: string[];
  error?: string;
}

export interface McpTool {
  name: string;
  description?: string;
  serverName: string;
  enabled: boolean;
  readOnlyHint?: boolean;
}

export interface PreviewTokenResponse {
  previewUrl: string;
  expiresAt: string;
}

export interface PromotePrototypeResponse {
  slug: string;
  projectPath: string;
  promotedAt: string;
}
