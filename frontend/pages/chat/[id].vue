<script setup lang="ts">
import { ArrowLeft, Bell, BellRing, FolderOpen } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import NaviFaceV3 from '@/components/navi/NaviFaceV3.vue';
import MessageList from '@/components/chat/MessageList.vue';
import ChatInput from '@/components/chat/ChatInput.vue';
import ApprovalCard from '@/components/chat/ApprovalCard.vue';
import QuestionCard from '@/components/chat/QuestionCard.vue';
import ArtifactsDrawer from '@/components/chat/ArtifactsDrawer.vue';
import type {
  PrototypeFileContent,
  QueuedMessage,
  SelectableModel,
  Session,
  SessionArtifactsResponse,
  SkillSummary,
  UploadedFile,
  UserQuestion,
} from '~/lib/types';

interface TokenUsageSnapshot {
  inputTokens: number;
  outputTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  modelId: string;
}

type QuestionAnswerPayload = { selectedOptionId?: string; answerText?: string };

const route = useRoute();
const router = useRouter();
const api = useNaviApi();
const agent = useAgentStore();
const sseChat = useSseChat();
const {
  messages,
  isStreaming,
  error,
  statusMessage,
  pendingApprovals,
  notifyOnFinish,
  sendMessage,
  submitApproval,
  loadHistory,
  loadPendingApprovals,
  resetMessages,
  detach,
  stopGeneration,
  toggleNotifyOnFinish,
  attachToActiveRun,
} = sseChat;

const queuedMessages = sseChat.queuedMessages ?? ref<QueuedMessage[]>([]);
const openQuestions = sseChat.openQuestions ?? ref<UserQuestion[]>([]);
const tokenUsage = sseChat.tokenUsage ?? ref<TokenUsageSnapshot | null>(null);
const loadOpenQuestions =
  typeof sseChat.loadOpenQuestions === 'function'
    ? sseChat.loadOpenQuestions
    : async (_sessionId: string) => undefined;
const answerOpenQuestion =
  typeof sseChat.answerOpenQuestion === 'function'
    ? sseChat.answerOpenQuestion
    : async (_questionId: string, _body: QuestionAnswerPayload) => undefined;
const dismissOpenQuestion =
  typeof sseChat.dismissOpenQuestion === 'function'
    ? sseChat.dismissOpenQuestion
    : async (_questionId: string) => undefined;
const enqueueMessage =
  typeof sseChat.enqueueMessage === 'function'
    ? sseChat.enqueueMessage
    : async (_sessionId: string, _message: string, _attachments?: UploadedFile[]) => undefined;
const redirectRun =
  typeof sseChat.redirectRun === 'function'
    ? sseChat.redirectRun
    : async (_sessionId: string, _message: string, _attachments?: UploadedFile[]) => undefined;
const removeQueuedMessage =
  typeof sseChat.removeQueuedMessage === 'function'
    ? sseChat.removeQueuedMessage
    : async (_sessionId: string, _queueId: string) => undefined;
const clearQueue =
  typeof sseChat.clearQueue === 'function'
    ? sseChat.clearQueue
    : async (_sessionId: string) => undefined;

const sessionId = computed(() => route.params.id as string);
const session = ref<Session | null>(null);
const sessionTitle = ref('Cargando...');
const inputText = ref('');
const sttAcceptsRawAudio = ref(false);
const ntfyEnabled = ref(false);
const selectableModels = ref<SelectableModel[]>([]);
const skills = ref<SkillSummary[]>([]);
const updatingModel = ref(false);
const artifactsOpen = ref(false);
const artifactsLoading = ref(false);
const artifactsError = ref<string | undefined>(undefined);
const artifacts = ref<SessionArtifactsResponse | null>(null);

const branchParentSessionId = computed(() => session.value?.branchParentSessionId ?? null);
const selectedModelOverride = computed(() => session.value?.modelOverride ?? '');
const agentWorking = computed(
  () =>
    agent.state === 'thinking' || agent.state === 'tool-calling' || agent.state === 'compacting',
);
const totalTokens = computed(() => {
  const usage = tokenUsage.value;
  if (usage) {
    return Math.max(0, usage.totalInputTokens) + Math.max(0, usage.totalOutputTokens);
  }
  const input = session.value?.totalInputTokens ?? 0;
  const output = session.value?.totalOutputTokens ?? 0;
  return input + output;
});

