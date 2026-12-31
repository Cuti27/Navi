<script setup lang="ts">
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { GitBranch, Trash2 } from 'lucide-vue-next';
import type { Session } from '~/lib/types';

const props = defineProps<{
  session: Session;
  active?: boolean;
}>();

const emit = defineEmits<{
  select: [id: string];
  delete: [id: string];
}>();

type LiveState = 'working' | 'approval' | 'error';

const liveState = computed<LiveState | null>(() => {
  const runState = props.session.runState;
  if (runState === 'thinking' || runState === 'tool-calling') return 'working';
  if (runState === 'awaiting-approval' || (props.session.pendingApprovalsCount ?? 0) > 0) {
    return 'approval';
  }
  if (runState === 'error') return 'error';
  return null;
});

const liveLabel = computed(() => {
  switch (liveState.value) {
    case 'working':
      return 'TRABAJANDO';
    case 'approval':
      return 'APROBACIÓN';
    case 'error':
      return 'ERROR';
    default:
      return '';
  }
});

const liveDotClass = computed(() => {
  switch (liveState.value) {
    case 'working':
      return 'bg-primary animate-pulse';
    case 'approval':
      return 'bg-amber-600 animate-pulse';
    case 'error':
      return 'bg-destructive';
    default:
      return '';
  }
});

const formattedDate = computed(() =>
  format(new Date(props.session.updatedAt), 'd MMM yyyy, HH:mm', { locale: es }),
);
</script>

<template>
  <div
    data-testid="session-item"
    :class="[
      'w-full text-left rounded-[4px] border transition-colors duration-150 flex items-center justify-between group',
      active ? 'bg-accent border-ring' : 'bg-card border-border hover:bg-accent/60',
    ]"
  >
    <button
      type="button"
      data-testid="session-select-button"
      class="min-w-0 flex-1 text-left p-3"
      @click="emit('select', session.id)"
    >
      <p class="font-medium text-sm truncate">{{ session.title }}</p>
      <div
        v-if="
          session.unread === true ||
          (session.openQuestionsCount ?? 0) > 0 ||
          Boolean(session.branchParentSessionId)
        "
        class="mt-1 flex flex-wrap items-center gap-1.5"
      >
        <span
          v-if="session.unread === true"
          data-testid="session-unread-badge"
          class="label-caps rounded-[4px] border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[9px] text-primary"
        >
          SIN LEER
        </span>
        <span
          v-if="(session.openQuestionsCount ?? 0) > 0"
          data-testid="session-question-badge"
          class="label-caps rounded-[4px] border border-secondary/40 bg-secondary/10 px-1.5 py-0.5 text-[9px] text-secondary"
        >
          PREGUNTA
        </span>
        <span
          v-if="Boolean(session.branchParentSessionId)"
          data-testid="session-branch-badge"
          class="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground"
        >
          <GitBranch class="h-3 w-3" />
          Rama
        </span>
      </div>
      <div
        v-if="liveState"
        data-testid="session-live-status"
        class="mt-1 flex items-center gap-1.5"
      >
        <span
          data-testid="session-live-dot"
          class="h-1.5 w-1.5 shrink-0 rounded-full"
          :class="liveDotClass"
        />
        <span class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {{ liveLabel }}
        </span>
      </div>
      <p
        v-if="liveState === 'working' && session.statusMessage"
        data-testid="session-status-message"
        class="mt-1 truncate font-mono text-[11px] text-muted-foreground"
      >
        {{ session.statusMessage }}
      </p>
      <p class="text-xs text-muted-foreground font-mono tabular-nums mt-1">{{ formattedDate }}</p>
    </button>
    <button
      type="button"
      data-testid="session-delete-button"
      aria-label="Eliminar conversación"
      class="ml-1 mr-1 p-2.5 rounded-md hover:bg-accent active:bg-accent/80 transition-colors touch-manipulation shrink-0"
      @click="emit('delete', session.id)"
    >
      <Trash2 class="h-4 w-4 text-muted-foreground" />
    </button>
  </div>
</template>
