<script setup lang="ts">
import { Activity, AlertCircle, Boxes, CalendarClock, Inbox, Plus, Search } from 'lucide-vue-next';
import { Button, buttonVariants } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import NaviFaceV3 from '@/components/navi/NaviFaceV3.vue';
import GlobalSearchModal from '@/components/search/GlobalSearchModal.vue';
import SessionList from '@/components/session/SessionList.vue';
import type { Session, SessionRunState } from '~/lib/types';

interface SessionStatusUpdate {
  sessionId: string;
  runState?: SessionRunState;
  statusMessage?: string | null;
  pendingApprovalsCount?: number;
  unread?: boolean;
  openQuestionsCount?: number;
}

const api = useNaviApi();
const router = useRouter();
const agent = useAgentStore();

const sessions = ref<Session[]>([]);
const isLoading = ref(false);
const searchOpen = ref(false);
const forYouTotal = ref(0);
const deletingSessionId = ref<string | null>(null);
const deleteError = ref('');
const agentWorking = computed(
  () =>
    agent.state === 'thinking' || agent.state === 'tool-calling' || agent.state === 'compacting',
);
let abortController: AbortController | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let isMounted = false;
let unmounted = false;

async function loadForYouCount() {
  try {
    const response = await api.getForYou?.();
    if (!response) return;
    const counts = response.counts;
    forYouTotal.value =
      counts?.total ??
      (counts?.approvals ?? 0) + (counts?.questions ?? 0) + (counts?.unreadSessions ?? 0);
  } catch {
    // Best effort counter: ignore failures (e.g. older backend or mocks).
  }
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    searchOpen.value = true;
  }
}

function syncAgentStateFromSessions() {
  const hasToolCalling = sessions.value.some((session) => session.runState === 'tool-calling');
  const hasThinking = sessions.value.some((session) => session.runState === 'thinking');
  const hasAwaitingApproval = sessions.value.some(
    (session) =>
      session.runState === 'awaiting-approval' || (session.pendingApprovalsCount ?? 0) > 0,
  );
  const hasError = sessions.value.some((session) => session.runState === 'error');

  let nextState: SessionRunState = 'idle';
  if (hasToolCalling) nextState = 'tool-calling';
  else if (hasThinking) nextState = 'thinking';
  else if (hasAwaitingApproval) nextState = 'awaiting-approval';
  else if (hasError) nextState = 'error';
  agent.setState(nextState);
}

async function loadSessions() {
  isLoading.value = true;
  try {
    sessions.value = await api.getSessions();
  } finally {
    isLoading.value = false;
  }
  syncAgentStateFromSessions();
}

async function createNewSession() {
  const session = await api.createSession();
  await router.push(`/chat/${session.id}`);
}

async function deleteSession(id: string) {
  if (deletingSessionId.value) return;
  deletingSessionId.value = id;
  deleteError.value = '';
  try {
    await api.deleteSession(id);
    await loadSessions();
    await loadForYouCount();
  } catch (err) {
    console.error('Failed to delete session', err);
    deleteError.value = 'No se pudo eliminar la conversación. Inténtalo de nuevo.';
  } finally {
    deletingSessionId.value = null;
  }
}

function goToSession(id: string) {
  router.push(`/chat/${id}`);
}

function applySessionStatus(current: Session, update: SessionStatusUpdate): Session {
  return {
    ...current,
    runState: update.runState ?? current.runState,
    statusMessage:
      update.statusMessage !== undefined ? update.statusMessage : current.statusMessage,
    pendingApprovalsCount:
      update.pendingApprovalsCount !== undefined
        ? update.pendingApprovalsCount
        : current.pendingApprovalsCount,
    unread: update.unread !== undefined ? update.unread : current.unread,
    openQuestionsCount:
      update.openQuestionsCount !== undefined
        ? update.openQuestionsCount
        : current.openQuestionsCount,
  };
}

function updateSessionStatus(update: SessionStatusUpdate) {
  const index = sessions.value.findIndex((session) => session.id === update.sessionId);
  if (index < 0) return;
  const current = sessions.value[index]!;
  sessions.value[index] = applySessionStatus(current, update);
}

