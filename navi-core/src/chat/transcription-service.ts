import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { getLogger } from '../logger/logger.js';

export interface TranscriptionService {
  transcribe(audio: Buffer, mimeType: string, fileName?: string): Promise<string>;
}

export type SttProvider = 'groq' | 'openai-compatible' | 'local' | 'disabled';

export interface SttStatus {
  provider: SttProvider;
  enabled: boolean;
  model: string | null;
  acceptsRawAudio: boolean;
  vocabularyCount?: number;
}

const MAX_STT_VOCABULARY_TERMS = 100;
const MAX_STT_VOCABULARY_CHARS = 800;

/**
 * Parses `STT_VOCABULARY` into a deduplicated, bounded list of hint terms.
 * Terms may be separated by commas, semicolons or newlines.
 */
export function parseSttVocabulary(raw?: string): string[] {
  if (!raw) return [];
  const result: string[] = [];
  const seen = new Set<string>();

  for (const part of raw.split(/[,;\n]/)) {
    const term = part.trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    if (result.length >= MAX_STT_VOCABULARY_TERMS) break;
    const nextJoined = result.length === 0 ? term : `${result.join(', ')}, ${term}`;
    if (nextJoined.length > MAX_STT_VOCABULARY_CHARS) break;
    seen.add(key);
    result.push(term);
  }

  return result;
}

/**
 * Thrown when speech-to-text has been explicitly disabled via
 * `STT_PROVIDER=disabled`. Routes translate it to HTTP 503.
 */
export class TranscriptionDisabledError extends Error {
  constructor(message = 'La transcripción de voz está deshabilitada') {
    super(message);
    this.name = 'TranscriptionDisabledError';
  }
}

export interface OpenAICompatibleTranscriptionOptions {
  apiUrl: string;
  apiKey: string;
  model: string;
  language?: string;
  providerName?: string;
  vocabulary?: string[];
}

const AUDIO_EXTENSION_BY_MIME: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
};

function normalizeMimeType(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function resolveAudioExtension(mimeType: string, fileName?: string): string {
  const normalized = normalizeMimeType(mimeType);
  const fromMime = AUDIO_EXTENSION_BY_MIME[normalized];
  if (fromMime) {
    return fromMime;
  }
  const fromName = fileName?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const allowed = new Set(['webm', 'mp4', 'm4a', 'ogg', 'mp3', 'wav']);
  if (fromName && allowed.has(fromName)) {
    return fromName;
  }
  return 'webm';
}

/**
 * Removes any accidental echo of the API key or Authorization header from
 * error messages before they leave the service.
 */
function sanitizeRemoteError(message: string, apiKey: string): string {
  let sanitized = message;
  if (apiKey) {
    sanitized = sanitized.split(apiKey).join('***');
  }
  sanitized = sanitized.replace(/Bearer\s+\S+/gi, 'Bearer ***');
  return sanitized;
}

/**
 * Speech-to-text backed by an OpenAI-compatible transcription endpoint (e.g.
 * Groq's `/openai/v1/audio/transcriptions`). Accepts compressed browser audio
 * (WebM/MP4/M4A/OGG/MP3/WAV) directly, avoiding client-side WAV conversion.
 */
export class OpenAICompatibleTranscriptionService implements TranscriptionService {
  private readonly log = getLogger('stt');
  private readonly providerName: string;

  constructor(private readonly options: OpenAICompatibleTranscriptionOptions) {
    this.providerName = options.providerName ?? 'openai-compatible';
  }

  get model(): string {
    return this.options.model;
  }

  private get language(): string {
    return this.options.language ?? 'es';
  }

  async transcribe(audio: Buffer, mimeType: string, fileName?: string): Promise<string> {
    const startedAt = Date.now();
    const normalizedMime = normalizeMimeType(mimeType) || 'application/octet-stream';
    const extension = resolveAudioExtension(mimeType, fileName);

    const formData = new FormData();
    const blob = new Blob([new Uint8Array(audio)], {
      type: normalizedMime,
    });
    formData.append('file', blob, `audio.${extension}`);
    formData.append('model', this.options.model);
    formData.append('language', this.language);
    formData.append('response_format', 'json');
    if (this.options.vocabulary && this.options.vocabulary.length > 0) {
      formData.append('prompt', this.options.vocabulary.join(', '));
    }

    try {
      const response = await fetch(this.options.apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
        },
        body: formData,
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        let detail = '';
        try {
          detail = (await response.text()).slice(0, 500);
        } catch {
          // Ignore body read failures; the status code is enough context.
        }
        const sanitizedDetail = sanitizeRemoteError(detail, this.options.apiKey);
        throw new Error(
          `${this.providerName} respondió ${response.status}${sanitizedDetail ? `: ${sanitizedDetail}` : ''}`,
        );
      }

      let payload: { text?: unknown };
      try {
        payload = (await response.json()) as { text?: unknown };
      } catch {
        throw new Error(`${this.providerName} devolvió una respuesta JSON inválida`);
      }

      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      if (!text) {
        throw new Error('La transcripción no produjo texto');
      }

      this.log.info(
        {
          provider: this.providerName,
          model: this.options.model,
          language: this.language,
          mimeType: normalizedMime,
          durationMs: Date.now() - startedAt,
        },
        'remote transcription completed',
      );
      return text;
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const message = sanitizeRemoteError(rawMessage, this.options.apiKey);
      this.log.error(
        {
          provider: this.providerName,
          model: this.options.model,
          mimeType: normalizedMime,
          err: message,
        },
        'remote transcription failed',
      );
      if (err instanceof TranscriptionDisabledError) {
        throw err;
      }
      throw new Error(`La transcripción falló: ${message}`);
    }
  }
}

