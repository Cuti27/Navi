<script setup lang="ts">
import { Loader2, Search, X } from 'lucide-vue-next';
import type { GlobalSearchResult } from '~/lib/types';

interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

interface SearchEntry {
  flatIndex: number;
  sessionId: string;
  title: string;
  subtitle: string;
  segments: HighlightSegment[];
}

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  select: [sessionId: string];
}>();

const api = useNaviApi();

const query = ref('');
const result = ref<GlobalSearchResult | null>(null);
const isSearching = ref(false);
const error = ref('');
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let requestSequence = 0;

function parseSegments(text: string): HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf('«', cursor);
    if (start === -1) {
      segments.push({ text: text.slice(cursor), highlighted: false });
      break;
    }
    const end = text.indexOf('»', start + 1);
    if (end === -1) {
      segments.push({ text: text.slice(cursor), highlighted: false });
      break;
    }
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), highlighted: false });
    }
    segments.push({ text: text.slice(start + 1, end), highlighted: true });
    cursor = end + 1;
  }
  return segments;
}

function clearDebounce() {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function resetState() {
  clearDebounce();
  requestSequence += 1;
  query.value = '';
  result.value = null;
  isSearching.value = false;
  error.value = '';
  activeIndex.value = 0;
}

const sessionEntries = computed<SearchEntry[]>(() =>
  (result.value?.sessions ?? []).map((hit, index) => ({
    flatIndex: index,
    sessionId: hit.sessionId,
    title: hit.title,
    subtitle: hit.updatedAt,
    segments: parseSegments(hit.excerpt),
  })),
);

const messageEntries = computed<SearchEntry[]>(() => {
  const offset = sessionEntries.value.length;
  return (result.value?.messages ?? []).map((hit, index) => ({
    flatIndex: offset + index,
    sessionId: hit.sessionId,
    title: hit.sessionTitle,
    subtitle: hit.role,
    segments: parseSegments(hit.excerpt),
  }));
});

const flatEntries = computed<SearchEntry[]>(() => [
  ...sessionEntries.value,
  ...messageEntries.value,
]);

const hasResults = computed(() => flatEntries.value.length > 0);
const activeEntry = computed<SearchEntry | undefined>(() => flatEntries.value[activeIndex.value]);

function moveActive(delta: number) {
  const total = flatEntries.value.length;
  if (total === 0) return;
  activeIndex.value = (activeIndex.value + delta + total) % total;
}

function chooseEntry(entry: SearchEntry | undefined) {
  if (!entry) return;
  emit('select', entry.sessionId);
  emit('close');
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveActive(1);
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveActive(-1);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    chooseEntry(activeEntry.value);
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    resetState();
    if (isOpen) {
      await nextTick();
      inputRef.value?.focus();
    }
  },
);

watch(query, (value) => {
  clearDebounce();
  const trimmed = value.trim();
  requestSequence += 1;
  const sequence = requestSequence;
  error.value = '';

  if (!trimmed) {
    result.value = null;
    isSearching.value = false;
    activeIndex.value = 0;
    return;
  }

  isSearching.value = true;
  debounceTimer = setTimeout(async () => {
    debounceTimer = null;
    try {
      const response = await api.searchGlobal?.(trimmed);
      if (sequence !== requestSequence) return;
      result.value = response ?? { query: trimmed, sessions: [], messages: [] };
      activeIndex.value = 0;
    } catch (err) {
      if (sequence !== requestSequence) return;
      console.error(err);
      result.value = null;
      error.value = 'No se pudo completar la búsqueda. Inténtalo de nuevo.';
    } finally {
      if (sequence === requestSequence) isSearching.value = false;
    }
  }, 200);
});

onMounted(async () => {
  if (props.open) {
    await nextTick();
    inputRef.value?.focus();
  }
});

onBeforeUnmount(() => {
  clearDebounce();
});
</script>