function parseSseBlock(block: string): { event: string; data: string } | null {
  if (!block.trim()) return null;
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    // Ignore SSE comments such as ": keepalive".
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      let value = line.slice(5);
      if (value.startsWith(' ')) value = value.slice(1);
      dataLines.push(value);
    }
  }
  const data = dataLines.join('\n');
  if (!data && event === 'message') return null;
  return { event, data };
}

function handleSessionEvent(event: string, data: string) {
  if (event === 'snapshot') {
    try {
      const parsed = JSON.parse(data) as unknown;
      if (!Array.isArray(parsed)) return;
      const updates = new Map<string, SessionStatusUpdate>();
      for (const item of parsed) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as SessionStatusUpdate).sessionId === 'string'
        ) {
          const update = item as SessionStatusUpdate;
          updates.set(update.sessionId, update);
        }
      }
      sessions.value = sessions.value.map((session) => {
        const update = updates.get(session.id);
        if (update) return applySessionStatus(session, update);
        return {
          ...session,
          runState: 'idle',
          statusMessage: null,
          pendingApprovalsCount: 0,
          openQuestionsCount: 0,
        };
      });
      syncAgentStateFromSessions();
    } catch {
      // Ignore malformed payloads.
    }
    return;
  }

  if (event === 'session-status') {
    try {
      const parsed = JSON.parse(data) as unknown;
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof (parsed as SessionStatusUpdate).sessionId === 'string'
      ) {
        const update = parsed as SessionStatusUpdate;
        updateSessionStatus(update);
        syncAgentStateFromSessions();
        if (
          update.runState === 'idle' ||
          update.runState === 'awaiting-approval' ||
          update.runState === 'error'
        ) {
          void loadForYouCount();
        }
      }
    } catch {
      // Ignore malformed payloads.
    }
  }
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (!isMounted || unmounted) return;
  if (reconnectTimer !== null) return;
  const delay = Math.min(2000 * 2 ** reconnectAttempt, 15000);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!isMounted || unmounted) return;
    void loadSessions().catch(() => {});
    void loadForYouCount();
    void subscribeSessionEvents();
  }, delay);
}

async function subscribeSessionEvents() {
  if (!isMounted || unmounted) return;
  clearReconnectTimer();
  const controller = new AbortController();
  abortController = controller;
  let streamOpened = false;
  try {
    const response = await api.openSessionsEvents?.(controller.signal);
    if (!response || !response.ok) {
      scheduleReconnect();
      return;
    }
    const contentType = response.headers?.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream') || !response.body) {
      scheduleReconnect();
      return;
    }
    streamOpened = true;
    reconnectAttempt = 0;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const parsed = parseSseBlock(block);
        if (parsed) handleSessionEvent(parsed.event, parsed.data);
      }
    }

    if (buffer.trim()) {
      const parsed = parseSseBlock(buffer);
      if (parsed) handleSessionEvent(parsed.event, parsed.data);
    }
  } catch {
    // SSE is best-effort: ignore failures (e.g. E2E mocks without this endpoint).
    if (isMounted && !unmounted && !controller.signal.aborted) {
      scheduleReconnect();
    }
  } finally {
    if (abortController === controller) abortController = null;
    if (streamOpened && isMounted && !unmounted && !controller.signal.aborted) {
      scheduleReconnect();
    }
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    void loadSessions().catch(() => {});
    void loadForYouCount();
  }
}

function handleOnline() {
  void loadSessions().catch(() => {});
  void loadForYouCount();
}

onMounted(() => {
  isMounted = true;
  unmounted = false;
  void loadSessions()
    .catch((err) => {
      console.error('Failed to load sessions', err);
    })
    .finally(() => {
      if (isMounted && !unmounted) void subscribeSessionEvents();
    });
  void loadForYouCount();
  window.addEventListener('keydown', handleGlobalKeydown);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('online', handleOnline);
});

onBeforeUnmount(() => {
  isMounted = false;
  unmounted = true;
  clearReconnectTimer();
  abortController?.abort();
  abortController = null;
  window.removeEventListener('keydown', handleGlobalKeydown);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('online', handleOnline);
});
</script>