/**
 * TranscriptionService placeholder used when `STT_PROVIDER=disabled`.
 */
export class DisabledTranscriptionService implements TranscriptionService {
  async transcribe(): Promise<string> {
    throw new TranscriptionDisabledError();
  }
}

export interface WhisperTranscriptionOptions {
  model?: string;
  language?: string;
  maxAudioSeconds?: number;
}

/**
 * Locally-typed subset of the transformers.js `pipeline` factory. We only use
 * the ASR task, so we cast the real (very large) generic factory signature to
 * this narrow type to keep TypeScript from trying to materialize the huge
 * `AllTasks` union type.
 */
type AsrPipelineFactory = (
  task: 'automatic-speech-recognition',
  model: string,
  options: { dtype: 'q8' },
) => Promise<AutomaticSpeechRecognitionPipeline>;

/**
 * Speech-to-text transcription backed by a local Whisper model running in
 * Node via transformers.js (`@huggingface/transformers`). The pipeline is
 * loaded lazily on the first call and cached as a singleton promise, so the
 * model (and its onnxruntime native backend) only initializes once.
 */
export class WhisperTranscriptionService implements TranscriptionService {
  private readonly log = getLogger('stt');
  private pipelinePromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

  constructor(private readonly options: WhisperTranscriptionOptions = {}) {}

  private get model(): string {
    return this.options.model ?? 'Xenova/whisper-base';
  }

  private get language(): string {
    return this.options.language ?? 'es';
  }

  private get maxAudioSeconds(): number {
    return this.options.maxAudioSeconds ?? (Number(process.env.MAX_AUDIO_SECONDS) || 120);
  }

  private async getPipeline(): Promise<AutomaticSpeechRecognitionPipeline> {
    if (!this.pipelinePromise) {
      this.pipelinePromise = (async () => {
        const { pipeline, env } = await import('@huggingface/transformers');
        const cacheDir = process.env.STT_CACHE_DIR ?? './data/transformers';
        env.cacheDir = cacheDir;
        env.allowRemoteModels = true;
        this.log.info({ model: this.model, cacheDir }, 'loading whisper pipeline');
        const loadAsr = pipeline as unknown as AsrPipelineFactory;
        return loadAsr('automatic-speech-recognition', this.model, { dtype: 'q8' });
      })().catch((err) => {
        // Do not cache a rejected promise: a transient failure (e.g. a
        // failed model download) must allow the next call to retry.
        this.pipelinePromise = null;
        throw err;
      });
    }
    return this.pipelinePromise;
  }

