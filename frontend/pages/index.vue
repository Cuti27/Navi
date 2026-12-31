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
let abortController: AbortController | null = null;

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

async function loadSessions() {
  isLoading.value = true;
  try {
    sessions.value = await api.getSessions();
  } finally {
    isLoading.value = false;
  }
}

async function createNewSession() {
  const session = await api.createSession();
  await router.push(`/chat/${session.id}`);
}

async function deleteSession(id: string) {
  await api.deleteSession(id);
  await loadSessions();
}

function goToSession(id: string) {
  router.push(`/chat/${id}`);
}

function updateSessionStatus(update: SessionStatusUpdate) {
  const index = sessions.value.findIndex((session) => session.id === update.sessionId);
  if (index < 0) return;
  const current = sessions.value[index]!;
  sessions.value[index] = {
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
      for (const item of parsed) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as SessionStatusUpdate).sessionId === 'string'
        ) {
          updateSessionStatus(item as SessionStatusUpdate);
        }
      }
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
        updateSessionStatus(parsed as SessionStatusUpdate);
      }
    } catch {
      // Ignore malformed payloads.
    }
  }
}

async function subscribeSessionEvents() {
  const controller = new AbortController();
  abortController = controller;
  try {
    const response = await api.openSessionsEvents?.(controller.signal);
    if (!response || !response.ok) return;
    const contentType = response.headers?.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream') || !response.body) return;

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
  } finally {
    if (abortController === controller) abortController = null;
  }
}

onMounted(() => {
  void loadSessions();
  void loadForYouCount();
  void subscribeSessionEvents();
  window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
  abortController?.abort();
  abortController = null;
  window.removeEventListener('keydown', handleGlobalKeydown);
});
</script>

<template>
  <div class="flex flex-col md:flex-row h-dvh overflow-hidden bg-background">
    <!-- Navi column -->
    <div
      data-testid="home-navi-column"
      class="relative flex-[0.5] min-h-0 bg-background flex items-center justify-center overflow-hidden md:w-1/2 md:max-w-[520px] md:flex-none md:h-full md:bg-card/30 md:border-r md:border-border"
    >
      <NaviFaceV3 :state="agent.state" :with-background="false" :size="320" />
    </div>

    <!-- Sessions column -->
    <div
      data-testid="home-sessions-column"
      class="relative z-10 flex-1 min-h-0 bg-background rounded-t-2xl -mt-6 flex flex-col shadow-[0_-4px_20px_rgba(0,0,0,0.08)] md:h-full md:rounded-none md:mt-0 md:shadow-none"
    >
      <div
        class="p-4 md:px-6 border-b border-border flex flex-wrap items-center justify-between gap-2 shrink-0 bg-background rounded-t-2xl pt-safe"
      >
        <h1 class="headline-md shrink-0">Conversaciones</h1>
        <div class="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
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
