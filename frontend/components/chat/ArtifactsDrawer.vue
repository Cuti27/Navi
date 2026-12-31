<script setup lang="ts">
import { Download, ExternalLink, RefreshCw, ScanSearch, X } from 'lucide-vue-next';
import type { SessionArtifactsResponse, SessionFileArtifact } from '~/lib/types';

const props = defineProps<{
  open: boolean;
  loading?: boolean;
  error?: string;
  artifacts: SessionArtifactsResponse | null;
}>();

const emit = defineEmits<{
  close: [];
  refresh: [];
  'download-zip': [slug: string];
}>();

const prototypes = computed(() => props.artifacts?.prototypes ?? []);
const files = computed(() => props.artifacts?.files ?? []);
const isEmpty = computed(
  () => !props.loading && !props.error && prototypes.value.length === 0 && files.value.length === 0,
);

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '0 B';
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function inspectPrototype(previewUrl: string) {
  try {
    const url = new URL(previewUrl, window.location.origin);
    url.searchParams.set('inspect', '1');
    const opened = window.open(url.toString(), '_blank');
    if (opened) {
      opened.opener = null;
    }
  } catch (err) {
    console.error('Failed to open prototype inspect view', err);
  }
}

function fileNameOf(file: SessionFileArtifact): string {
  return file.fileName ?? file.id;
}

function handleEscape(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') {
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleEscape);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleEscape);
});
</script>

<template>
  <div
    v-if="open"
    data-testid="artifacts-drawer"
    role="dialog"
    aria-modal="true"
    aria-label="Artifacts de la sesión"
    class="fixed inset-0 z-50 flex justify-end min-w-0"
  >
    <div
      data-testid="artifacts-backdrop"
      class="absolute inset-0 bg-foreground/30"
      @click="emit('close')"
    />
    <aside
      class="relative z-10 flex h-full w-full max-w-md min-w-0 flex-col border-l border-border bg-background shadow-xl"
    >
      <header
        class="flex shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-2 min-w-0"
      >
        <div class="flex min-w-0 flex-1 flex-col">
          <p class="label-caps text-muted-foreground">WORKSPACE // ARTIFACTS</p>
          <h2 class="text-sm font-semibold text-foreground truncate">Artifacts de la sesión</h2>
        </div>
        <button
          type="button"
          data-testid="artifacts-refresh-button"
          class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-border bg-background text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
          aria-label="Actualizar artifacts"
          @click="emit('refresh')"
        >
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
        </button>
        <button
          type="button"
          data-testid="artifacts-close-button"
          class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-border bg-background text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
          aria-label="Cerrar artifacts"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </header>

      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        <p v-if="loading" class="mono-ui text-xs text-muted-foreground">Cargando artifacts...</p>
        <div
          v-else-if="error"
          class="tech-panel flex flex-col gap-2 border-destructive/30 p-3 text-destructive"
        >
          <p class="mono-ui text-xs">{{ error }}</p>
          <button
            type="button"
            class="inline-flex min-h-[36px] items-center justify-center self-start rounded-[4px] border border-border bg-background px-3 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-accent"
            @click="emit('refresh')"
          >
            Reintentar
          </button>
        </div>

        <template v-else>
          <section
            v-if="prototypes.length > 0"
            data-testid="artifacts-prototypes"
            class="flex min-w-0 flex-col gap-2"
          >
            <h3 class="label-caps text-muted-foreground">Prototipos de esta sesión</h3>
            <article
              v-for="proto in prototypes"
              :key="proto.slug"
              class="tech-panel flex min-w-0 flex-col gap-2 p-3"
            >
              <div class="flex min-w-0 items-start gap-2">
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p class="text-sm font-semibold text-foreground break-words">{{ proto.title }}</p>
                  <p class="mono-ui text-xs text-muted-foreground break-all">{{ proto.slug }}</p>
                </div>
                <span
                  v-if="proto.protected"
                  class="label-caps shrink-0 rounded-[4px] border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-primary"
                >
                  PROTEGIDO
                </span>
              </div>
              <p class="label-caps text-muted-foreground tabular-nums">
                {{ proto.fileCount }} {{ proto.fileCount === 1 ? 'archivo' : 'archivos' }}
              </p>
              <div class="flex min-w-0 flex-wrap gap-2">
                <a
                  :href="proto.previewUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="artifact-preview-link"
                  class="inline-flex min-h-[36px] items-center gap-1 rounded-[4px] border border-border bg-background px-2.5 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-accent"
                >
                  <ExternalLink class="h-3.5 w-3.5" />
                  Abrir preview
                </a>
                <button
                  type="button"
                  data-testid="artifact-inspect-button"
                  class="inline-flex min-h-[36px] items-center gap-1 rounded-[4px] border border-border bg-background px-2.5 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-accent"
                  @click="inspectPrototype(proto.previewUrl)"
                >
                  <ScanSearch class="h-3.5 w-3.5" />
                  Inspect
                </button>
                <button
                  type="button"
                  data-testid="artifact-download-button"
                  class="inline-flex min-h-[36px] items-center gap-1 rounded-[4px] border border-border bg-background px-2.5 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-accent"
                  @click="emit('download-zip', proto.slug)"
                >
                  <Download class="h-3.5 w-3.5" />
                  ZIP
                </button>
              </div>
            </article>
          </section>

          <section
            v-if="files.length > 0"
            data-testid="artifacts-files"
            class="flex min-w-0 flex-col gap-2"
          >
            <h3 class="label-caps text-muted-foreground">Archivos de la sesión</h3>
            <article
              v-for="file in files"
              :key="file.id"
              class="tech-panel flex min-w-0 items-center gap-2 p-3"
            >
              <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                <p class="mono-ui text-xs text-foreground break-all">{{ fileNameOf(file) }}</p>
                <p class="font-mono text-[10px] text-muted-foreground break-all">
                  {{ file.mediaType }}
                </p>
                <p class="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {{ formatBytes(file.size) }}
                </p>
              </div>
              <a
                :href="file.url"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="artifact-file-link"
                class="inline-flex min-h-[36px] shrink-0 items-center rounded-[4px] border border-border bg-background px-2.5 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-accent"
              >
                Abrir
              </a>
            </article>
          </section>

          <p
            v-if="isEmpty"
            data-testid="artifacts-empty"
            class="body-sm text-center text-muted-foreground py-8"
          >
            Esta sesión todavía no tiene archivos ni prototipos.
          </p>
        </template>
      </div>
    </aside>
  </div>
</template>