  async transcribe(audio: Buffer, mimeType: string): Promise<string> {
    const startedAt = Date.now();
    try {
      // Reject long audio before decoding/allocating the full buffer or
      // running inference, to bound CPU/memory per request.
      const durationSeconds = wavDurationSeconds(audio);
      if (durationSeconds > this.maxAudioSeconds) {
        throw new Error(
          `Audio demasiado largo (${durationSeconds.toFixed(1)}s, máximo ${this.maxAudioSeconds}s)`,
        );
      }

      const pipe = await this.getPipeline();
      const audioFloat32 = decodeWavToFloat32(audio);

      const output = await pipe(audioFloat32, {
        language: this.language,
        task: 'transcribe',
        return_timestamps: false,
      });
      // A single Float32Array input produces a single result, but the
      // typing allows an array as well. Normalize defensively.
      const result = Array.isArray(output) ? output[0] : output;
      const text = String(result?.text ?? '').trim();
      if (!text) {
        throw new Error('La transcripción no produjo texto');
      }
      this.log.info(
        {
          model: this.model,
          language: this.language,
          mimeType,
          durationMs: Date.now() - startedAt,
        },
        'transcription completed',
      );
      return text;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log.error({ err, mimeType }, 'transcription failed');
      throw new Error(`La transcripción falló: ${message}`);
    }
  }
}

const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export interface TranscriptionServiceFromEnv {
  service: TranscriptionService;
  status: SttStatus;
}

/**
 * Builds the transcription service from environment variables:
 *
 * - `STT_PROVIDER=disabled` disables transcription.
 * - `groq` (or `auto` with `GROQ_API_KEY`) targets Groq's Whisper endpoint.
 * - `openai-compatible` (or `auto` with `STT_API_URL`/`STT_API_KEY`) targets a
 *   custom OpenAI-compatible endpoint.
 * - `local` (or `auto` without remote credentials) runs Whisper locally.
 */
export function createTranscriptionServiceFromEnv(): TranscriptionServiceFromEnv {
  const rawProvider = readEnv('STT_PROVIDER')?.toLowerCase() ?? 'auto';
  const language = readEnv('STT_LANGUAGE') ?? 'es';
  const vocabulary = parseSttVocabulary(process.env.STT_VOCABULARY);

  if (rawProvider === 'disabled') {
    return {
      service: new DisabledTranscriptionService(),
      status: {
        provider: 'disabled',
        enabled: false,
        model: null,
        acceptsRawAudio: false,
        vocabularyCount: vocabulary.length,
      },
    };
  }

  const groqKey = readEnv('GROQ_API_KEY');
  const sttApiKey = readEnv('STT_API_KEY');
  const sttApiUrl = readEnv('STT_API_URL');

  if (rawProvider === 'groq' || (rawProvider === 'auto' && groqKey)) {
    const apiKey = sttApiKey ?? groqKey;
    if (!apiKey) {
      throw new Error('GROQ_API_KEY o STT_API_KEY es obligatoria cuando STT_PROVIDER=groq');
    }
    const model = readEnv('STT_MODEL') ?? 'whisper-large-v3-turbo';
    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: sttApiUrl ?? GROQ_TRANSCRIPTION_URL,
      apiKey,
      model,
      language,
      providerName: 'groq',
      vocabulary,
    });
    return {
      service,
      status: {
        provider: 'groq',
        enabled: true,
        model,
        acceptsRawAudio: true,
        vocabularyCount: vocabulary.length,
      },
    };
  }

  if (rawProvider === 'openai-compatible' || (rawProvider === 'auto' && sttApiUrl && sttApiKey)) {
    if (!sttApiUrl) {
      throw new Error('STT_API_URL es obligatoria cuando STT_PROVIDER=openai-compatible');
    }
    if (!sttApiKey) {
      throw new Error('STT_API_KEY es obligatoria cuando STT_PROVIDER=openai-compatible');
    }
    const model = readEnv('STT_MODEL') ?? 'whisper-1';
    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: sttApiUrl,
      apiKey: sttApiKey,
      model,
      language,
      providerName: 'openai-compatible',
      vocabulary,
    });
    return {
      service,
      status: {
        provider: 'openai-compatible',
        enabled: true,
        model,
        acceptsRawAudio: true,
        vocabularyCount: vocabulary.length,
      },
    };
  }

  const model = readEnv('STT_MODEL') ?? 'Xenova/whisper-base';
  return {
    service: new WhisperTranscriptionService({ model, language }),
    status: {
      provider: 'local',
      enabled: true,
      model,
      acceptsRawAudio: false,
      vocabularyCount: vocabulary.length,
    },
  };
}