<template>
  <div
    v-if="open"
    data-testid="global-search-modal"
    class="fixed inset-0 z-50 flex items-start justify-center bg-foreground/40 p-3 pt-[10vh] sm:p-6 sm:pt-[12vh]"
    role="dialog"
    aria-modal="true"
    aria-label="Búsqueda global"
    @keydown="handleKeydown"
    @click.self="emit('close')"
  >
    <div
      class="tech-panel flex max-h-[78vh] w-full max-w-xl min-w-0 flex-col overflow-hidden shadow-lg"
    >
      <div class="flex min-w-0 items-center gap-2 border-b border-border px-3 py-2.5">
        <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          ref="inputRef"
          v-model="query"
          data-testid="global-search-input"
          type="search"
          inputmode="search"
          autocomplete="off"
          placeholder="Buscar conversaciones y mensajes..."
          aria-label="Buscar conversaciones y mensajes"
          class="mono-ui h-10 min-w-0 flex-1 border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          data-testid="global-search-close"
          aria-label="Cerrar búsqueda"
          class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto p-2">
        <div
          v-if="!query.trim()"
          data-testid="search-initial"
          class="flex flex-col items-center gap-1 px-4 py-8 text-center"
        >
          <p class="label-caps text-muted-foreground">Búsqueda global</p>
          <p class="text-sm text-muted-foreground">
            Escribe para buscar en conversaciones y mensajes.
          </p>
        </div>

        <div
          v-else-if="isSearching"
          data-testid="search-loading"
          class="flex items-center justify-center gap-2 px-4 py-8 text-sm text-muted-foreground"
        >
          <Loader2 class="h-4 w-4 animate-spin" />
          <span>Buscando...</span>
        </div>

        <div
          v-else-if="error"
          data-testid="search-error"
          class="rounded-[4px] border border-destructive/40 bg-destructive/5 px-4 py-4 text-sm text-destructive"
        >
          {{ error }}
        </div>

        <div
          v-else-if="result && !hasResults"
          data-testid="search-empty"
          class="flex flex-col items-center gap-1 px-4 py-8 text-center"
        >
          <p class="text-sm font-medium text-foreground">Sin resultados</p>
          <p class="text-xs text-muted-foreground">
            No hay coincidencias para «{{ query.trim() }}».
          </p>
        </div>

        <div v-else-if="result && hasResults" class="flex min-w-0 flex-col gap-3" role="listbox">
          <div v-if="sessionEntries.length > 0" class="flex min-w-0 flex-col gap-1">
            <p class="label-caps px-2 py-1 text-muted-foreground">Conversaciones</p>
            <button
              v-for="entry in sessionEntries"
              :key="`session-${entry.flatIndex}`"
              type="button"
              role="option"
              :aria-selected="entry.flatIndex === activeIndex"
              :data-testid="`search-result-${entry.flatIndex}`"
              class="flex w-full min-w-0 flex-col gap-0.5 rounded-[4px] border px-2.5 py-2 text-left transition-colors duration-150"
              :class="
                entry.flatIndex === activeIndex
                  ? 'border-primary/50 bg-primary/10'
                  : 'border-transparent hover:bg-accent/60'
              "
              @click="chooseEntry(entry)"
              @mouseenter="activeIndex = entry.flatIndex"
            >
              <span class="truncate text-sm font-medium text-foreground">{{ entry.title }}</span>
              <span class="line-clamp-2 break-words font-mono text-[11px] text-muted-foreground">
                <template v-for="(segment, index) in entry.segments" :key="index">
                  <mark
                    v-if="segment.highlighted"
                    class="rounded-[2px] bg-primary/20 px-0.5 text-foreground"
                    >{{ segment.text }}</mark
                  >
                  <template v-else>{{ segment.text }}</template>
                </template>
              </span>
            </button>
          </div>

          <div v-if="messageEntries.length > 0" class="flex min-w-0 flex-col gap-1">
            <p class="label-caps px-2 py-1 text-muted-foreground">Mensajes</p>
            <button
              v-for="entry in messageEntries"
              :key="`message-${entry.flatIndex}`"
              type="button"
              role="option"
              :aria-selected="entry.flatIndex === activeIndex"
              :data-testid="`search-result-${entry.flatIndex}`"
              class="flex w-full min-w-0 flex-col gap-0.5 rounded-[4px] border px-2.5 py-2 text-left transition-colors duration-150"
              :class="
                entry.flatIndex === activeIndex
                  ? 'border-primary/50 bg-primary/10'
                  : 'border-transparent hover:bg-accent/60'
              "
              @click="chooseEntry(entry)"
              @mouseenter="activeIndex = entry.flatIndex"
            >
              <span class="flex min-w-0 items-center justify-between gap-2">
                <span class="truncate text-sm font-medium text-foreground">{{ entry.title }}</span>
                <span class="label-caps shrink-0 text-[9px] text-muted-foreground">{{
                  entry.subtitle
                }}</span>
              </span>
              <span class="line-clamp-2 break-words font-mono text-[11px] text-muted-foreground">
                <template v-for="(segment, index) in entry.segments" :key="index">
                  <mark
                    v-if="segment.highlighted"
                    class="rounded-[2px] bg-primary/20 px-0.5 text-foreground"
                    >{{ segment.text }}</mark
                  >
                  <template v-else>{{ segment.text }}</template>
                </template>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div
        class="hidden items-center gap-3 border-t border-border px-3 py-2 font-mono text-[10px] text-muted-foreground sm:flex"
      >
        <span>↑↓ navegar</span>
        <span>Enter abrir</span>
        <span>Esc cerrar</span>
      </div>
    </div>
  </div>
</template>