function markSessionReadBestEffort() {
  try {
    const result = api.markSessionRead?.(sessionId.value);
    if (result && typeof result.catch === 'function') {
      void result.catch(() => {});
    }
  } catch {
    // Marking read is best-effort and must never break the chat view.
  }
}

async function loadProviderStatus() {
  try {
    const status = await api.getProvidersStatus?.();
    sttAcceptsRawAudio.value = Boolean(status?.stt?.acceptsRawAudio);
    ntfyEnabled.value = Boolean(status?.ntfy?.enabled);
    selectableModels.value = Array.isArray(status?.selectableModels) ? status.selectableModels : [];
  } catch (err) {
    console.error('Failed to load providers status', err);
  }
}

async function loadSkills() {
  try {
    const result = await api.getSkills?.();
    skills.value = Array.isArray(result?.skills) ? result.skills : [];
  } catch (err) {
    console.error('Failed to load skills', err);
  }
}

async function loadArtifacts() {
  artifactsLoading.value = true;
  artifactsError.value = undefined;
  try {
    const result = await api.getSessionArtifacts?.(sessionId.value);
    artifacts.value = result ?? null;
  } catch (err) {
    console.error('Failed to load session artifacts', err);
    artifactsError.value = 'No se pudieron cargar los artifacts de la sesión.';
  } finally {
    artifactsLoading.value = false;
  }
}

function openArtifacts() {
  artifactsOpen.value = true;
  void loadArtifacts();
}

function closeArtifacts() {
  artifactsOpen.value = false;
}

function refreshArtifacts() {
  void loadArtifacts();
}

async function loadPrototypeFile(
  slug: string,
  filePath: string,
): Promise<PrototypeFileContent | undefined> {
  return api.getPrototypeFile?.(slug, filePath);
}

