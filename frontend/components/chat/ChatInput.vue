<script setup lang="ts">
import { ImagePlus, Loader2, Mic, Send, Square } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { blobToWav16k } from '~/lib/audio';
import { compressImageFile } from '~/lib/image';
import type { SkillSummary, UploadedFile } from '~/lib/types';

const MAX_IMAGES = 5;

interface PendingImage {
  id: string;
  file: File;
  previewUrl: string;
}

const text = defineModel<string>({ default: '' });

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    isStreaming?: boolean;
    acceptsRawAudio?: boolean;
    sessionId?: string;
    skills?: SkillSummary[];
    allowMidRunInput?: boolean;
  }>(),
  {
    skills: () => [],
    allowMidRunInput: false,
  },
);

const emit = defineEmits<{
  send: [];
  'send-with-attachments': [payload: { text: string; attachments: UploadedFile[] }];
  stop: [];
  queue: [payload: { text: string; attachments: UploadedFile[] }];
  redirect: [payload: { text: string; attachments: UploadedFile[] }];
  transcribed: [text: string];
  transcribing: [transcribing: boolean];
  'transcribed-error': [message: string];
}>();

const api = useNaviApi();
const { isRecording, error, durationMs, start, stop } = useVoiceInput();
const isTranscribing = ref(false);
const isUploadingImages = ref(false);
const inlineError = ref<string | null>(null);
const pendingImages = ref<PendingImage[]>([]);
const fileInputEl = ref<HTMLInputElement | null>(null);
const selectedSlashIndex = ref(0);
const slashDismissed = ref(false);

const midRun = computed(() => Boolean(props.isStreaming && props.allowMidRunInput));
const inputDisabled = computed(() => Boolean(props.disabled) && !midRun.value);

const formattedDuration = computed(() => {
  const totalSeconds = Math.floor(durationMs.value / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
});

const canSend = computed(
  () =>
    !inputDisabled.value &&
    !isRecording.value &&
    !isTranscribing.value &&
    !isUploadingImages.value &&
    (text.value.trim().length > 0 || pendingImages.value.length > 0),
);

const canMidRunAction = computed(
  () =>
    !isRecording.value &&
    !isTranscribing.value &&
    !isUploadingImages.value &&
    (text.value.trim().length > 0 || pendingImages.value.length > 0),
);

const slashMatches = computed<SkillSummary[]>(() => {
  if (inputDisabled.value) return [];
  const value = text.value;
  if (!value.startsWith('/')) return [];
  if (/[\s\n]/.test(value)) return [];
  const query = value.slice(1).toLowerCase();
  return props.skills.filter((skill) => {
    const command = skill.command.toLowerCase();
    const name = skill.name.toLowerCase();
    return command.includes(query) || name.includes(query);
  });
});

const slashOpen = computed(
  () => !slashDismissed.value && slashMatches.value.length > 0 && !inputDisabled.value,
);

watch(
  () => text.value,
  () => {
    slashDismissed.value = false;
    selectedSlashIndex.value = 0;
  },
);

watch(
  () => slashMatches.value.length,
  (length) => {
    if (length === 0) {
      selectedSlashIndex.value = 0;
    } else if (selectedSlashIndex.value >= length) {
      selectedSlashIndex.value = length - 1;
    }
  },
);

watch(error, (message) => {
  if (message) {
    inlineError.value = message;
    emit('transcribed-error', message);
  }
});

function selectSkill(skill: SkillSummary) {
  text.value = `/${skill.command} `;
  slashDismissed.value = true;
  selectedSlashIndex.value = 0;
}

function extractImageFiles(files: FileList | File[] | null | undefined): File[] {
  if (!files) return [];
  return Array.from(files).filter((file) => file.type.startsWith('image/'));
}

function addImages(files: File[]) {
  if (inputDisabled.value) return;
  const images = files.filter((file) => file.type.startsWith('image/'));
  const remaining = MAX_IMAGES - pendingImages.value.length;
  if (images.length === 0 || remaining <= 0) return;

  for (const file of images.slice(0, remaining)) {
    pendingImages.value.push({
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
    });
  }
}

function removePendingImage(id: string) {
  const index = pendingImages.value.findIndex((image) => image.id === id);
  if (index === -1) return;
  const [removed] = pendingImages.value.splice(index, 1);
  if (removed) URL.revokeObjectURL(removed.previewUrl);
}

function clearPendingImages() {
  for (const image of pendingImages.value) {
    URL.revokeObjectURL(image.previewUrl);
  }
  pendingImages.value = [];
}

function attachmentsUnavailable() {
  return (
    inputDisabled.value ||
    (Boolean(props.isStreaming) && !props.allowMidRunInput) ||
    pendingImages.value.length >= MAX_IMAGES
  );
}

function openFilePicker() {
  if (attachmentsUnavailable()) return;
  fileInputEl.value?.click();
}

function handleFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  addImages(extractImageFiles(input.files));
  input.value = '';
}

