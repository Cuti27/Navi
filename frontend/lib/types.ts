export type Role = 'user' | 'assistant' | 'system' | 'tool';

export type SessionRunState = 'idle' | 'thinking' | 'tool-calling' | 'awaiting-approval' | 'error';

export interface Session {
  id: string;
  title: string;
  contextSummary: string | null;
  modelOverride?: string | null;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  lastReadAt?: string | null;
  lastAssistantMessageAt?: string | null;
  branchParentSessionId?: string | null;
  branchedFromMessageId?: string | null;
  createdAt: string;
  updatedAt: string;
  runState?: SessionRunState;
  statusMessage?: string | null;
  pendingApprovalsCount?: number;
  unread?: boolean;
  openQuestionsCount?: number;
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
  queuedCount?: number;
  queuedMessages?: QueuedMessage[];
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

export interface QueueUpdatedEvent {
  type: 'queue-updated';
  count: number;
  items: QueuedMessage[];
}

export interface RedirectingEvent {
  type: 'redirecting';
  messageId: string;
  message: string;
}

export interface QueuedMessageStartedEvent {
  type: 'queued-message-started';
  id: string;
  message: string;
  attachmentIds: string[];
}

export interface UsageEvent {
  type: 'usage';
  inputTokens: number;
  outputTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  modelId: string;
}

export interface UserQuestionEvent extends UserQuestion {
  type: 'user-question';
}

export type SseEvent =
  | TextDeltaEvent
  | ToolApprovalRequestEvent
  | ToolResultEvent
  | ToolOutputDeniedEvent
  | FileEvent
  | StatusEvent
  | ErrorEvent
  | DoneEvent
  | QueueUpdatedEvent
  | RedirectingEvent
  | QueuedMessageStartedEvent
  | UsageEvent
  | UserQuestionEvent;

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
  sessionId?: string;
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
  vocabularyCount?: number;
}

export interface NtfyStatus {
  enabled: boolean;
  url: string | null;
  topic: string | null;
}

export interface SelectableModel {
  id: string;
  provider: string;
  model: string;
  label: string;
  role?: 'assistant' | 'coder' | 'vision';
}

export interface ProvidersStatus {
  assistant: ProviderEndpointStatus;
  coder: RoleProviderStatus;
  vision?: RoleProviderStatus;
  fallback: ProviderEndpointStatus | null;
  supportedProviders: string[];
  selectableModels?: SelectableModel[];
  stt?: SttStatus;
  ntfy?: NtfyStatus;
}

export interface McpService {
  name: string;
  url?: string;
  status: 'connecting' | 'connected' | 'error' | 'disabled';
  tools: string[];
  error?: string;
  rules?: {
    allowTools: string[];
    denyTools: string[];
    autoApproveTools: string[];
  };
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

export interface QueuedMessage {
  id: string;
  message: string;
  attachmentIds: string[];
  enqueuedAt: string;
}

export interface UserQuestionOption {
  id: string;
  label: string;
  description?: string;
}

export interface UserQuestion {
  id: string;
  sessionId: string;
  toolCallId?: string | null;
  title: string;
  prompt: string;
  options: UserQuestionOption[];
  recommendedOptionId?: string | null;
  allowFreeText: boolean;
  requiresTap: boolean;
  status: 'open' | 'answered' | 'dismissed' | 'withdrawn';
  selectedOptionId?: string | null;
  answerText?: string | null;
  answeredAt?: string | null;
  createdAt: string;
}

export interface ForYouApproval {
  id: string;
  sessionId: string;
  toolCallId: string;
  toolName: string;
  input: unknown;
  description?: string | null;
  status: 'pending' | 'approved' | 'denied';
  reason?: string | null;
  signature?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  sessionTitle: string;
}

export interface ForYouQuestion extends UserQuestion {
  sessionTitle: string;
}

export interface ForYouResponse {
  approvals: ForYouApproval[];
  questions: ForYouQuestion[];
  unreadSessions: Session[];
  counts: {
    approvals: number;
    questions: number;
    unreadSessions: number;
    total: number;
  };
}

export interface SessionFileArtifact {
  id: string;
  sessionId: string;
  mediaType: string;
  fileName?: string | null;
  size: number;
  createdAt: string;
  url: string;
}

export interface PrototypeFileEntry {
  path: string;
  size: number;
}

export interface PrototypeFileContent {
  slug: string;
  path: string;
  content: string;
  size: number;
  mediaType: string;
}

export interface EnsurePrototypeSessionResponse {
  sessionId: string;
  created: boolean;
}

export interface SessionPrototypeArtifact {
  slug: string;
  title: string;
  description: string;
  entryFile: string;
  fileCount: number;
  protected: boolean;
  previewUrl: string;
  previewExpiresAt: string;
  createdAt: string;
  updatedAt: string;
  files?: PrototypeFileEntry[];
}

export interface SessionArtifactsResponse {
  sessionId: string;
  files: SessionFileArtifact[];
  prototypes: SessionPrototypeArtifact[];
}

export interface SessionSearchHit {
  sessionId: string;
  title: string;
  excerpt: string;
  score: number;
  updatedAt: string;
}

export interface MessageSearchHit {
  messageId: string;
  sessionId: string;
  sessionTitle: string;
  role: Role;
  excerpt: string;
  score: number;
  createdAt: string;
}

export interface GlobalSearchResult {
  query: string;
  sessions: SessionSearchHit[];
  messages: MessageSearchHit[];
}

export interface RewindResponse {
  session: Session;
  draftText: string;
  copiedCount: number;
  parentSessionId: string;
  branchedFromMessageId: string;
}

export interface SkillSummary {
  slug: string;
  name: string;
  description: string;
  command: string;
  tags: string[];
}

export interface SkillDocument extends SkillSummary {
  content: string;
}

export type ScheduleKind = 'once' | 'daily' | 'weekdays' | 'weekly' | 'monthly';

export interface ScheduleRule {
  hour: number;
  minute: number;
  dayOfWeek?: number;
  dayOfMonth?: number;
}

export interface ScheduledTask {
  id: string;
  title: string;
  prompt: string;
  scheduleKind: ScheduleKind;
  ruleJson: ScheduleRule | null;
  timezone: string;
  targetSessionId: string | null;
  notifyOnFinish: boolean;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'error' | 'skipped' | null;
  lastRunSessionId: string | null;
  lastRunError: string | null;
  runCount: number;
  createdBy: 'user' | 'agent';
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduleInput {
  title: string;
  prompt: string;
  scheduleKind: ScheduleKind;
  rule?: ScheduleRule | null;
  timezone?: string;
  onceAt?: string;
  targetSessionId?: string | null;
  notifyOnFinish?: boolean;
  enabled?: boolean;
}

export interface UpdateScheduleInput {
  title?: string;
  prompt?: string;
  scheduleKind?: ScheduleKind;
  rule?: ScheduleRule | null;
  timezone?: string;
  onceAt?: string | null;
  targetSessionId?: string | null;
  notifyOnFinish?: boolean;
  enabled?: boolean;
}
