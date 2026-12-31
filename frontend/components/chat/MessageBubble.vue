<script setup lang="ts">
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { GitBranch } from 'lucide-vue-next';
import MarkdownRenderer from './MarkdownRenderer.vue';
import MessageImage from './MessageImage.vue';
import ToolSummary from './ToolSummary.vue';
import type { UIMessage, ToolSummaryCall } from '~/lib/types';

interface UiFeedbackBlock {
  slug: string;
  page: string;
  element: string;
  selector: string;
  change: string;
}

const props = defineProps<{
  message: UIMessage;
  streaming?: boolean;
  canRewind?: boolean;
}>();

const emit = defineEmits<{
  rewind: [messageId: string];
}>();

const isUser = computed(() => props.message.role === 'user');
const isSummary = computed(() => props.message.role === 'tool-summary');

const summaryCalls = computed(() => {
  const calls = (props.message.meta as { calls?: ToolSummaryCall[] } | undefined)?.calls;
  return calls ?? [];
});

const time = computed(() => {
  if (!props.message.createdAt) return '';
  return format(new Date(props.message.createdAt), 'HH:mm', { locale: es });
});

function parseUiFeedback(content: string): UiFeedbackBlock | null {
  const lines = content.split('\n');
  let slug = '';
  let started = false;
  const fields: Record<string, string> = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!started) {
      if (!line.startsWith('[UI feedback')) continue;
      const match = /^\[UI feedback\s*(?:·|•|\\u00b7)\s*([^\]]+)\]$/.exec(line);
      if (!match) continue;
      slug = match[1].trim();
      started = true;
      continue;
    }
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    fields[key] = value;
  }

  if (!started || !slug) return null;
  return {
    slug,
    page: fields['página'] ?? fields['pagina'] ?? '',
    element: fields['elemento'] ?? '',
    selector: fields['selector'] ?? '',
    change: fields['cambio'] ?? '',
  };
}

const uiFeedback = computed(() => {
  if (!isUser.value) return null;
  return parseUiFeedback(props.message.content);
});

function triggerRewind() {
  emit('rewind', props.message.id);
}
</script>

<template>
  <div :class="['flex w-full min-w-0', isUser ? 'justify-end' : 'justify-start']">
    <div
      :class="[
        'max-w-[85%] md:max-w-[75%] lg:max-w-3xl min-w-0 flex flex-col',
        isUser ? 'items-end' : 'items-start',
      ]"
    >
      <div
        v-if="!isSummary"
        :class="[
          'rounded-[4px] px-4 py-2 border break-words min-w-0 overflow-hidden',
          isUser
            ? 'bg-muted border-transparent text-foreground'
            : 'bg-card border-border text-foreground',
        ]"
      >
        <template v-if="isUser">
          <div
            v-if="uiFeedback"
            data-testid="ui-feedback-chip"
            class="tech-panel flex min-w-0 flex-col gap-2 border-border bg-card p-3 text-left"
          >
            <div class="flex min-w-0 items-center gap-2">
              <span class="label-caps shrink-0 text-primary">UI FEEDBACK</span>
              <span class="mono-ui truncate text-foreground">{{ uiFeedback.slug }}</span>
            </div>
            <dl class="flex min-w-0 flex-col gap-1.5 text-xs">
              <div v-if="uiFeedback.page" class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Página</dt>
                <dd class="mono-ui break-all text-foreground">{{ uiFeedback.page }}</dd>
              </div>
              <div v-if="uiFeedback.element" class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Elemento</dt>
                <dd class="mono-ui break-all text-foreground">{{ uiFeedback.element }}</dd>
              </div>
              <div v-if="uiFeedback.selector" class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Selector</dt>
                <dd class="mono-ui break-all text-foreground">{{ uiFeedback.selector }}</dd>
              </div>
              <div v-if="uiFeedback.change" class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Cambio</dt>
                <dd class="body-sm break-words text-foreground">{{ uiFeedback.change }}</dd>
              </div>
            </dl>
            <details class="min-w-0">
              <summary
                class="label-caps cursor-pointer select-none text-muted-foreground transition-colors duration-150 hover:text-foreground"
              >
                Ver texto completo
              </summary>
              <pre
                class="mt-1 whitespace-pre-wrap break-words rounded-[4px] border border-border bg-background p-2 font-mono text-[11px] text-foreground"
                >{{ message.content }}</pre>
            </details>
          </div>
          <p v-else class="whitespace-pre-wrap body-md">{{ message.content }}</p>
        </template>
        <MarkdownRenderer v-else :content="message.content" />
        <div v-if="message.images?.length" class="mt-2 flex flex-col gap-2">
          <MessageImage v-for="img in message.images" :key="img.id" :image="img" />
        </div>
      </div>
      <ToolSummary v-else :calls="summaryCalls" class="px-1" />
      <div
        v-if="!isSummary && (time || (isUser && canRewind))"
        class="mt-1 flex min-w-0 items-center gap-2 px-1"
      >
        <span v-if="time" class="text-[10px] text-muted-foreground font-mono">{{ time }}</span>
        <button
          v-if="isUser && canRewind"
          type="button"
          data-testid="rewind-button"
          aria-label="Bifurcar desde aquí"
          class="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] px-1.5 font-mono text-[10px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-primary"
          @click="triggerRewind"
        >
          <GitBranch class="h-3 w-3" />
          Bifurcar
        </button>
      </div>
    </div>
  </div>
</template>
