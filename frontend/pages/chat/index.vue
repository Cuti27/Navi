<script setup lang="ts">
import { ArrowLeft, Loader2, RefreshCw } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';

const route = useRoute();
const router = useRouter();
const api = useNaviApi();

const isCreating = ref(false);
const error = ref('');

const draft = computed(() => {
  const value = route.query.draft;
  return typeof value === 'string' ? value : '';
});

const slug = computed(() => {
  const value = route.query.slug;
  return typeof value === 'string' ? value : '';
});

function getStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as {
    statusCode?: number;
    status?: number;
    response?: { status?: number };
  };
  return candidate.statusCode ?? candidate.status ?? candidate.response?.status;
}

async function createConversation() {
  if (isCreating.value) return;
  isCreating.value = true;
  error.value = '';
  try {
    let targetSessionId: string | undefined;
    if (slug.value) {
      if (typeof api.ensurePrototypeSession === 'function') {
        try {
          const ensured = await api.ensurePrototypeSession(slug.value);
          if (ensured && typeof ensured.sessionId === 'string' && ensured.sessionId) {
            targetSessionId = ensured.sessionId;
          }
        } catch (err) {
          if (getStatusCode(err) !== 404) throw err;
        }
      }
      if (!targetSessionId) {
        const session = await api.createSession(`Prototipo: ${slug.value}`);
        targetSessionId = session.id;
      }
    } else {
      const session = await api.createSession(undefined);
      targetSessionId = session.id;
    }
    await router.replace({
      path: `/chat/${targetSessionId}`,
      query: draft.value ? { draft: draft.value } : {},
    });
  } catch (err) {
    console.error(err);
    error.value = 'No se pudo crear la conversación. Inténtalo de nuevo.';
  } finally {
    isCreating.value = false;
  }
}

function goHome() {
  router.push('/');
}

onMounted(() => {
  void createConversation();
});
</script>

<template>
  <div
    data-testid="chat-index-page"
    class="blueprint-grid flex h-dvh max-w-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
  >
    <header class="shrink-0 border-b border-border bg-card pt-safe">
      <div class="mx-auto flex w-full max-w-3xl min-w-0 items-center gap-2 px-3 py-2 md:px-6">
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
          <p class="label-caps truncate text-muted-foreground">NAVI // CHAT</p>
          <h1 class="headline-md truncate">Nueva conversación</h1>
        </div>
      </div>
    </header>

    <main class="flex min-h-0 min-w-0 flex-1 items-center justify-center p-4 pb-safe md:p-6">
      <section class="tech-panel w-full max-w-md min-w-0 p-5">
        <div
          v-if="error"
          data-testid="chat-index-error"
          role="alert"
          class="flex min-w-0 flex-col gap-3"
        >
          <p class="label-caps text-destructive">ERROR // SESIÓN</p>
          <p class="body-sm break-words text-destructive">{{ error }}</p>
          <div class="flex min-w-0 flex-wrap gap-2">
            <Button
              data-testid="chat-index-retry"
              size="sm"
              class="rounded-[4px] shadow-none transition-colors duration-150"
              :disabled="isCreating"
              @click="createConversation"
            >
              <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isCreating }" />
              Reintentar
            </Button>
            <Button
              data-testid="chat-index-back"
              variant="outline"
              size="sm"
              class="rounded-[4px] shadow-none transition-colors duration-150"
              @click="goHome"
            >
              Volver
            </Button>
          </div>
        </div>

        <div
          v-else
          data-testid="chat-index-loading"
          class="flex min-w-0 flex-col items-center justify-center gap-3 py-6 text-center text-muted-foreground"
        >
          <Loader2 class="h-6 w-6 animate-spin text-primary" />
          <p class="mono-ui">Creando conversación...</p>
        </div>
      </section>
    </main>
  </div>
</template>
