<script setup lang="ts">
import { ArrowLeft, Bell, BellRing } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import NaviFaceV3 from '@/components/navi/NaviFaceV3.vue';
import MessageList from '@/components/chat/MessageList.vue';
import ChatInput from '@/components/chat/ChatInput.vue';
import ApprovalCard from '@/components/chat/ApprovalCard.vue';
import type { UploadedFile } from '~/lib/types';

const route = useRoute();
const router = useRouter();
const api = useNaviApi();
const agent = useAgentStore();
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
} = useSseChat();

const sessionId = computed(() => route.params.id as string);
const sessionTitle = ref('Cargando...');
const inputText = ref('');
const sttAcceptsRawAudio = ref(false);
const ntfyEnabled = ref(false);

async function loadProviderStatus() {
  try {
    const status = await api.getProvidersStatus?.();
    sttAcceptsRawAudio.value = Boolean(status?.stt?.acceptsRawAudio);
    ntfyEnabled.value = Boolean(status?.ntfy?.enabled);
  } catch (err) {
    console.error('Failed to load providers status', err);
  }
}

async function loadSession() {
  const draft = route.query.draft;
  if (typeof draft === 'string' && draft.trim() && !inputText.value) {
    inputText.value = draft;
  }

  void loadProviderStatus();

  try {
    const { session, messages: msgs, activeRun } = await api.getSession(sessionId.value);
    sessionTitle.value = session.title;
    loadHistory(msgs);
    await loadPendingApprovals(sessionId.value);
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
  loadSession();
});
</script>

<template>
  <div class="flex flex-col md:flex-row h-dvh bg-background max-w-full overflow-hidden">
    <!-- Left: large Navi on desktop -->
    <div
      data-testid="chat-navi-column"
      class="hidden md:flex md:w-1/2 md:max-w-[520px] md:flex-none md:h-full md:items-center md:justify-center md:bg-card/30 md:border-r md:border-border md:overflow-hidden"
    >
      <NaviFaceV3 :state="agent.state" :with-background="false" :size="400" />
    </div>

    <!-- Right: chat -->
    <div data-testid="chat-content-column" class="flex flex-col flex-1 min-w-0 h-full">
      <!-- Navbar -->
      <div
        class="shrink-0 h-14 border-b border-border flex items-center px-4 md:px-6 gap-3 bg-card min-w-0 pt-safe"
      >
        <Button variant="ghost" size="icon" class="shrink-0" @click="router.push('/')">
          <ArrowLeft class="h-5 w-5" />
        </Button>
        <h1 class="text-sm font-semibold truncate flex-1 min-w-0">{{ sessionTitle }}</h1>
      </div>

      <!-- Small Navi strip: mobile only -->
      <div
        data-testid="chat-mobile-navi"
        class="shrink-0 h-20 border-b border-border bg-card/40 flex items-center justify-center overflow-hidden min-w-0 md:hidden"
      >
        <NaviFaceV3 :state="agent.state" :with-background="false" :size="64" />
      </div>

      <!-- Messages -->
      <div class="flex-1 min-h-0 min-w-0">
        <MessageList :messages="messages" :is-streaming="isStreaming" />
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
        class="shrink-0 px-4 py-2 bg-destructive/10 text-destructive text-sm font-mono border-t border-destructive/20"
      >
        {{ error }}
      </div>

      <!-- Composer: pending approvals + input -->
      <div class="shrink-0 border-t border-border bg-card p-3 flex flex-col gap-2 pb-safe">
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
          @send="handleSend"
          @send-with-attachments="handleSendWithAttachments"
          @stop="stopGeneration(sessionId)"
          @transcribed="handleTranscribed"
        />
      </div>
    </div>
  </div>
</template>
