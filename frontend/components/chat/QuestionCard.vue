<script setup lang="ts">
import type { UserQuestion } from '~/lib/types';

const props = defineProps<{
  question: UserQuestion;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  answer: [payload: { selectedOptionId?: string; answerText?: string }];
  dismiss: [];
}>();

const selectedOptionId = ref<string | null>(props.question.selectedOptionId ?? null);
const answerText = ref('');

watch(
  () => props.question.id,
  () => {
    selectedOptionId.value = props.question.selectedOptionId ?? null;
    answerText.value = '';
  },
);

const canAnswer = computed(() => {
  if (props.disabled) return false;
  if (props.question.requiresTap && !selectedOptionId.value) return false;
  if (props.question.allowFreeText === false && !selectedOptionId.value) return false;
  const hasText = answerText.value.trim().length > 0;
  return Boolean(selectedOptionId.value) || hasText;
});

function selectOption(optionId: string) {
  if (props.disabled) return;
  selectedOptionId.value = optionId;
}

function submitAnswer() {
  if (!canAnswer.value) return;
  const payload: { selectedOptionId?: string; answerText?: string } = {};
  if (selectedOptionId.value) payload.selectedOptionId = selectedOptionId.value;
  if (props.question.allowFreeText !== false && answerText.value.trim()) {
    payload.answerText = answerText.value.trim();
  }
  emit('answer', payload);
}
</script>

<template>
  <div
    data-testid="question-card"
    class="tech-panel flex w-full min-w-0 flex-col gap-3 p-3 transition-colors duration-150"
  >
    <div class="flex min-w-0 flex-col gap-1">
      <p class="label-caps text-primary">PREGUNTA // ASK_USER</p>
      <h3 class="text-sm font-semibold text-foreground break-words">{{ question.title }}</h3>
      <p class="body-sm text-muted-foreground break-words">{{ question.prompt }}</p>
    </div>

    <div v-if="question.options.length > 0" class="flex min-w-0 flex-col gap-2">
      <button
        v-for="option in question.options"
        :key="option.id"
        type="button"
        data-testid="question-option"
        :disabled="props.disabled"
        :aria-pressed="selectedOptionId === option.id"
        :class="[
          'flex w-full min-w-0 flex-col gap-0.5 rounded-[4px] border px-3 py-2 text-left transition-colors duration-150 disabled:opacity-50',
          selectedOptionId === option.id
            ? 'border-primary bg-primary/10'
            : 'border-border bg-background hover:bg-accent',
        ]"
        @click="selectOption(option.id)"
      >
        <span class="flex min-w-0 items-center gap-2">
          <span class="min-w-0 flex-1 text-sm font-medium text-foreground break-words">
            {{ option.label }}
          </span>
          <span
            v-if="option.id === question.recommendedOptionId"
            class="label-caps shrink-0 rounded-[4px] border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-primary"
          >
            RECOMENDADA
          </span>
        </span>
        <span v-if="option.description" class="body-sm text-muted-foreground break-words">
          {{ option.description }}
        </span>
      </button>
    </div>

    <textarea
      v-if="question.allowFreeText !== false"
      v-model="answerText"
      data-testid="question-free-text"
      rows="2"
      placeholder="Escribe tu respuesta..."
      class="min-h-[44px] w-full min-w-0 resize-none rounded-[4px] border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      :disabled="props.disabled"
    />

    <div class="flex flex-wrap items-center justify-end gap-2">
      <button
        type="button"
        data-testid="question-dismiss-button"
        class="inline-flex min-h-[36px] items-center justify-center rounded-[4px] border border-border bg-background px-3 font-mono text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground disabled:opacity-50"
        :disabled="props.disabled"
        @click="emit('dismiss')"
      >
        Descartar
      </button>
      <button
        type="button"
        data-testid="question-answer-button"
        class="inline-flex min-h-[36px] items-center justify-center rounded-[4px] border border-primary bg-primary px-3 font-mono text-xs text-primary-foreground transition-colors duration-150 hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        :disabled="!canAnswer"
        @click="submitAnswer"
      >
        Responder
      </button>
    </div>
  </div>
</template>