function handlePaste(event: ClipboardEvent) {
  const collected: File[] = [];
  const items = event.clipboardData?.items;
  if (items) {
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) collected.push(file);
      }
    }
  }
  if (collected.length === 0) {
    collected.push(...extractImageFiles(event.clipboardData?.files));
  }
  if (collected.length > 0) {
    event.preventDefault();
    addImages(collected);
  }
}

function handleDrop(event: DragEvent) {
  const files = extractImageFiles(event.dataTransfer?.files);
  if (files.length > 0) addImages(files);
}

async function uploadPendingImages(): Promise<UploadedFile[] | null> {
  if (pendingImages.value.length === 0) return [];
  if (!props.sessionId) return null;

  isUploadingImages.value = true;
  inlineError.value = null;
  try {
    const sessionId = props.sessionId;
    const attachments: UploadedFile[] = await Promise.all(
      pendingImages.value.map(async (image) => {
        const compressed = await compressImageFile(image.file);
        return api.uploadFile(sessionId, compressed.blob, compressed.fileName);
      }),
    );
    clearPendingImages();
    return attachments;
  } catch (err) {
    inlineError.value = err instanceof Error ? err.message : 'No se pudieron subir las imágenes';
    return null;
  } finally {
    isUploadingImages.value = false;
  }
}

async function handleSend() {
  if (!canSend.value) return;

  if (pendingImages.value.length === 0) {
    emit('send');
    return;
  }

  const attachments = await uploadPendingImages();
  if (!attachments) return;
  emit('send-with-attachments', { text: text.value.trim(), attachments });
}

async function handleMidRunAction(kind: 'queue' | 'redirect') {
  if (!canMidRunAction.value) return;
  const attachments = await uploadPendingImages();
  if (!attachments) return;
  const payload = { text: text.value.trim(), attachments };
  if (kind === 'queue') {
    emit('queue', payload);
  } else {
    emit('redirect', payload);
  }
}

function handleQueueClick() {
  void handleMidRunAction('queue');
}

function handleRedirectClick() {
  void handleMidRunAction('redirect');
}

async function toggleRecording() {
  if (isRecording.value) {
    await finishRecording();
  } else {
    inlineError.value = null;
    await start();
  }
}

async function finishRecording() {
  const blob = await stop();
  if (blob.size === 0) return;

  isTranscribing.value = true;
  emit('transcribing', true);
  inlineError.value = null;

  try {
    let audio: Blob;
    if (props.acceptsRawAudio) {
      audio = blob;
    } else {
      try {
        audio = await blobToWav16k(blob);
      } catch {
        // Some browsers (notably iOS Safari) cannot decode their own
        // MediaRecorder output; fall back to uploading the original blob.
        audio = blob;
      }
    }
    const { text: transcribedText } = await api.transcribeAudio(audio);
    const trimmed = transcribedText.trim();
    if (trimmed) {
      emit('transcribed', trimmed);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'No se pudo transcribir el audio';
    inlineError.value = message;
    emit('transcribed-error', message);
  } finally {
    isTranscribing.value = false;
    emit('transcribing', false);
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (slashOpen.value) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedSlashIndex.value = (selectedSlashIndex.value + 1) % slashMatches.value.length;
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedSlashIndex.value =
        (selectedSlashIndex.value - 1 + slashMatches.value.length) % slashMatches.value.length;
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const skill = slashMatches.value[selectedSlashIndex.value];
      if (skill) selectSkill(skill);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      slashDismissed.value = true;
      return;
    }
  }

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (midRun.value) {
      if (canMidRunAction.value && text.value.trim().length > 0) {
        void handleMidRunAction('queue');
      }
      return;
    }
    if (canSend.value) {
      void handleSend();
    }
  }
}

onBeforeUnmount(() => {
  clearPendingImages();
});
</script>

