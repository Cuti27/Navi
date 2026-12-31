<script setup lang="ts">
import { Copy, Download, ExternalLink, RefreshCw, ScanSearch, X } from 'lucide-vue-next';
import type {
  PrototypeFileContent,
  SessionArtifactsResponse,
  SessionFileArtifact,
  UIMessage,
} from '~/lib/types';

const props = defineProps<{
  open: boolean;
  loading?: boolean;
  error?: string;
  artifacts: SessionArtifactsResponse | null;
  messages?: UIMessage[];
  loadPrototypeFile?: (slug: string, filePath: string) => Promise<PrototypeFileContent | undefined>;
}>();

const emit = defineEmits<{
  close: [];
  refresh: [];
  'download-zip': [slug: string];
}>();

interface CodeBlockSnippet {
  id: string;
  language: string;
  fileName: string;
  code: string;
}

const LANGUAGE_EXTENSIONS: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  vue: 'vue',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'json',
  cs: 'cs',
  csharp: 'cs',
  py: 'py',
  python: 'py',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  shell: 'sh',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yml',
  md: 'md',
  markdown: 'md',
  xml: 'xml',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  java: 'java',
  kt: 'kt',
  kotlin: 'kt',
  php: 'php',
  rb: 'rb',
  ruby: 'rb',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  h: 'h',
  diff: 'diff',
  ini: 'ini',
  toml: 'toml',
  txt: 'txt',
  text: 'txt',
  plaintext: 'txt',
};

const prototypes = computed(() => props.artifacts?.prototypes ?? []);
const files = computed(() => props.artifacts?.files ?? []);

const codeBlocks = computed<CodeBlockSnippet[]>(() => {
  const blocks: CodeBlockSnippet[] = [];
  for (const message of props.messages ?? []) {
    if (message.role !== 'assistant') continue;
    const content = message.content ?? '';
    const regex = /```([^\n`]*)\r?\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      const rawLanguage = (match[1] ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      const language = rawLanguage || 'text';
      const extension = LANGUAGE_EXTENSIONS[rawLanguage] ?? 'txt';
      const code = (match[2] ?? '').replace(/\r?\n$/, '');
      const index = blocks.length + 1;
      blocks.push({
        id: `${message.id}-${index}`,
        language,
        fileName: `snippet-${index}.${extension}`,
        code,
      });
    }
  }
  return blocks;
});

const isEmpty = computed(
  () =>
    !props.loading &&
    !props.error &&
    prototypes.value.length === 0 &&
    files.value.length === 0 &&
    codeBlocks.value.length === 0,
);

const fileCache = ref<Record<string, PrototypeFileContent>>({});
const activeFile = ref<{ slug: string; path: string } | null>(null);
const loadingFileKey = ref<string | null>(null);
const fileError = ref('');
const expandedBlocks = ref<Record<string, boolean>>({});

const activeFileContent = computed<PrototypeFileContent | null>(() => {
  const active = activeFile.value;
  if (!active) return null;
  return fileCache.value[prototypeFileKey(active.slug, active.path)] ?? null;
});

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '0 B';
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function countLines(value: string): number {
  if (!value) return 0;
  return value.split(/\r?\n/).length;
}

function prototypeFileKey(slug: string, filePath: string): string {
  return `${slug}:${filePath}`;
}

function baseName(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] || filePath;
}

function isBlockExpanded(id: string): boolean {
  return expandedBlocks.value[id] === true;
}

function toggleBlock(id: string) {
  expandedBlocks.value = { ...expandedBlocks.value, [id]: !expandedBlocks.value[id] };
}

function requestRefresh() {
  fileCache.value = {};
  activeFile.value = null;
  loadingFileKey.value = null;
  fileError.value = '';
  emit('refresh');
}

async function openPrototypeFile(slug: string, filePath: string) {
  const key = prototypeFileKey(slug, filePath);
  activeFile.value = { slug, path: filePath };
  fileError.value = '';
  if (fileCache.value[key]) return;
  if (!props.loadPrototypeFile) {
    fileError.value = 'No se pudo cargar el archivo del prototipo.';
    return;
  }
  loadingFileKey.value = key;
  try {
    const content = await props.loadPrototypeFile(slug, filePath);
    if (!content) {
      fileError.value = 'No se pudo cargar el archivo del prototipo.';
      return;
    }
    fileCache.value = { ...fileCache.value, [key]: content };
  } catch (err) {
    console.error('Failed to load prototype file', err);
    fileError.value = 'No se pudo cargar el archivo del prototipo.';
  } finally {
    if (loadingFileKey.value === key) loadingFileKey.value = null;
  }
}

async function copyCode(text: string) {
  try {
    const clipboard = navigator.clipboard;
    if (clipboard?.writeText) {
      await clipboard.writeText(text);
    }
  } catch (err) {
    console.error('Failed to copy code', err);
  }
}