async function handleDownloadZip(slug: string) {
  let objectUrl: string | null = null;
  try {
    const blob = await api.downloadPrototypeZip?.(slug);
    if (!blob) return;
    objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = `${slug}.zip`;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch (err) {
    console.error('Failed to download prototype zip', err);
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

async function loadSession() {
  const draft = route.query.draft;
  if (typeof draft === 'string' && draft.trim() && !inputText.value) {
    inputText.value = draft;
  }

  void loadProviderStatus();
  void loadSkills();
  void loadOpenQuestions(sessionId.value);

  try {
    const {
      session: loadedSession,
      messages: msgs,
      activeRun,
    } = await api.getSession(sessionId.value);
    session.value = loadedSession ?? null;
    sessionTitle.value = loadedSession?.title ?? 'Sin título';
    loadHistory(msgs);
    markSessionReadBestEffort();
    await loadPendingApprovals(sessionId.value);
    if (!activeRun && pendingApprovals.value.length === 0) {
      agent.setState('idle');
    }
    if (activeRun) {
      void attachToActiveRun(sessionId.value, activeRun);
    }
  } catch (err) {
    console.error(err);
    error.value = 'No se pudo cargar la conversación';
    agent.setState('error');
  }
}

async function handleSend() {
  const text = inputText.value.trim();
  if (!text) return;
  inputText.value = '';
  await sendMessage(sessionId.value, text);
}

async function handleSendWithAttachments(payload: { text: string; attachments: UploadedFile[] }) {
  const text = payload.text.trim();
  if (!text && payload.attachments.length === 0) return;
  inputText.value = '';
  await sendMessage(sessionId.value, text, payload.attachments);
}

async function handleEnqueue(payload: { text: string; attachments: UploadedFile[] }) {
  const text = payload.text.trim();
  if (!text && payload.attachments.length === 0) return;
  try {
    await enqueueMessage(sessionId.value, text, payload.attachments);
    inputText.value = '';
  } catch (err) {
    console.error('Failed to enqueue message', err);
  }
}

async function handleRedirect(payload: { text: string; attachments: UploadedFile[] }) {
  const text = payload.text.trim();
  if (!text && payload.attachments.length === 0) return;
  try {
    await redirectRun(sessionId.value, text, payload.attachments);
    inputText.value = '';
  } catch (err) {
    console.error('Failed to redirect run', err);
  }
}

async function handleRemoveQueued(queueId: string) {
  try {
    await removeQueuedMessage(sessionId.value, queueId);
  } catch (err) {
    console.error('Failed to remove queued message', err);
  }
}

async function handleClearQueue() {
  try {
    await clearQueue(sessionId.value);
  } catch (err) {
    console.error('Failed to clear queue', err);
  }
}

async function handleAnswerQuestion(questionId: string, payload: QuestionAnswerPayload) {
  try {
    await answerOpenQuestion(questionId, payload);
  } catch (err) {
    console.error('Failed to answer question', err);
  }
}

async function handleDismissQuestion(questionId: string) {
  try {
    await dismissOpenQuestion(questionId);
  } catch (err) {
    console.error('Failed to dismiss question', err);
  }
}

async function handleRewind(messageId: string) {
  try {
    const result = await api.rewindSession?.(sessionId.value, { messageId });
    if (!result?.session?.id) return;
    await router.push({
      path: `/chat/${result.session.id}`,
      query: result.draftText ? { draft: result.draftText } : {},
    });
  } catch (err) {
    console.error('Failed to rewind session', err);
  }
}

async function handleModelChange(event: Event) {
  const select = event.target as HTMLSelectElement;
  const modelOverride = select.value || null;
  const previous = session.value?.modelOverride ?? null;
  updatingModel.value = true;
  try {
    const updated = await api.updateSession?.(sessionId.value, { modelOverride });
    if (updated) {
      session.value = { ...(session.value ?? updated), ...updated };
    } else if (session.value) {
      session.value = { ...session.value, modelOverride };
    } else {
      session.value = {
        id: sessionId.value,
        title: sessionTitle.value,
        contextSummary: null,
        modelOverride,
        createdAt: '',
        updatedAt: '',
      };
    }
  } catch (err) {
    console.error('Failed to update session model', err);
    select.value = previous ?? '';
  } finally {
    updatingModel.value = false;
  }
}

async function handleTranscribed(text: string) {
  const trimmed = text.trim();
  if (trimmed) {
    await sendMessage(sessionId.value, trimmed);
  }
}

async function handleApprove(approvalId: string) {
  await submitApproval(sessionId.value, approvalId, true);
}

async function handleDeny(approvalId: string) {
  await submitApproval(sessionId.value, approvalId, false, 'Usuario canceló la acción');
}

async function handleToggleNotify() {
  try {
    await toggleNotifyOnFinish(sessionId.value);
  } catch (err) {
    console.error('Failed to toggle notify on finish', err);
  }
}

onMounted(() => {
  loadSession();
});

onBeforeUnmount(() => {
  detach();
});

watch(sessionId, () => {
  detach();
  resetMessages();
  artifacts.value = null;
  artifactsOpen.value = false;
  session.value = null;
  loadSession();
});

watch(isStreaming, (streaming, previous) => {
  if (previous && !streaming) {
    markSessionReadBestEffort();
  }
});
</script>

<template>
  <div class="flex flex-col md:flex-row h-dvh bg-background max-w-full overflow-hidden">
    <!-- Left: large Navi on desktop -->
    <div
      data-testid="chat-navi-column"
      class="hidden md:flex md:flex-col md:justify-between md:w-1/2 md:max-w-[520px] md:flex-none md:h-full md:items-center md:bg-card/30 md:border-r md:border-border md:overflow-hidden blueprint-grid"
    >
      <div
        class="w-full flex items-center justify-between px-6 py-4 border-b border-border/70 bg-card/50"
      >
        <span class="label-caps text-muted-foreground">NAVI // SESSION</span>
        <span
          class="label-caps inline-flex items-center gap-1.5 rounded-[4px] border border-border/70 bg-background/70 px-2 py-1 tabular-nums text-muted-foreground"
        >
          <span
            v-if="agentWorking"
            class="h-1.5 w-1.5 rounded-full bg-primary animate-pulse"
            aria-hidden="true"
          />
          {{ agent.state }}
        </span>
      </div>
      <NaviFaceV3 :state="agent.state" :with-background="false" :size="300" />
      <div
        data-testid="chat-navi-deck"
        class="w-full flex flex-col gap-3 p-5 border-t border-border/70 bg-card/70"
      >
        <div class="flex min-w-0 items-center justify-between gap-2">
          <span class="mono-ui min-w-0 truncate text-xs text-muted-foreground">
            {{ selectedModelOverride || 'Por defecto' }}
          </span>
          <span class="mono-ui shrink-0 text-xs tabular-nums text-muted-foreground">
            {{ totalTokens }} tokens
          </span>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <NuxtLink
            to="/"
            class="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-border bg-background/90 px-2 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-accent"
          >
            Inicio
          </NuxtLink>
          <button
            type="button"
            data-testid="desktop-artifacts-button"
            class="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-border bg-background/90 px-2 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-accent"
            @click="openArtifacts"
          >
            Artifacts
          </button>
          <NuxtLink
            to="/for-you"
            class="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-border bg-background/90 px-2 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-accent"
          >
            Para ti
          </NuxtLink>
          <NuxtLink
            to="/prototypes"
            class="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-border bg-background/90 px-2 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-accent"
          >
            Prototipos
          </NuxtLink>
          <NuxtLink
            to="/schedules"
            class="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-border bg-background/90 px-2 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-accent"
          >
            Programadas
          </NuxtLink>
          <NuxtLink
            to="/status"
            class="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-border bg-background/90 px-2 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-accent"
          >
            Estado
          </NuxtLink>
        </div>
      </div>
    </div>

    <!-- Right: chat -->
    <div data-testid="chat-content-column" class="flex flex-col flex-1 min-w-0 h-full">
      <!-- Navbar -->
      <header
        data-testid="chat-navbar"
        class="shrink-0 border-b border-border bg-card px-3 md:px-6 py-2 flex flex-col gap-2 min-w-0 pt-safe"
      >
        <div class="flex items-center gap-2 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            class="h-9 w-9 shrink-0 rounded-[4px]"
            aria-label="Volver"
            @click="router.push('/')"
          >
            <ArrowLeft class="h-5 w-5" />
          </Button>
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="label-caps text-muted-foreground">CHAT // CONVERSATION</span>
            <h1 class="truncate text-sm font-semibold">{{ sessionTitle }}</h1>
          </div>
          <NuxtLink
            v-if="branchParentSessionId"
            :to="`/chat/${branchParentSessionId}`"
            data-testid="branch-badge"
            class="label-caps shrink-0 rounded-[4px] border border-secondary/40 bg-secondary/10 px-2 py-1 text-secondary transition-colors duration-150 hover:bg-secondary/20"
          >
            Rama
          </NuxtLink>
          <Button
            data-testid="artifacts-button"
            variant="outline"
            size="xs"
            class="shrink-0 rounded-[4px] font-mono"
            @click="openArtifacts"
          >
            <FolderOpen class="h-3.5 w-3.5" />
            Artifacts
          </Button>
        </div>
        <div class="flex items-center gap-2 min-w-0">
          <select
            data-testid="model-selector"
            class="h-8 min-w-0 flex-1 sm:flex-none sm:max-w-[240px] rounded-[4px] border border-border bg-background px-2 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            :value="selectedModelOverride"
            :disabled="updatingModel"
            aria-label="Modelo de la sesión"
            @change="handleModelChange"
          >
            <option value="">Por defecto</option>
            <option v-for="model in selectableModels" :key="model.id" :value="model.id">
              {{ model.label }}
            </option>
          </select>
          <span
            data-testid="token-pill"
            class="inline-flex h-8 shrink-0 items-center rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-muted-foreground tabular-nums"
            :title="`Tokens totales de la sesión: ${totalTokens}`"
          >
            {{ totalTokens }} tokens
          </span>
        </div>
      </header>

      <!-- Small Navi strip: mobile only -->
      <div
        data-testid="chat-mobile-navi"
        class="shrink-0 h-20 border-b border-border bg-card/40 flex items-center justify-center overflow-hidden min-w-0 md:hidden"
      >
        <NaviFaceV3 :state="agent.state" :with-background="false" :size="64" />
      </div>

      <!-- Messages -->
      <div class="blueprint-grid flex-1 min-h-0 min-w-0">
        <MessageList
          :messages="messages"
          :is-streaming="isStreaming"
          :can-rewind="!isStreaming"
          @rewind="handleRewind"
        />
      </div>

      <!-- Status bar -->
      <div
        v-if="isStreaming && (statusMessage || ntfyEnabled)"
        data-testid="chat-status-bar"
        role="status"
        aria-live="polite"
        class="shrink-0 px-4 py-1.5 border-t border-border bg-card/60 flex items-center gap-2 min-w-0"
      >
        <span class="h-2 w-2 rounded-full bg-primary animate-pulse shrink-0" aria-hidden="true" />
        <span v-if="statusMessage" class="font-mono text-xs text-muted-foreground truncate">
          {{ statusMessage }}
        </span>
        <Button
          v-if="ntfyEnabled"
          data-testid="notify-on-finish-toggle"
          type="button"
          size="sm"
          variant="ghost"
          class="ml-auto h-6 shrink-0 px-2 text-xs font-mono"
          :aria-pressed="notifyOnFinish"
          @click="handleToggleNotify"
        >
          <BellRing v-if="notifyOnFinish" class="h-3 w-3" />
          <Bell v-else class="h-3 w-3" />
          <span>{{ notifyOnFinish ? 'Aviso activo' : 'Avísame' }}</span>
        </Button>
      </div>

      <!-- Error bar -->
      <div
        v-if="error"
        class="shrink-0 px-4 py-2 bg-destructive/10 text-destructive text-sm font-mono border-t border-destructive/20 break-words"
      >
        {{ error }}
      </div>

      <!-- Composer: queue, questions, approvals and input -->
      <div class="shrink-0 border-t border-border bg-card p-3 flex flex-col gap-2 pb-safe min-w-0">
        <div
          v-if="queuedMessages.length > 0"
          data-testid="queue-bar"
          class="tech-panel flex min-w-0 flex-col gap-2 p-2"
        >
          <div class="flex min-w-0 items-center justify-between gap-2">
            <p class="label-caps text-muted-foreground tabular-nums">
              COLA // {{ queuedMessages.length }}
            </p>
            <button
              type="button"
              data-testid="clear-queue-button"
              class="inline-flex min-h-[32px] shrink-0 items-center rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
              @click="handleClearQueue"
            >
              Vaciar cola
            </button>
          </div>
          <ul class="flex min-w-0 flex-col gap-1">
            <li
              v-for="item in queuedMessages"
              :key="item.id"
              class="flex min-w-0 items-center gap-2 rounded-[4px] border border-border bg-background px-2 py-1"
            >
              <span class="mono-ui min-w-0 flex-1 truncate text-xs text-foreground">
                {{ item.message }}
              </span>
              <button
                type="button"
                data-testid="remove-queued-button"
                class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-border bg-background text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
                :aria-label="`Eliminar de la cola: ${item.message}`"
                @click="handleRemoveQueued(item.id)"
              >
                ×
              </button>
            </li>
          </ul>
        </div>

        <QuestionCard
          v-for="question in openQuestions"
          :key="question.id"
          :question="question"
          @answer="handleAnswerQuestion(question.id, $event)"
          @dismiss="handleDismissQuestion(question.id)"
        />

        <ApprovalCard
          v-for="approval in pendingApprovals"
          :key="approval.approvalId"
          :payload="approval"
          @approve="handleApprove(approval.approvalId)"
          @deny="handleDeny(approval.approvalId)"
        />

        <ChatInput
          v-model="inputText"
          :disabled="isStreaming"
          :is-streaming="isStreaming"
          :accepts-raw-audio="sttAcceptsRawAudio"
          :session-id="sessionId"
          :skills="skills"
          :allow-mid-run-input="true"
          @send="handleSend"
          @send-with-attachments="handleSendWithAttachments"
          @queue="handleEnqueue"
          @redirect="handleRedirect"
          @stop="stopGeneration(sessionId)"
          @transcribed="handleTranscribed"
        />
      </div>
    </div>

    <ArtifactsDrawer
      :open="artifactsOpen"
      :loading="artifactsLoading"
      :error="artifactsError"
      :artifacts="artifacts"
      :messages="messages"
      :load-prototype-file="loadPrototypeFile"
      @close="closeArtifacts"
      @refresh="refreshArtifacts"
      @download-zip="handleDownloadZip"
    />
  </div>
</template>