<template>
  <div
    data-testid="chat-input"
    class="relative flex flex-col w-full min-w-0 gap-2"
    @dragover.prevent
    @drop.prevent="handleDrop"
  >
    <div
      v-if="slashOpen"
      data-testid="slash-menu"
      role="listbox"
      aria-label="Skills disponibles"
      class="tech-panel absolute inset-x-0 bottom-full z-20 mb-2 flex max-h-56 min-w-0 flex-col gap-1 overflow-y-auto p-1 shadow-lg"
    >
      <button
        v-for="(skill, index) in slashMatches"
        :key="skill.slug"
        type="button"
        role="option"
        data-testid="slash-menu-option"
        :aria-selected="index === selectedSlashIndex"
        :class="[
          'flex min-w-0 w-full flex-col items-start gap-0.5 rounded-[4px] border px-2 py-1.5 text-left transition-colors duration-150',
          index === selectedSlashIndex
            ? 'border-primary bg-primary/10'
            : 'border-transparent hover:bg-accent',
        ]"
        @click="selectSkill(skill)"
      >
        <span class="flex min-w-0 w-full items-center gap-2">
          <span class="mono-ui truncate text-primary">/{{ skill.command }}</span>
          <span class="truncate text-xs font-medium text-foreground">{{ skill.name }}</span>
        </span>
        <span class="line-clamp-2 w-full text-[11px] text-muted-foreground">
          {{ skill.description }}
        </span>
      </button>
    </div>

    <div v-if="pendingImages.length > 0" data-testid="pending-images" class="flex flex-wrap gap-2">
      <div v-for="image in pendingImages" :key="image.id" class="relative h-14 w-14 shrink-0">
        <img
          :src="image.previewUrl"
          :alt="image.file.name"
          data-testid="pending-image-preview"
          class="h-14 w-14 rounded-[4px] border border-border object-cover"
        />
        <button
          type="button"
          data-testid="remove-image-button"
          class="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-xs text-foreground"
          :aria-label="`Quitar ${image.file.name}`"
          @click="removePendingImage(image.id)"
        >
          ×
        </button>
      </div>
    </div>

    <div class="flex items-end gap-2 w-full min-w-0">
      <Button
        data-testid="mic-button"
        size="icon"
        variant="ghost"
        class="shrink-0"
        :class="isRecording ? 'animate-pulse text-destructive' : ''"
        :disabled="inputDisabled || isTranscribing || isUploadingImages"
        :aria-label="isRecording ? 'Detener grabación' : 'Grabar audio'"
        @click="toggleRecording"
      >
        <Mic v-if="!isRecording" class="h-4 w-4" />
        <Square v-else class="h-4 w-4" />
      </Button>

      <Button
        data-testid="attach-image-button"
        size="icon"
        variant="ghost"
        class="shrink-0"
        :disabled="
          inputDisabled ||
          (Boolean(props.isStreaming) && !props.allowMidRunInput) ||
          isUploadingImages ||
          pendingImages.length >= MAX_IMAGES
        "
        aria-label="Adjuntar imagen"
        @click="openFilePicker"
      >
        <ImagePlus class="h-4 w-4" />
      </Button>
      <input
        ref="fileInputEl"
        type="file"
        accept="image/*"
        multiple
        class="hidden"
        data-testid="image-file-input"
        @change="handleFileInputChange"
      />

      <Textarea
        v-model="text"
        placeholder="Escribe un mensaje..."
        class="min-h-[44px] max-h-[160px] resize-none flex-1 min-w-0 bg-background"
        :disabled="inputDisabled"
        @keydown="handleKeydown"
        @paste="handlePaste"
      />

      <Button
        v-if="props.isStreaming && !midRun"
        data-testid="stop-button"
        size="icon"
        variant="destructive"
        class="shrink-0"
        aria-label="Detener respuesta"
        @click="emit('stop')"
      >
        <Square class="h-4 w-4" />
      </Button>
      <Button
        v-else-if="!props.isStreaming"
        data-testid="send-button"
        size="icon"
        class="shrink-0"
        :disabled="!canSend"
        aria-label="Enviar mensaje"
        @click="handleSend"
      >
        <Send class="h-4 w-4" />
      </Button>
    </div>

    <div v-if="midRun" class="flex min-w-0 flex-wrap items-center justify-end gap-2">
      <button
        type="button"
        data-testid="queue-button"
        class="inline-flex min-h-[36px] items-center justify-center rounded-[4px] border border-border bg-background px-3 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
        :disabled="!canMidRunAction"
        @click="handleQueueClick"
      >
        Encolar
      </button>
      <button
        type="button"
        data-testid="redirect-button"
        class="inline-flex min-h-[36px] items-center justify-center rounded-[4px] border border-primary bg-primary/10 px-3 font-mono text-xs text-primary transition-colors duration-150 hover:bg-primary/20 disabled:pointer-events-none disabled:opacity-50"
        :disabled="!canMidRunAction"
        @click="handleRedirectClick"
      >
        Redirigir
      </button>
      <Button
        data-testid="stop-button"
        size="icon-sm"
        variant="destructive"
        class="shrink-0"
        aria-label="Detener respuesta"
        @click="emit('stop')"
      >
        <Square class="h-4 w-4" />
      </Button>
    </div>

    <div
      v-if="isUploadingImages || isRecording || isTranscribing || inlineError"
      class="flex items-center gap-2 px-1 text-xs font-mono min-h-[16px]"
    >
      <template v-if="isUploadingImages">
        <Loader2 class="h-3 w-3 animate-spin" />
        <span>Subiendo imágenes...</span>
      </template>
      <template v-else-if="isTranscribing">
        <Loader2 class="h-3 w-3 animate-spin" />
        <span>Transcribiendo...</span>
      </template>
      <template v-else-if="isRecording">
        <span class="h-2 w-2 rounded-full bg-destructive animate-pulse" />
        <span data-testid="recording-timer">{{ formattedDuration }}</span>
      </template>
      <span v-if="inlineError" class="text-destructive" data-testid="voice-error">
        {{ inlineError }}
      </span>
    </div>
  </div>
</template>