<template>
  <div class="flex flex-col md:flex-row h-dvh overflow-hidden blueprint-grid">
    <!-- Navi column -->
    <div
      data-testid="home-navi-column"
      class="relative flex-[0.5] min-h-0 bg-background flex items-center justify-center overflow-hidden md:flex-col md:justify-between md:w-1/2 md:max-w-[520px] md:flex-none md:h-full md:bg-card/40 md:border-r md:border-border"
    >
      <div
        class="hidden md:flex w-full items-center justify-between px-6 py-4 border-b border-border/70"
      >
        <span class="label-caps text-muted-foreground">NAVI // COMMAND</span>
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
      <NaviFaceV3 :state="agent.state" :with-background="false" :size="280" />
      <div
        data-testid="home-navi-deck"
        class="hidden md:flex flex-col gap-2 w-full p-5 border-t border-border/70 bg-card/60"
      >
        <Button
          data-testid="desktop-new-session"
          class="w-full rounded-[4px] transition-colors duration-150"
          :disabled="isLoading"
          @click="createNewSession"
        >
          <Plus class="mr-1 h-4 w-4" />
          Nueva conversación
        </Button>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="desktop-search-button"
            class="inline-flex items-center justify-between gap-2 rounded-[4px] border border-border bg-background/90 px-3 py-2 text-sm text-foreground transition-colors duration-150 hover:bg-accent"
            @click="searchOpen = true"
          >
            <span class="inline-flex items-center gap-2">
              <Search class="h-4 w-4" />
              Buscar
            </span>
            <span class="font-mono text-[11px] text-muted-foreground">⌘K</span>
          </button>
          <NuxtLink
            to="/for-you"
            data-testid="desktop-for-you-link"
            class="inline-flex items-center justify-between gap-2 rounded-[4px] border border-border bg-background/90 px-3 py-2 text-sm text-foreground transition-colors duration-150 hover:bg-accent"
          >
            <span class="inline-flex items-center gap-2">
              <Inbox class="h-4 w-4" />
              Para ti
            </span>
            <span
              v-if="forYouTotal > 0"
              class="font-mono text-xs font-bold tabular-nums text-primary"
              >{{ forYouTotal }}</span
            >
          </NuxtLink>
          <NuxtLink
            to="/schedules"
            data-testid="desktop-schedules-link"
            class="inline-flex items-center gap-2 rounded-[4px] border border-border bg-background/90 px-3 py-2 text-sm text-foreground transition-colors duration-150 hover:bg-accent"
          >
            <CalendarClock class="h-4 w-4" />
            Programadas
          </NuxtLink>
          <NuxtLink
            to="/prototypes"
            data-testid="desktop-prototypes-link"
            class="inline-flex items-center gap-2 rounded-[4px] border border-border bg-background/90 px-3 py-2 text-sm text-foreground transition-colors duration-150 hover:bg-accent"
          >
            <Boxes class="h-4 w-4" />
            Prototipos
          </NuxtLink>
        </div>
        <NuxtLink
          to="/status"
          data-testid="desktop-status-link"
          aria-label="Estado"
          class="flex w-full items-center justify-between gap-2 rounded-[4px] border border-border bg-background/90 px-3 py-2 text-sm text-foreground transition-colors duration-150 hover:bg-accent"
        >
          <span class="inline-flex items-center gap-2">
            <Activity class="h-4 w-4" />
            Estado
          </span>
          <span class="label-caps text-muted-foreground">TELEMETRY</span>
        </NuxtLink>
      </div>
    </div>

    <!-- Sessions column -->
    <div
      data-testid="home-sessions-column"
      class="relative z-10 flex-1 min-h-0 bg-background rounded-t-2xl -mt-6 border-t border-border flex flex-col shadow-[0_-4px_20px_rgba(0,0,0,0.08)] md:h-full md:rounded-none md:mt-0 md:border-t-0 md:shadow-none md:bg-background/85"
    >
      <div
        class="p-4 md:px-6 border-b border-border flex flex-wrap items-center justify-between gap-2 shrink-0 bg-background rounded-t-2xl md:rounded-none pt-safe"
      >
        <div class="flex min-w-0 flex-col gap-0.5">
          <span class="label-caps text-muted-foreground">WORKSPACE // SESSIONS</span>
          <div class="flex min-w-0 items-center gap-2">
            <h1 class="headline-md shrink-0">Conversaciones</h1>
            <span
              class="hidden md:inline-flex items-center rounded-[4px] border border-border/70 bg-card/60 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground"
            >
              {{ sessions.length }} sesiones
            </span>
          </div>
        </div>
        <div class="flex min-w-0 flex-wrap items-center justify-end gap-1.5 md:hidden">
          <Button
            variant="outline"
            size="sm"
            data-testid="open-search-button"
            aria-label="Buscar"
            class="h-9 w-9 px-0"
            @click="searchOpen = true"
          >
            <Search class="h-4 w-4" />
          </Button>
          <NuxtLink
            to="/for-you"
            data-testid="for-you-link"
            aria-label="Para ti"
            :class="buttonVariants({ variant: 'outline', size: 'sm' })"
            class="h-9 px-2.5"
          >
            <Inbox class="h-4 w-4" />
            <span class="hidden sm:inline">Para ti</span>
            <span
              v-if="forYouTotal > 0"
              data-testid="for-you-badge"
              class="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-primary-foreground"
            >
              {{ forYouTotal }}
            </span>
          </NuxtLink>
          <NuxtLink
            to="/schedules"
            data-testid="schedules-link"
            aria-label="Programadas"
            :class="buttonVariants({ variant: 'outline', size: 'sm' })"
            class="h-9 px-2.5"
          >
            <CalendarClock class="h-4 w-4" />
            <span class="hidden sm:inline">Programadas</span>
          </NuxtLink>
          <NuxtLink
            to="/prototypes"
            aria-label="Prototipos"
            :class="buttonVariants({ variant: 'outline', size: 'sm' })"
          >
            <Boxes class="h-4 w-4" />
            <span class="hidden sm:inline">Prototipos</span>
          </NuxtLink>
          <NuxtLink
            to="/status"
            aria-label="Estado"
            :class="buttonVariants({ variant: 'outline', size: 'sm' })"
          >
            <Activity class="h-4 w-4" />
            <span class="hidden sm:inline">Estado</span>
          </NuxtLink>
          <Button size="sm" :disabled="isLoading" @click="createNewSession">
            <Plus class="mr-1 h-4 w-4" />
            Nueva
          </Button>
        </div>
      </div>
      <ScrollArea class="flex-1 min-h-0 min-w-0 p-4">
        <div
          v-if="deleteError"
          data-testid="delete-session-error"
          role="alert"
          class="mb-3 flex min-w-0 items-start justify-between gap-2 rounded-[4px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <span class="min-w-0 break-words">{{ deleteError }}</span>
          <button
            type="button"
            class="shrink-0 rounded-[4px] px-1.5 font-mono text-xs transition-colors duration-150 hover:bg-destructive/10"
            aria-label="Cerrar error"
            @click="deleteError = ''"
          >
            ×
          </button>
        </div>
        <NuxtLink
          v-if="forYouTotal > 0"
          to="/for-you"
          data-testid="attention-banner"
          class="mb-3 flex w-full min-w-0 items-center justify-between gap-2 rounded-[4px] border border-primary/40 bg-primary/10 px-3 py-2.5 text-left transition-colors duration-150 hover:bg-primary/15"
        >
          <span class="flex min-w-0 items-center gap-2">
            <AlertCircle class="h-4 w-4 shrink-0 text-primary" />
            <span class="min-w-0 truncate text-sm font-medium text-foreground"
              >Requiere atención</span
            >
          </span>
          <span class="shrink-0 font-mono text-xs font-bold tabular-nums text-primary">{{
            forYouTotal
          }}</span>
        </NuxtLink>
        <SessionList :sessions="sessions" @select="goToSession" @delete="deleteSession" />
      </ScrollArea>
    </div>
  </div>

  <GlobalSearchModal :open="searchOpen" @close="searchOpen = false" @select="goToSession" />
</template>
