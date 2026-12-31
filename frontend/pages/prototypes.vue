<script setup lang="ts">
import {
  ArrowLeft,
  Boxes,
  Download,
  ExternalLink,
  Eye,
  Link as LinkIcon,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  RefreshCw,
  Rocket,
  Trash2,
} from 'lucide-vue-next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { PrototypeSummary } from '~/lib/types';

const api = useNaviApi();
const router = useRouter();

const prototypes = ref<PrototypeSummary[]>([]);
const isLoading = ref(true);
const error = ref('');
const actionErrors = ref<Record<string, string>>({});
const actionNotices = ref<Record<string, string>>({});
const pendingAction = ref<{
  slug: string;
  type: 'preview' | 'inspect' | 'promote' | 'delete' | 'pin' | 'download' | 'edit';
} | null>(null);
const confirmPromoteSlug = ref<string | null>(null);
const confirmDeleteSlug = ref<string | null>(null);
const pinPanelSlug = ref<string | null>(null);
const pinValues = ref<Record<string, string>>({});
const pinErrors = ref<Record<string, string>>({});
const previewFallbackSlug = ref<string | null>(null);

const PIN_PATTERN = /^[\S]{4,32}$/;

function getStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as {
    statusCode?: number;
    status?: number;
    response?: { status?: number };
  };
  return candidate.statusCode ?? candidate.status ?? candidate.response?.status;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isBusy(slug: string): boolean {
  return pendingAction.value?.slug === slug;
}

function isPreviewLoading(slug: string): boolean {
  return pendingAction.value?.slug === slug && pendingAction.value.type === 'preview';
}

function isInspectLoading(slug: string): boolean {
  return pendingAction.value?.slug === slug && pendingAction.value.type === 'inspect';
}

function clearMessages(slug: string) {
  const nextErrors = { ...actionErrors.value };
  delete nextErrors[slug];
  actionErrors.value = nextErrors;
  const nextNotices = { ...actionNotices.value };
  delete nextNotices[slug];
  actionNotices.value = nextNotices;
  if (previewFallbackSlug.value === slug) {
    previewFallbackSlug.value = null;
  }
}

function clearPinError(slug: string) {
  if (!(slug in pinErrors.value)) return;
  const nextErrors = { ...pinErrors.value };
  delete nextErrors[slug];
  pinErrors.value = nextErrors;
}

function closePinPanel(slug?: string) {
  if (!slug || pinPanelSlug.value === slug) {
    pinPanelSlug.value = null;
  }
}

function togglePinPanel(slug: string) {
  if (pinPanelSlug.value === slug) {
    pinPanelSlug.value = null;
    clearPinError(slug);
    return;
  }
  pinPanelSlug.value = slug;
  confirmPromoteSlug.value = null;
  confirmDeleteSlug.value = null;
  clearMessages(slug);
  clearPinError(slug);
}

async function loadPrototypes() {
  isLoading.value = true;
  error.value = '';
  try {
    prototypes.value = await api.getPrototypes();
  } catch (err) {
    console.error(err);
    error.value = 'No se pudieron cargar los prototipos. Inténtalo de nuevo.';
  } finally {
    isLoading.value = false;
  }
}

function goHome() {
  router.push('/');
}

function askPromote(slug: string) {
  confirmPromoteSlug.value = slug;
  confirmDeleteSlug.value = null;
  closePinPanel(slug);
  clearPinError(slug);
  clearMessages(slug);
}

function askDelete(slug: string) {
  confirmDeleteSlug.value = slug;
  confirmPromoteSlug.value = null;
  closePinPanel(slug);
  clearPinError(slug);
  clearMessages(slug);
}

function cancelConfirm() {
  confirmPromoteSlug.value = null;
  confirmDeleteSlug.value = null;
}

async function openPreview(proto: PrototypeSummary) {
  pendingAction.value = { slug: proto.slug, type: 'preview' };
  clearMessages(proto.slug);
  try {
    const token = await api.createPrototypePreviewToken(proto.slug);
    proto.previewUrl = token.previewUrl;
    proto.previewExpiresAt = token.expiresAt;
    // After an await, some mobile browsers (notably iOS Safari/PWA) may treat
    // window.open as a popup. If it is blocked, the always-visible direct link
    // below points at the freshly refreshed previewUrl.
    const opened = window.open(token.previewUrl, '_blank');
    if (opened) {
      opened.opener = null;
    } else {
      previewFallbackSlug.value = proto.slug;
    }
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [proto.slug]: 'No se pudo generar un enlace de preview. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = null;
  }
}