function downloadCode(fileName: string, content: string, mediaType = 'text/plain') {
  let objectUrl: string | null = null;
  try {
    const blob = new Blob([content], { type: mediaType || 'text/plain' });
    objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch (err) {
    console.error('Failed to download code', err);
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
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
          @click="requestRefresh"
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
            @click="requestRefresh"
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

              <div
                v-if="proto.files && proto.files.length > 0"
                data-testid="artifact-proto-files"
                class="flex min-w-0 flex-col gap-1.5 border-t border-border/60 pt-2"
              >
                <p class="label-caps text-muted-foreground">Ficheros de código</p>
                <button
                  v-for="file in proto.files"
                  :key="file.path"
                  type="button"
                  data-testid="artifact-proto-file"
                  class="flex min-w-0 items-center justify-between gap-2 rounded-[4px] border border-border bg-background px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent"
                  :aria-expanded="activeFile?.slug === proto.slug && activeFile?.path === file.path"
                  @click="openPrototypeFile(proto.slug, file.path)"
                >
                  <span class="mono-ui min-w-0 flex-1 break-all text-[11px] text-foreground">
                    {{ file.path }}
                  </span>
                  <span class="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                    {{ formatBytes(file.size) }}
                  </span>
                </button>

                <div
                  v-if="activeFile?.slug === proto.slug"
                  data-testid="artifact-code-viewer"
                  class="flex min-w-0 flex-col gap-2 rounded-[4px] border border-border bg-card/50 p-2"
                >
                  <template v-if="activeFileContent">
                    <div class="flex min-w-0 flex-wrap items-start justify-between gap-2">
                      <div class="min-w-0 flex-1">
                        <p class="mono-ui min-w-0 break-all text-[11px] text-foreground">
                          {{ activeFileContent.path }}
                        </p>
                        <p class="label-caps text-muted-foreground tabular-nums">
                          {{ countLines(activeFileContent.content) }} líneas
                        </p>
                      </div>
                      <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="artifact-code-copy"
                          class="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-accent"
                          @click="copyCode(activeFileContent.content)"
                        >
                          <Copy class="h-3.5 w-3.5" />
                          Copiar
                        </button>
                        <button
                          type="button"
                          data-testid="artifact-code-download"
                          class="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-accent"
                          @click="
                            downloadCode(
                              baseName(activeFileContent.path),
                              activeFileContent.content,
                              activeFileContent.mediaType,
                            )
                          "
                        >
                          <Download class="h-3.5 w-3.5" />
                          Descargar
                        </button>
                      </div>
                    </div>
                    <pre
                      class="min-w-0 max-w-full overflow-x-auto rounded-[4px] border border-border bg-background p-2"
                    ><code class="font-mono text-[11px] leading-relaxed text-foreground whitespace-pre">{{ activeFileContent.content }}</code></pre>
                  </template>
                  <p
                    v-else-if="
                      activeFile &&
                      loadingFileKey === prototypeFileKey(activeFile.slug, activeFile.path)
                    "
                    class="mono-ui text-xs text-muted-foreground"
                  >
                    Cargando archivo...
                  </p>
                  <p v-else-if="fileError" role="alert" class="mono-ui text-xs text-destructive">
                    {{ fileError }}
                  </p>
                </div>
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

          <section
            v-if="codeBlocks.length > 0"
            data-testid="artifacts-code-blocks"
            class="flex min-w-0 flex-col gap-2"
          >
            <h3 class="label-caps text-muted-foreground">Código del chat</h3>
            <article
              v-for="block in codeBlocks"
              :key="block.id"
              class="tech-panel flex min-w-0 flex-col gap-2 rounded-[4px] p-3"
            >
              <div class="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <p class="mono-ui min-w-0 break-all text-xs text-foreground">
                    {{ block.fileName }}
                  </p>
                  <p class="label-caps text-muted-foreground tabular-nums">
                    {{ block.language }} · {{ countLines(block.code) }} líneas
                  </p>
                </div>
                <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="artifact-code-block-toggle"
                    class="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-accent"
                    :aria-expanded="isBlockExpanded(block.id)"
                    @click="toggleBlock(block.id)"
                  >
                    {{ isBlockExpanded(block.id) ? 'Ocultar vista previa' : 'Vista previa' }}
                  </button>
                  <button
                    type="button"
                    data-testid="artifact-code-block-copy"
                    class="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-accent"
                    @click="copyCode(block.code)"
                  >
                    <Copy class="h-3.5 w-3.5" />
                    Copiar
                  </button>
                  <button
                    type="button"
                    data-testid="artifact-code-block-download"
                    class="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] border border-border bg-background px-2 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-accent"
                    @click="downloadCode(block.fileName, block.code)"
                  >
                    <Download class="h-3.5 w-3.5" />
                    Descargar
                  </button>
                </div>
              </div>
              <pre
                v-if="isBlockExpanded(block.id)"
                class="min-w-0 max-w-full overflow-x-auto rounded-[4px] border border-border bg-background p-2"
              ><code class="font-mono text-[11px] leading-relaxed text-foreground whitespace-pre">{{ block.code }}</code></pre>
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
