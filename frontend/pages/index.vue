<script setup lang="ts">
import { Activity, Boxes, Plus } from 'lucide-vue-next';
import { Button, buttonVariants } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import NaviFaceV3 from '@/components/navi/NaviFaceV3.vue';
import SessionList from '@/components/session/SessionList.vue';
import type { Session, SessionRunState } from '~/lib/types';

interface SessionStatusUpdate {
  sessionId: string;
  runState?: SessionRunState;
  statusMessage?: string | null;
  pendingApprovalsCount?: number;
}

const api = useNaviApi();
const router = useRouter();
const agent = useAgentStore();

const sessions = ref<Session[]>([]);
const isLoading = ref(false);
let abortController: AbortController | null = null;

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
  void subscribeSessionEvents();
});

onBeforeUnmount(() => {
  abortController?.abort();
  abortController = null;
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
        class="p-4 md:px-6 border-b border-border flex items-center justify-between shrink-0 bg-background rounded-t-2xl pt-safe"
      >
        <h1 class="headline-md">Conversaciones</h1>
        <div class="flex shrink-0 items-center gap-2">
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
      <ScrollArea class="flex-1 p-4">
        <SessionList :sessions="sessions" @select="goToSession" @delete="deleteSession" />
      </ScrollArea>
    </div>
  </div>
</template>