async function openInspect(proto: PrototypeSummary) {
  pendingAction.value = { slug: proto.slug, type: 'inspect' };
  clearMessages(proto.slug);
  try {
    const token = await api.createPrototypePreviewToken(proto.slug);
    proto.previewUrl = token.previewUrl;
    proto.previewExpiresAt = token.expiresAt;
    const url = new URL(token.previewUrl);
    url.searchParams.set('inspect', '1');
    const opened = window.open(url.toString(), '_blank');
    if (opened) {
      opened.opener = null;
    } else {
      previewFallbackSlug.value = proto.slug;
    }
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [proto.slug]: 'No se pudo abrir el modo Inspect. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = null;
  }
}

async function confirmPromote(slug: string) {
  confirmPromoteSlug.value = null;
  pendingAction.value = { slug, type: 'promote' };
  clearMessages(slug);
  try {
    const result = await api.promotePrototype(slug);
    const projectPath = result.projectPath || `projects/${slug}`;
    actionNotices.value = {
      ...actionNotices.value,
      [slug]: `Proyecto promovido en ${projectPath}`,
    };
  } catch (err) {
    console.error(err);
    const message =
      getStatusCode(err) === 409
        ? 'Ya existe un proyecto con ese slug'
        : 'No se pudo promover el prototipo. Inténtalo de nuevo.';
    actionErrors.value = { ...actionErrors.value, [slug]: message };
  } finally {
    pendingAction.value = null;
  }
}

async function confirmDelete(slug: string) {
  confirmDeleteSlug.value = null;
  pendingAction.value = { slug, type: 'delete' };
  clearMessages(slug);
  try {
    await api.deletePrototype(slug);
    prototypes.value = prototypes.value.filter((item) => item.slug !== slug);
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [slug]: 'No se pudo borrar el prototipo. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = null;
  }
}

async function savePin(proto: PrototypeSummary) {
  const pin = pinValues.value[proto.slug] ?? '';
  if (!PIN_PATTERN.test(pin)) {
    pinErrors.value = {
      ...pinErrors.value,
      [proto.slug]: 'El PIN debe tener entre 4 y 32 caracteres sin espacios.',
    };
    return;
  }
  clearPinError(proto.slug);
  pendingAction.value = { slug: proto.slug, type: 'pin' };
  clearMessages(proto.slug);
  try {
    await api.setPrototypePin(proto.slug, pin);
    proto.protected = true;
    pinValues.value = { ...pinValues.value, [proto.slug]: '' };
    pinPanelSlug.value = null;
    actionNotices.value = { ...actionNotices.value, [proto.slug]: 'PIN de acceso activado' };
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [proto.slug]: 'No se pudo guardar el PIN. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = null;
  }
}

async function clearPin(proto: PrototypeSummary) {
  pendingAction.value = { slug: proto.slug, type: 'pin' };
  clearMessages(proto.slug);
  clearPinError(proto.slug);
  try {
    await api.clearPrototypePin(proto.slug);
    proto.protected = false;
    pinValues.value = { ...pinValues.value, [proto.slug]: '' };
    pinPanelSlug.value = null;
    actionNotices.value = { ...actionNotices.value, [proto.slug]: 'PIN de acceso eliminado' };
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [proto.slug]: 'No se pudo quitar el PIN. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = null;
  }
}

async function editWithNavi(proto: PrototypeSummary) {
  pendingAction.value = { slug: proto.slug, type: 'edit' };
  clearMessages(proto.slug);
  clearPinError(proto.slug);
  try {
    let targetSessionId: string | undefined;
    if (typeof api.ensurePrototypeSession === 'function') {
      try {
        const ensured = await api.ensurePrototypeSession(proto.slug);
        if (ensured && typeof ensured.sessionId === 'string' && ensured.sessionId) {
          proto.sessionId = ensured.sessionId;
          targetSessionId = ensured.sessionId;
        }
      } catch (err) {
        if (getStatusCode(err) !== 404) throw err;
      }
    }
    if (!targetSessionId) {
      if (proto.sessionId) {
        targetSessionId = proto.sessionId;
      } else {
        const session = await api.createSession(`Prototipo: ${proto.title}`);
        targetSessionId = session.id;
      }
    }
    await router.push({
      path: `/chat/${targetSessionId}`,
      query: {
        draft: `Quiero modificar el prototipo "${proto.slug}" (${proto.title}). Lee primero sus archivos y dime qué cambios aplicamos: `,
      },
    });
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [proto.slug]: 'No se pudo abrir una sesión para editar el prototipo. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = null;
  }
}

