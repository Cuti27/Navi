<script setup lang="ts">
import { ArrowLeft, Check, Inbox, Loader2, RefreshCw, X } from 'lucide-vue-next';
import { Button, buttonVariants } from '@/components/ui/button';
import type { ForYouApproval, ForYouQuestion, ForYouResponse, Session } from '~/lib/types';

const api = useNaviApi();

function emptyForYou(): ForYouResponse {
  return {
    approvals: [],
    questions: [],
    unreadSessions: [],
    counts: { approvals: 0, questions: 0, unreadSessions: 0, total: 0 },
  };
}

const data = ref<ForYouResponse>(emptyForYou());
const isLoading = ref(true);
const isRefreshing = ref(false);
const hasLoaded = ref(false);
const error = ref('');

const approvalPending = ref<Record<string, 'approve' | 'reject' | null>>({});
const approvalErrors = ref<Record<string, string>>({});
const questionPending = ref<Record<string, 'answer' | 'dismiss' | null>>({});
const questionErrors = ref<Record<string, string>>({});
const selectedOptions = ref<Record<string, string>>({});
const freeTexts = ref<Record<string, string>>({});
const unreadPending = ref<Record<string, boolean>>({});
const unreadErrors = ref<Record<string, string>>({});

const approvals = computed(() => data.value.approvals ?? []);
const questions = computed(() => data.value.questions ?? []);
const unreadSessions = computed(() => data.value.unreadSessions ?? []);

const counts = computed(() => {
  const approvalCount = approvals.value.length;
  const questionCount = questions.value.length;
  const unreadCount = unreadSessions.value.length;
  return {
    approvals: approvalCount,
    questions: questionCount,
    unreadSessions: unreadCount,
    total: approvalCount + questionCount + unreadCount,
  };
});

const isEmpty = computed(
  () => hasLoaded.value && !isLoading.value && !error.value && counts.value.total === 0,
);

async function loadForYou() {
  const firstLoad = !hasLoaded.value;
  if (firstLoad) {
    isLoading.value = true;
  } else {
    isRefreshing.value = true;
  }
  error.value = '';
  try {
    const response = await api.getForYou?.();
    if (response) {
      data.value = {
        approvals: Array.isArray(response.approvals) ? response.approvals : [],
        questions: Array.isArray(response.questions) ? response.questions : [],
        unreadSessions: Array.isArray(response.unreadSessions) ? response.unreadSessions : [],
        counts: response.counts ?? emptyForYou().counts,
      };
    } else {
      data.value = emptyForYou();
    }
    hasLoaded.value = true;
  } catch (err) {
    console.error(err);
    error.value = 'No se pudo cargar la bandeja. Inténtalo de nuevo.';
  } finally {
    isLoading.value = false;
    isRefreshing.value = false;
  }
}

