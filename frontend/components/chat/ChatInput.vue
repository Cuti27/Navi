<script setup lang="ts">
import { ImagePlus, Loader2, Mic, Send, Square } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { blobToWav16k } from '~/lib/audio';
import { compressImageFile } from '~/lib/image';
import type { UploadedFile } from '~/lib/types';

const MAX_IMAGES = 5;

interface PendingImage {
  id: string;
  file: File;
  previewUrl: string;
}

const text = defineModel<string>({ default: '' });

const props = defineProps<{
  disabled?: boolean;
  isStreaming?: boolean;
  acceptsRawAudio?: boolean;
  sessionId?: string;
}>();

const emit = defineEmits<{
  send: [];
  'send-with-attachments': [payload: { text: string; attachments: UploadedFile[] }];
  stop: [];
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

const formattedDuration = computed(() => {
  const totalSeconds = Math.floor(durationMs.value / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
});

const canSend = computed(
  () =>
    !props.disabled &&
    !isRecording.value &&
    !isTranscribing.value &&
    !isUploadingImages.value &&
    (text.value.trim().length > 0 || pendingImages.value.length > 0),
);

watch(error, (message) => {
  if (message) {
    inlineError.value = message;
    emit('transcribed-error', message);
  }
});

function extractImageFiles(files: FileList | File[] | null | undefined): File[] {
  if (!files) return [];
  return Array.from(files).filter((file) => file.type.startsWith('image/'));
}

function addImages(files: File[]) {
  if (props.disabled) return;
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

function openFilePicker() {
  if (props.disabled || props.isStreaming || pendingImages.value.length >= MAX_IMAGES) return;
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

async function handleSend() {
  if (!canSend.value) return;

  if (pendingImages.value.length === 0) {
    emit('send');
    return;
  }

  if (!props.sessionId) return;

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
    emit('send-with-attachments', { text: text.value.trim(), attachments });
  } catch (err) {
    inlineError.value = err instanceof Error ? err.message : 'No se pudieron subir las imágenes';
  } finally {
    isUploadingImages.value = false;
  }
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
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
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
    class="flex flex-col w-full gap-2"
    @dragover.prevent
    @drop.prevent="handleDrop"
  >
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

    <div class="flex items-end gap-2 w-full">
      <Button
        data-testid="mic-button"
        size="icon"
        variant="ghost"
        class="shrink-0"
        :class="isRecording ? 'animate-pulse text-destructive' : ''"
        :disabled="props.disabled || isTranscribing || isUploadingImages"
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
          props.disabled ||
          props.isStreaming ||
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
        class="min-h-[44px] max-h-[160px] resize-none flex-1 bg-background"
        :disabled="props.disabled"
        @keydown="handleKeydown"
        @paste="handlePaste"
      />

      <Button
        v-if="props.isStreaming"
        data-testid="stop-button"
        size="icon"
        variant="destructive"
        aria-label="Detener respuesta"
        @click="emit('stop')"
      >
        <Square class="h-4 w-4" />
      </Button>
      <Button v-else data-testid="send-button" size="icon" :disabled="!canSend" @click="handleSend">
        <Send class="h-4 w-4" />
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