async function downloadZip(proto: PrototypeSummary) {
  pendingAction.value = { slug: proto.slug, type: 'download' };
  clearMessages(proto.slug);
  clearPinError(proto.slug);
  let objectUrl: string | null = null;
  try {
    const blob = await api.downloadPrototypeZip(proto.slug);
    objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = `${proto.slug}.zip`;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [proto.slug]: 'No se pudo descargar el ZIP del prototipo. Inténtalo de nuevo.',
    };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
    pendingAction.value = null;
  }
}

onMounted(() => {
  void loadPrototypes();
});
</script>

<template>
  <div
    data-testid="prototypes-page"
    class="prototypes-grid flex h-dvh max-w-full min-w-0 flex-col overflow-hidden bg-background"
  >
    <header class="shrink-0 border-b border-border bg-card pt-safe">
      <div class="mx-auto flex w-full max-w-4xl min-w-0 items-center gap-2 px-3 py-2 md:px-6">
        <Button
          variant="ghost"
          size="icon"
          class="shrink-0 rounded-[4px] transition-colors duration-150"
          aria-label="Volver"
          @click="goHome"
        >
          <ArrowLeft class="h-5 w-5" />
        </Button>
        <div class="min-w-0 flex-1">
          <p class="label-caps truncate text-muted-foreground">WORKSPACE // PROTOTYPES</p>
          <h1 class="headline-md truncate">Prototipos</h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0 rounded-[4px] shadow-none transition-colors duration-150"
          :disabled="isLoading"
          aria-label="Refrescar prototipos"
          @click="loadPrototypes"
        >
          <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isLoading }" />
          <span class="hidden sm:inline">Refrescar</span>
        </Button>
      </div>
    </header>

    <ScrollArea class="min-h-0 min-w-0 flex-1">
      <div class="mx-auto w-full max-w-4xl min-w-0 p-4 pb-safe md:p-6">
        <div
          v-if="isLoading"
          data-testid="prototypes-loading"
          class="flex flex-col items-center justify-center gap-3 rounded-[4px] border border-border bg-card py-16 text-muted-foreground"
        >
          <Loader2 class="h-6 w-6 animate-spin text-primary" />
          <p class="mono-ui">Cargando prototipos...</p>
        </div>

        <div
          v-else-if="error"
          data-testid="prototypes-error"
          role="alert"
          class="flex flex-col gap-3 rounded-[4px] border border-destructive/30 bg-destructive/10 p-4"
        >
          <p class="body-sm font-medium text-destructive">{{ error }}</p>
          <div>
            <Button
              variant="outline"
              size="sm"
              class="rounded-[4px] shadow-none transition-colors duration-150"
              @click="loadPrototypes"
            >
              <RefreshCw class="h-4 w-4" />
              Reintentar
            </Button>
          </div>
        </div>

        <div
          v-else-if="prototypes.length === 0"
          data-testid="prototypes-empty"
          class="flex flex-col items-center justify-center gap-3 rounded-[4px] border border-dashed border-border bg-card px-6 py-14 text-center"
        >
          <Boxes class="h-8 w-8 text-muted-foreground/60" />
          <p class="headline-md">Aún no hay prototipos</p>
          <p class="body-sm text-muted-foreground">Pide un prototipo en el chat y aparecerá aquí</p>
        </div>

        <div v-else class="flex min-w-0 flex-col gap-4">
          <p class="label-caps text-muted-foreground tabular-nums">
            REGISTRO // {{ prototypes.length }}
            {{ prototypes.length === 1 ? 'PROTOTIPO' : 'PROTOTIPOS' }}
          </p>

          <article
            v-for="proto in prototypes"
            :key="proto.slug"
            :data-testid="`prototype-card-${proto.slug}`"
            class="min-w-0 overflow-hidden rounded-[4px] border border-border bg-card transition-colors duration-150"
          >
            <div
              class="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3 md:px-5"
            >
              <div class="min-w-0 flex-1">
                <h2 class="headline-md min-w-0 text-lg break-words">{{ proto.title }}</h2>
                <p class="mt-1 font-mono text-xs break-all text-muted-foreground">
                  {{ proto.slug }}
                </p>
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                <Badge
                  v-if="proto.protected === true"
                  data-testid="prototype-pin-badge"
                  variant="outline"
                  class="rounded-[4px] border-foreground/25 bg-muted/60 font-mono text-[11px] tracking-[0.08em] text-foreground"
                >
                  <Lock class="h-3 w-3" />
                  PROTEGIDO
                </Badge>
                <Badge
                  variant="outline"
                  class="rounded-[4px] border-border font-mono text-[11px] tabular-nums"
                >
                  {{ proto.fileCount }} {{ proto.fileCount === 1 ? 'archivo' : 'archivos' }}
                </Badge>
              </div>
            </div>

            <div class="flex min-w-0 flex-col gap-3 px-4 py-4 md:px-5">
              <p v-if="proto.description" class="body-sm break-words text-foreground/90">
                {{ proto.description }}
              </p>

              <div
                class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
              >
                <span class="font-mono tabular-nums">
                  Actualizado {{ formatDate(proto.updatedAt) }}
                </span>
                <NuxtLink
                  v-if="proto.sessionId"
                  :to="`/chat/${proto.sessionId}`"
                  data-testid="prototype-session-link"
                  class="inline-flex items-center gap-1 rounded-[4px] font-mono text-[11px] text-primary transition-colors duration-150 hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <MessageSquare class="h-3 w-3" />
                  Ver chat
                </NuxtLink>
              </div>

              <div
                v-if="actionErrors[proto.slug]"
                role="alert"
                class="rounded-[4px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {{ actionErrors[proto.slug] }}
              </div>

              <div
                v-if="actionNotices[proto.slug]"
                role="status"
                class="rounded-[4px] border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-foreground"
              >
                {{ actionNotices[proto.slug] }}
              </div>

              <div
                v-if="previewFallbackSlug === proto.slug"
                role="status"
                class="rounded-[4px] border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground"
              >
                Ventana bloqueada por el navegador. Usa el enlace directo actualizado.
              </div>

              <div class="flex min-w-0 flex-wrap gap-2">
                <Button
                  size="sm"
                  class="rounded-[4px] shadow-none transition-colors duration-150"
                  :disabled="isBusy(proto.slug)"
                  @click="openPreview(proto)"
                >
                  <Loader2 v-if="isPreviewLoading(proto.slug)" class="h-4 w-4 animate-spin" />
                  <ExternalLink v-else class="h-4 w-4" />
                  Abrir preview
                </Button>

                <Button
                  data-testid="open-inspect-button"
                  variant="outline"
                  size="sm"
                  class="rounded-[4px] shadow-none transition-colors duration-150"
                  :disabled="isBusy(proto.slug)"
                  @click="openInspect(proto)"
                >
                  <Loader2 v-if="isInspectLoading(proto.slug)" class="h-4 w-4 animate-spin" />
                  <Eye v-else class="h-4 w-4" />
                  Inspect
                </Button>

                <a
                  :href="proto.previewUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="preview-link"
                  class="inline-flex h-9 items-center justify-center gap-2 rounded-[4px] border border-input bg-background px-3 text-xs font-medium whitespace-nowrap transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <LinkIcon class="h-4 w-4" />
                  Enlace directo
                </a>

                <Button
                  data-testid="download-zip-button"
                  variant="outline"
                  size="sm"
                  class="rounded-[4px] shadow-none transition-colors duration-150"
                  :disabled="isBusy(proto.slug)"
                  @click="downloadZip(proto)"
                >
                  <Download class="h-4 w-4" />
                  Descargar ZIP
                </Button>

                <Button
                  data-testid="edit-with-navi-button"
                  variant="outline"
                  size="sm"
                  class="rounded-[4px] shadow-none transition-colors duration-150"
                  :disabled="isBusy(proto.slug)"
                  @click="editWithNavi(proto)"
                >
                  <Pencil class="h-4 w-4" />
                  Editar con Navi
                </Button>

                <Button
                  data-testid="pin-button"
                  variant="outline"
                  size="sm"
                  class="rounded-[4px] shadow-none transition-colors duration-150"
                  :disabled="isBusy(proto.slug)"
                  @click="togglePinPanel(proto.slug)"
                >
                  <Lock class="h-4 w-4" />
                  PIN
                </Button>

                <Button
                  variant="secondary"
                  size="sm"
                  class="rounded-[4px] shadow-none transition-colors duration-150"
                  :disabled="isBusy(proto.slug)"
                  @click="askPromote(proto.slug)"
                >
                  <Rocket class="h-4 w-4" />
                  Promover
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  class="rounded-[4px] text-destructive shadow-none transition-colors duration-150 hover:text-destructive"
                  :disabled="isBusy(proto.slug)"
                  @click="askDelete(proto.slug)"
                >
                  <Trash2 class="h-4 w-4" />
                  Borrar
                </Button>
              </div>

              <div
                v-if="pinPanelSlug === proto.slug"
                data-testid="pin-panel"
                class="flex min-w-0 flex-col gap-2 rounded-[4px] border border-border bg-background p-3"
              >
                <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <p class="label-caps text-muted-foreground">ACCESO // PIN</p>
                  <p v-if="proto.protected === true" class="label-caps text-primary">PROTEGIDO</p>
                </div>
                <div class="flex min-w-0 flex-col gap-2 sm:flex-row">
                  <input
                    v-model="pinValues[proto.slug]"
                    type="password"
                    inputmode="numeric"
                    autocomplete="new-password"
                    data-testid="pin-input"
                    placeholder="PIN (4-32 caracteres sin espacios)"
                    class="h-9 min-w-0 flex-1 rounded-[4px] border border-input bg-card px-3 font-mono text-sm tabular-nums transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                    @keyup.enter="savePin(proto)"
                  />
                  <div class="flex shrink-0 flex-wrap gap-2">
                    <Button
                      data-testid="pin-save-button"
                      size="sm"
                      class="rounded-[4px] shadow-none transition-colors duration-150"
                      :disabled="isBusy(proto.slug)"
                      @click="savePin(proto)"
                    >
                      Guardar PIN
                    </Button>
                    <Button
                      v-if="proto.protected === true"
                      data-testid="pin-clear-button"
                      variant="outline"
                      size="sm"
                      class="rounded-[4px] shadow-none transition-colors duration-150"
                      :disabled="isBusy(proto.slug)"
                      @click="clearPin(proto)"
                    >
                      Quitar PIN
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      class="rounded-[4px] transition-colors duration-150"
                      :disabled="isBusy(proto.slug)"
                      @click="closePinPanel(proto.slug)"
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
                <p
                  v-if="pinErrors[proto.slug]"
                  data-testid="pin-error"
                  role="alert"
                  class="text-xs font-medium text-destructive"
                >
                  {{ pinErrors[proto.slug] }}
                </p>
              </div>

              <div
                v-if="confirmPromoteSlug === proto.slug"
                data-testid="confirm-promote"
                class="flex flex-col gap-2 rounded-[4px] border border-border bg-background p-3"
              >
                <p class="body-sm">
                  ¿Promover
                  <span class="font-mono text-xs">{{ proto.slug }}</span>
                  a proyecto?
                </p>
                <div class="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    class="rounded-[4px] shadow-none transition-colors duration-150"
                    :disabled="isBusy(proto.slug)"
                    @click="confirmPromote(proto.slug)"
                  >
                    Confirmar
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="rounded-[4px] transition-colors duration-150"
                    :disabled="isBusy(proto.slug)"
                    @click="cancelConfirm"
                  >
                    Cancelar
                  </Button>
                </div>
              </div>

              <div
                v-if="confirmDeleteSlug === proto.slug"
                data-testid="confirm-delete"
                class="flex flex-col gap-2 rounded-[4px] border border-destructive/30 bg-destructive/5 p-3"
              >
                <p class="body-sm">
                  ¿Borrar
                  <span class="font-mono text-xs">{{ proto.slug }}</span>
                  ? Esta acción no se puede deshacer.
                </p>
                <div class="flex flex-wrap gap-2">
                  <Button
                    variant="destructive"
                    size="sm"
                    class="rounded-[4px] shadow-none transition-colors duration-150"
                    :disabled="isBusy(proto.slug)"
                    @click="confirmDelete(proto.slug)"
                  >
                    Confirmar
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="rounded-[4px] transition-colors duration-150"
                    :disabled="isBusy(proto.slug)"
                    @click="cancelConfirm"
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </ScrollArea>
  </div>
</template>

<style scoped>
.prototypes-grid {
  background-image:
    linear-gradient(
      to right,
      color-mix(in srgb, var(--border) 35%, transparent) 1px,
      transparent 1px
    ),
    linear-gradient(
      to bottom,
      color-mix(in srgb, var(--border) 35%, transparent) 1px,
      transparent 1px
    );
  background-size: 96px 96px;
}
</style>