interface WavHeader {
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
}

/**
 * Parses the RIFF/WAVE header: validates the signature, format and chunk
 * structure and returns the fields needed to decode or measure the audio.
 */
function parseWavHeader(buffer: Buffer): WavHeader {
  if (buffer.length < 44) {
    throw new Error('Audio demasiado corto para ser un WAV');
  }
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('Firma RIFF no encontrada');
  }
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Formato WAVE no encontrado');
  }

  const audioFormat = buffer.readUInt16LE(20);
  const numChannels = buffer.readUInt16LE(22);
  const sampleRate = buffer.readUInt32LE(24);
  const bitsPerSample = buffer.readUInt16LE(34);

  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Formato de audio no soportado: ${audioFormat} (se espera PCM=1 o float=3)`);
  }
  if (numChannels === 0) {
    throw new Error('Número de canales inválido');
  }
  if (sampleRate === 0) {
    throw new Error('Frecuencia de muestreo inválida');
  }

  let offset = 12;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    // Chunks are word-aligned (padded to even size)
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset === -1 || dataSize === 0 || dataOffset >= buffer.length) {
    throw new Error('Chunk de datos no encontrado');
  }

  return { audioFormat, numChannels, sampleRate, bitsPerSample, dataOffset, dataSize };
}

/**
 * Returns the duration in seconds of a RIFF/WAVE buffer, using only the
 * header (no full decode). Throws if the buffer is not a valid WAV.
 */
export function wavDurationSeconds(buffer: Buffer): number {
  const { sampleRate, numChannels, bitsPerSample, dataSize } = parseWavHeader(buffer);
  const bytesPerSample = bitsPerSample / 8;
  if (bytesPerSample === 0 || numChannels === 0) {
    throw new Error('Parámetros de audio inválidos');
  }
  const frameCount = Math.floor(dataSize / (bytesPerSample * numChannels));
  return frameCount / sampleRate;
}

/**
 * Parses a RIFF/WAVE buffer into a normalized mono Float32Array in [-1, 1].
 *
 * Supports PCM16 (`audioFormat = 1`) and IEEE float32 (`audioFormat = 3`),
 * any channel count (averaged to mono) and any sample rate. No external
 * dependencies.
 */
export function decodeWavToFloat32(buffer: Buffer): Float32Array {
  const { audioFormat, numChannels, sampleRate, bitsPerSample, dataOffset, dataSize } =
    parseWavHeader(buffer);

  const bytesPerSample = bitsPerSample / 8;
  if (bytesPerSample === 0 || numChannels === 0) {
    throw new Error('Parámetros de audio inválidos');
  }

  const frameCount = Math.min(
    Math.floor(dataSize / (bytesPerSample * numChannels)),
    Math.floor((buffer.length - dataOffset) / (bytesPerSample * numChannels)),
  );
  const samples = new Float32Array(frameCount);

  if (audioFormat === 1) {
    // PCM16
    if (bitsPerSample !== 16) {
      throw new Error(`Solo se soporta PCM16, se recibió PCM${bitsPerSample}`);
    }
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch++) {
        const sampleOffset = dataOffset + (i * numChannels + ch) * 2;
        sum += buffer.readInt16LE(sampleOffset) / 32768;
      }
      samples[i] = sum / numChannels;
    }
  } else {
    // IEEE float32
    if (bitsPerSample !== 32) {
      throw new Error(`Solo se soporta float32, se recibió ${bitsPerSample} bits`);
    }
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch++) {
        const sampleOffset = dataOffset + (i * numChannels + ch) * 4;
        sum += buffer.readFloatLE(sampleOffset);
      }
      samples[i] = sum / numChannels;
    }
  }

  return samples;
}