function summarizeInput(input: unknown): string {
  if (input == null) return '—';
  if (typeof input === 'string') return input;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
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

function clearApprovalError(id: string) {
  if (!(id in approvalErrors.value)) return;
  const next = { ...approvalErrors.value };
  delete next[id];
  approvalErrors.value = next;
}

async function decideApproval(approval: ForYouApproval, approved: boolean) {
  if (approvalPending.value[approval.id]) return;
  clearApprovalError(approval.id);
  approvalPending.value = {
    ...approvalPending.value,
    [approval.id]: approved ? 'approve' : 'reject',
  };
  try {
    if (!api.submitApprovals) {
      throw new Error('submitApprovals no está disponible');
    }
    const response = await api.submitApprovals({
      sessionId: approval.sessionId,
      responses: [{ approvalId: approval.id, approved }],
    });
    if (response?.body && typeof response.body.cancel === 'function') {
      await response.body.cancel().catch(() => undefined);
    } else if (response && typeof response.text === 'function') {
      await response.text().catch(() => '');
    }
    await loadForYou();
  } catch (err) {
    console.error(err);
    approvalErrors.value = {
      ...approvalErrors.value,
      [approval.id]: approved
        ? 'No se pudo aprobar la acción. Inténtalo de nuevo.'
        : 'No se pudo rechazar la acción. Inténtalo de nuevo.',
    };
  } finally {
    approvalPending.value = { ...approvalPending.value, [approval.id]: null };
  }
}

function selectOption(questionId: string, optionId: string) {
  selectedOptions.value = { ...selectedOptions.value, [questionId]: optionId };
}

function updateFreeText(questionId: string, event: Event) {
  const target = event.target as HTMLInputElement;
  freeTexts.value = { ...freeTexts.value, [questionId]: target.value };
}

function canSubmitQuestion(question: ForYouQuestion): boolean {
  if (questionPending.value[question.id]) return false;
  const selected = selectedOptions.value[question.id] ?? '';
  const freeText = (freeTexts.value[question.id] ?? '').trim();
  if (question.requiresTap) return Boolean(selected);
  if (!question.allowFreeText) return Boolean(selected);
  return Boolean(selected) || freeText.length > 0;
}

function clearQuestionError(id: string) {
  if (!(id in questionErrors.value)) return;
  const next = { ...questionErrors.value };
  delete next[id];
  questionErrors.value = next;
}

function removeQuestion(questionId: string) {
  data.value = {
    ...data.value,
    questions: (data.value.questions ?? []).filter((item) => item.id !== questionId),
  };
  const nextSelected = { ...selectedOptions.value };
  delete nextSelected[questionId];
  selectedOptions.value = nextSelected;
  const nextFreeText = { ...freeTexts.value };
  delete nextFreeText[questionId];
  freeTexts.value = nextFreeText;
}

async function answerQuestion(question: ForYouQuestion) {
  if (!canSubmitQuestion(question)) return;
  clearQuestionError(question.id);
  questionPending.value = { ...questionPending.value, [question.id]: 'answer' };
  try {
    if (!api.answerQuestion) {
      throw new Error('answerQuestion no está disponible');
    }
    const selectedOptionId = selectedOptions.value[question.id];
    const freeText = (freeTexts.value[question.id] ?? '').trim();
    const body: { selectedOptionId?: string; answerText?: string } = {};
    if (selectedOptionId) body.selectedOptionId = selectedOptionId;
    if (question.allowFreeText && freeText.length > 0) body.answerText = freeText;
    await api.answerQuestion(question.id, body);
    removeQuestion(question.id);
  } catch (err) {
    console.error(err);
    questionErrors.value = {
      ...questionErrors.value,
      [question.id]: 'No se pudo responder la pregunta. Inténtalo de nuevo.',
    };
  } finally {
    questionPending.value = { ...questionPending.value, [question.id]: null };
  }
}

async function dismissQuestion(question: ForYouQuestion) {
  if (questionPending.value[question.id]) return;
  clearQuestionError(question.id);
  questionPending.value = { ...questionPending.value, [question.id]: 'dismiss' };
  try {
    if (!api.dismissQuestion) {
      throw new Error('dismissQuestion no está disponible');
    }
    await api.dismissQuestion(question.id);
    removeQuestion(question.id);
  } catch (err) {
    console.error(err);
    questionErrors.value = {
      ...questionErrors.value,
      [question.id]: 'No se pudo descartar la pregunta. Inténtalo de nuevo.',
    };
  } finally {
    questionPending.value = { ...questionPending.value, [question.id]: null };
  }
}

async function markRead(session: Session) {
  if (unreadPending.value[session.id]) return;
  if (unreadErrors.value[session.id]) {
    const next = { ...unreadErrors.value };
    delete next[session.id];
    unreadErrors.value = next;
  }
  unreadPending.value = { ...unreadPending.value, [session.id]: true };
  try {
    await api.markSessionRead?.(session.id);
    data.value = {
      ...data.value,
      unreadSessions: (data.value.unreadSessions ?? []).filter((item) => item.id !== session.id),
    };
  } catch (err) {
    console.error(err);
    unreadErrors.value = {
      ...unreadErrors.value,
      [session.id]: 'No se pudo marcar como leído. Inténtalo de nuevo.',
    };
  } finally {
    unreadPending.value = { ...unreadPending.value, [session.id]: false };
  }
}

onMounted(() => {
  void loadForYou();
});
</script>

<template>
  <div class="blueprint-grid min-h-dvh w-full min-w-0 overflow-x-hidden">
    <div
      class="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 px-4 py-5 pb-safe sm:px-6 sm:py-8"
    >
      <header class="flex min-w-0 flex-col gap-3">
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span class="label-caps text-muted-foreground">INBOX // FOR YOU</span>
          <div class="flex shrink-0 items-center gap-2">
            <NuxtLink
              to="/"
              data-testid="for-you-back"
              aria-label="Volver"
              :class="buttonVariants({ variant: 'outline', size: 'sm' })"
              class="h-9 px-2.5"
            >
              <ArrowLeft class="h-4 w-4" />
              <span class="hidden sm:inline">Volver</span>
            </NuxtLink>
            <Button
              variant="outline"
              size="sm"
              data-testid="for-you-refresh"
              :disabled="isLoading || isRefreshing"
              class="h-9 px-2.5"
              @click="loadForYou"
            >
              <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isRefreshing }" />
              <span class="hidden sm:inline">Refrescar</span>
            </Button>
          </div>
        </div>

        <div class="flex min-w-0 flex-col gap-3">
          <h1 class="headline-lg-mobile sm:headline-lg">Para ti</h1>
          <div data-testid="for-you-counters" class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div class="tech-panel flex min-w-0 flex-col gap-0.5 px-3 py-2">
              <span class="label-caps text-muted-foreground">Total</span>
              <span
                data-testid="for-you-count-total"
                class="font-mono text-lg font-semibold tabular-nums text-foreground"
                >{{ counts.total }}</span
              >
            </div>
            <div class="tech-panel flex min-w-0 flex-col gap-0.5 px-3 py-2">
              <span class="label-caps text-muted-foreground">Aprobaciones</span>
              <span
                data-testid="for-you-count-approvals"
                class="font-mono text-lg font-semibold tabular-nums text-foreground"
                >{{ counts.approvals }}</span
              >
            </div>
            <div class="tech-panel flex min-w-0 flex-col gap-0.5 px-3 py-2">
              <span class="label-caps text-muted-foreground">Preguntas</span>
              <span
                data-testid="for-you-count-questions"
                class="font-mono text-lg font-semibold tabular-nums text-foreground"
                >{{ counts.questions }}</span
              >
            </div>
            <div class="tech-panel flex min-w-0 flex-col gap-0.5 px-3 py-2">
              <span class="label-caps text-muted-foreground">Sin leer</span>
              <span
                data-testid="for-you-count-unread"
                class="font-mono text-lg font-semibold tabular-nums text-foreground"
                >{{ counts.unreadSessions }}</span
              >
            </div>
          </div>
        </div>
      </header>

      <div
        v-if="isLoading"
        data-testid="for-you-loading"
        class="tech-panel flex items-center justify-center gap-2 px-4 py-10 text-sm text-muted-foreground"
      >
        <Loader2 class="h-4 w-4 animate-spin" />
        <span>Cargando bandeja...</span>
      </div>

      <div
        v-else-if="error && !hasLoaded"
        data-testid="for-you-error"
        class="tech-panel flex flex-col items-start gap-3 border-destructive/40 p-4"
      >
        <p class="text-sm text-destructive">{{ error }}</p>
        <Button size="sm" data-testid="for-you-retry" @click="loadForYou">Reintentar</Button>
      </div>

      <template v-else>
        <div
          v-if="error"
          data-testid="for-you-inline-error"
          class="rounded-[4px] border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {{ error }}
        </div>

        <section
          v-if="isEmpty"
          data-testid="for-you-empty"
          class="tech-panel flex flex-col items-center gap-2 px-4 py-10 text-center"
        >
          <Inbox class="h-6 w-6 text-primary" />
          <p class="text-sm font-medium text-foreground">Todo al día</p>
          <p class="text-xs text-muted-foreground">
            No tienes aprobaciones pendientes, preguntas abiertas ni sesiones sin leer.
          </p>
        </section>

        <template v-else>
          <section class="flex min-w-0 flex-col gap-2" data-testid="for-you-approvals-section">
            <div class="flex min-w-0 items-center justify-between gap-2">
              <h2 class="label-caps text-muted-foreground">Aprobaciones pendientes</h2>
              <span class="font-mono text-xs tabular-nums text-muted-foreground">{{
                counts.approvals
              }}</span>
            </div>

            <p
              v-if="approvals.length === 0"
              class="tech-panel px-3 py-3 text-sm text-muted-foreground"
            >
              Sin aprobaciones pendientes.
            </p>

            <article
              v-for="approval in approvals"
              :key="approval.id"
              :data-testid="`approval-card-${approval.id}`"
              class="tech-panel flex min-w-0 flex-col gap-2 p-4"
            >
              <div class="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="label-caps break-words text-primary">{{ approval.toolName }}</p>
                  <h3 class="mt-1 break-words text-sm font-medium text-foreground">
                    {{ approval.sessionTitle || 'Sesión sin título' }}
                  </h3>
                </div>
                <NuxtLink
                  :to="`/chat/${approval.sessionId}`"
                  :data-testid="`approval-link-${approval.id}`"
                  class="shrink-0 font-mono text-xs text-primary underline underline-offset-2"
                >
                  Abrir chat
                </NuxtLink>
              </div>

              <p v-if="approval.description" class="break-words text-sm text-foreground">
                {{ approval.description }}
              </p>

              <pre
                class="max-h-32 max-w-full overflow-auto whitespace-pre-wrap break-all rounded-[4px] border border-border bg-background p-2 font-mono text-[11px] text-muted-foreground"
                >{{ summarizeInput(approval.input) }}</pre>

              <p
                v-if="approvalErrors[approval.id]"
                :data-testid="`approval-error-${approval.id}`"
                class="break-words text-xs text-destructive"
              >
                {{ approvalErrors[approval.id] }}
              </p>

              <div class="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  :data-testid="`approve-button-${approval.id}`"
                  :disabled="Boolean(approvalPending[approval.id])"
                  @click="decideApproval(approval, true)"
                >
                  <Loader2
                    v-if="approvalPending[approval.id] === 'approve'"
                    class="h-4 w-4 animate-spin"
                  />
                  <Check v-else class="h-4 w-4" />
                  Aprobar
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  :data-testid="`reject-button-${approval.id}`"
                  :disabled="Boolean(approvalPending[approval.id])"
                  @click="decideApproval(approval, false)"
                >
                  <Loader2
                    v-if="approvalPending[approval.id] === 'reject'"
                    class="h-4 w-4 animate-spin"
                  />
                  <X v-else class="h-4 w-4" />
                  Rechazar
                </Button>
              </div>
            </article>
          </section>

          <section class="flex min-w-0 flex-col gap-2" data-testid="for-you-questions-section">
            <div class="flex min-w-0 items-center justify-between gap-2">
              <h2 class="label-caps text-muted-foreground">Preguntas abiertas</h2>
              <span class="font-mono text-xs tabular-nums text-muted-foreground">{{
                counts.questions
              }}</span>
            </div>

            <p
              v-if="questions.length === 0"
              class="tech-panel px-3 py-3 text-sm text-muted-foreground"
            >
              Sin preguntas abiertas.
            </p>

            <article
              v-for="question in questions"
              :key="question.id"
              :data-testid="`question-card-${question.id}`"
              class="tech-panel flex min-w-0 flex-col gap-3 p-4"
            >
              <div class="flex min-w-0 flex-col gap-1">
                <p class="label-caps break-words text-muted-foreground">
                  {{ question.sessionTitle || 'Sesión sin título' }}
                </p>
                <h3 class="break-words text-base font-medium text-foreground">
                  {{ question.title }}
                </h3>
                <p class="break-words text-sm text-muted-foreground">{{ question.prompt }}</p>
              </div>

              <div class="flex min-w-0 flex-col gap-1.5">
                <button
                  v-for="option in question.options"
                  :key="option.id"
                  type="button"
                  :data-testid="`question-option-${question.id}-${option.id}`"
                  :aria-pressed="selectedOptions[question.id] === option.id"
                  class="flex w-full min-w-0 items-start justify-between gap-2 rounded-[4px] border px-3 py-2 text-left transition-colors duration-150"
                  :class="
                    selectedOptions[question.id] === option.id
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-background hover:bg-accent/60'
                  "
                  @click="selectOption(question.id, option.id)"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block break-words text-sm font-medium text-foreground">{{
                      option.label
                    }}</span>
                    <span
                      v-if="option.description"
                      class="block break-words text-xs text-muted-foreground"
                      >{{ option.description }}</span
                    >
                  </span>
                  <span
                    v-if="option.id === question.recommendedOptionId"
                    :data-testid="`question-recommended-${question.id}`"
                    class="label-caps shrink-0 rounded-[4px] border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[9px] text-primary"
                    >RECOMENDADA</span
                  >
                </button>
              </div>

              <div v-if="question.allowFreeText" class="flex min-w-0 flex-col gap-1">
                <label
                  :for="`question-freetext-${question.id}`"
                  class="label-caps text-muted-foreground"
                  >Respuesta libre (opcional)</label
                >
                <input
                  :id="`question-freetext-${question.id}`"
                  :data-testid="`question-freetext-${question.id}`"
                  :value="freeTexts[question.id] ?? ''"
                  type="text"
                  autocomplete="off"
                  class="h-10 w-full min-w-0 rounded-[4px] border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  @input="updateFreeText(question.id, $event)"
                />
              </div>

              <p v-if="question.requiresTap" class="font-mono text-[11px] text-muted-foreground">
                Selecciona una opción para responder.
              </p>
              <p
                v-else-if="!question.allowFreeText"
                class="font-mono text-[11px] text-muted-foreground"
              >
                Elige una de las opciones disponibles.
              </p>

              <p
                v-if="questionErrors[question.id]"
                :data-testid="`question-error-${question.id}`"
                class="break-words text-xs text-destructive"
              >
                {{ questionErrors[question.id] }}
              </p>

              <div class="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  :data-testid="`question-answer-${question.id}`"
                  :disabled="!canSubmitQuestion(question)"
                  @click="answerQuestion(question)"
                >
                  <Loader2
                    v-if="questionPending[question.id] === 'answer'"
                    class="h-4 w-4 animate-spin"
                  />
                  Responder
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  :data-testid="`question-dismiss-${question.id}`"
                  :disabled="Boolean(questionPending[question.id])"
                  @click="dismissQuestion(question)"
                >
                  <Loader2
                    v-if="questionPending[question.id] === 'dismiss'"
                    class="h-4 w-4 animate-spin"
                  />
                  Descartar
                </Button>
              </div>
            </article>
          </section>

          <section class="flex min-w-0 flex-col gap-2" data-testid="for-you-unread-section">
            <div class="flex min-w-0 items-center justify-between gap-2">
              <h2 class="label-caps text-muted-foreground">Terminado sin leer</h2>
              <span class="font-mono text-xs tabular-nums text-muted-foreground">{{
                counts.unreadSessions
              }}</span>
            </div>

            <p
              v-if="unreadSessions.length === 0"
              class="tech-panel px-3 py-3 text-sm text-muted-foreground"
            >
              Sin sesiones pendientes de leer.
            </p>

            <article
              v-for="session in unreadSessions"
              :key="session.id"
              :data-testid="`unread-card-${session.id}`"
              class="tech-panel flex min-w-0 flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="flex min-w-0 flex-col gap-0.5">
                <h3 class="break-words text-sm font-medium text-foreground">
                  {{ session.title }}
                </h3>
                <p class="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {{ formatDate(session.lastAssistantMessageAt ?? session.updatedAt) }}
                </p>
                <p
                  v-if="unreadErrors[session.id]"
                  :data-testid="`unread-error-${session.id}`"
                  class="break-words text-xs text-destructive"
                >
                  {{ unreadErrors[session.id] }}
                </p>
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-2">
                <NuxtLink
                  :to="`/chat/${session.id}`"
                  :data-testid="`unread-open-${session.id}`"
                  :class="buttonVariants({ variant: 'outline', size: 'sm' })"
                >
                  Abrir
                </NuxtLink>
                <Button
                  size="sm"
                  :data-testid="`mark-read-${session.id}`"
                  :disabled="Boolean(unreadPending[session.id])"
                  @click="markRead(session)"
                >
                  <Loader2 v-if="unreadPending[session.id]" class="h-4 w-4 animate-spin" />
                  Marcar leído
                </Button>
              </div>
            </article>
          </section>
        </template>
      </template>
    </div>
  </div>
</template>
