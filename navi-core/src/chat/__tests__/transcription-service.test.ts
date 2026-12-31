import { serve } from '@hono/node-server';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  WhisperTranscriptionService,
  OpenAICompatibleTranscriptionService,
  TranscriptionDisabledError,
  createTranscriptionServiceFromEnv,
  decodeWavToFloat32,
  parseSttVocabulary,
  wavDurationSeconds,
} from '../transcription-service.js';

const { mockPipeline, mockEnv } = vi.hoisted(() => ({
  mockPipeline: vi.fn(),
  mockEnv: {} as Record<string, unknown>,
}));

vi.mock('@huggingface/transformers', () => ({
  pipeline: (...args: unknown[]) => mockPipeline(...args),
  env: mockEnv,
}));

/** Builds a minimal PCM16 RIFF/WAVE buffer. Samples are interleaved. */
function makeWavPcm16(samples: Int16Array, numChannels: number, sampleRate = 16000): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * 2, 28); // byte rate
  buffer.writeUInt16LE(numChannels * 2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    buffer.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buffer;
}

describe('WhisperTranscriptionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnv.cacheDir = undefined;
    mockEnv.allowRemoteModels = undefined;
  });

  it('transcribes audio and returns trimmed text', async () => {
    const pipe = vi.fn().mockResolvedValue({ text: '  Hola mundo  ' });
    mockPipeline.mockResolvedValue(pipe);

    const service = new WhisperTranscriptionService();
    const wav = makeWavPcm16(new Int16Array([0, 0, 0]), 1);
    const text = await service.transcribe(wav, 'audio/wav');

    expect(text).toBe('Hola mundo');
    expect(mockPipeline).toHaveBeenCalledWith(
      'automatic-speech-recognition',
      'Xenova/whisper-base',
      { dtype: 'q8' },
    );
    expect(pipe).toHaveBeenCalledWith(expect.any(Float32Array), {
      language: 'es',
      task: 'transcribe',
      return_timestamps: false,
    });
    expect(mockEnv.cacheDir).toBe('./data/transformers');
    expect(mockEnv.allowRemoteModels).toBe(true);
  });

  it('loads the pipeline lazily (only once) and caches it', async () => {
    const pipe = vi.fn().mockResolvedValue({ text: 'primera' });
    mockPipeline.mockResolvedValue(pipe);

    const service = new WhisperTranscriptionService();
    const wav = makeWavPcm16(new Int16Array([0, 0]), 1);

    await service.transcribe(wav, 'audio/wav');
    await service.transcribe(wav, 'audio/wav');

    expect(mockPipeline).toHaveBeenCalledTimes(1);
    expect(pipe).toHaveBeenCalledTimes(2);
  });

  it('retries loading the pipeline when the first load fails', async () => {
    mockPipeline.mockRejectedValueOnce(new Error('modelo caído'));
    const pipe = vi.fn().mockResolvedValue({ text: 'segunda' });
    mockPipeline.mockResolvedValueOnce(pipe);

    const service = new WhisperTranscriptionService();
    const wav = makeWavPcm16(new Int16Array([0, 0]), 1);

    await expect(service.transcribe(wav, 'audio/wav')).rejects.toThrow(
      'La transcripción falló: modelo caído',
    );
    const text = await service.transcribe(wav, 'audio/wav');
    expect(text).toBe('segunda');
    expect(mockPipeline).toHaveBeenCalledTimes(2);
  });

  it('honors model and language options', async () => {
    const pipe = vi.fn().mockResolvedValue({ text: 'hola' });
    mockPipeline.mockResolvedValue(pipe);

    const service = new WhisperTranscriptionService({ model: 'custom/model', language: 'en' });
    const wav = makeWavPcm16(new Int16Array([0, 0]), 1);
    await service.transcribe(wav, 'audio/wav');

    expect(mockPipeline).toHaveBeenCalledWith('automatic-speech-recognition', 'custom/model', {
      dtype: 'q8',
    });
    expect(pipe).toHaveBeenCalledWith(expect.any(Float32Array), {
      language: 'en',
      task: 'transcribe',
      return_timestamps: false,
    });
  });

  it('propagates a clear error when the pipeline fails', async () => {
    mockPipeline.mockRejectedValue(new Error('modelo no encontrado'));

    const service = new WhisperTranscriptionService();
    const wav = makeWavPcm16(new Int16Array([0, 0]), 1);

    await expect(service.transcribe(wav, 'audio/wav')).rejects.toThrow(
      'La transcripción falló: modelo no encontrado',
    );
  });

  it('throws a clear error when the output has no text', async () => {
    const pipe = vi.fn().mockResolvedValue({ text: '   ' });
    mockPipeline.mockResolvedValue(pipe);

    const service = new WhisperTranscriptionService();
    const wav = makeWavPcm16(new Int16Array([0, 0]), 1);

    await expect(service.transcribe(wav, 'audio/wav')).rejects.toThrow(
      'La transcripción no produjo texto',
    );
  });

  it('rejects audio longer than maxAudioSeconds before running inference', async () => {
    const pipe = vi.fn().mockResolvedValue({ text: 'hola' });
    mockPipeline.mockResolvedValue(pipe);

    // 3 seconds of audio at 16000 Hz mono.
    const service = new WhisperTranscriptionService({ maxAudioSeconds: 2 });
    const wav = makeWavPcm16(new Int16Array(16000 * 3).fill(0), 1, 16000);

    await expect(service.transcribe(wav, 'audio/wav')).rejects.toThrow('Audio demasiado largo');
    expect(pipe).not.toHaveBeenCalled();
  });
});

describe('OpenAICompatibleTranscriptionService', () => {
  const apiKey = 'gsk-super-secret-key';
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends raw MP4 audio as audio.mp4 with the Authorization header', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ text: '  hola desde mp4  ' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.groq.com/openai/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-large-v3-turbo',
      providerName: 'groq',
    });

    const text = await service.transcribe(
      Buffer.from([1, 2, 3]),
      'audio/mp4;codecs=mp4a.40.2',
      'voice.m4a',
    );

    expect(text).toBe('hola desde mp4');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: `Bearer ${apiKey}` });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const formData = init.body as FormData;
    const file = formData.get('file') as File;
    expect(file.name).toBe('audio.mp4');
    expect(formData.get('model')).toBe('whisper-large-v3-turbo');
    expect(formData.get('language')).toBe('es');
    expect(formData.get('response_format')).toBe('json');
  });

  it('sends raw WebM audio as audio.webm', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ text: 'hola webm' }), { status: 200 }),
    );

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.example.com/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-1',
    });

    await service.transcribe(Buffer.from([1, 2]), 'audio/webm;codecs=opus', 'audio.webm');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const formData = init.body as FormData;
    const file = formData.get('file') as File;
    expect(file.name).toBe('audio.webm');
    expect(file.type).toBe('audio/webm');
  });

  it('never leaks the API key or Authorization header on 401 errors', async () => {
    fetchMock.mockResolvedValue(
      new Response(`Unauthorized: invalid key ${apiKey}`, { status: 401 }),
    );

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.example.com/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-1',
    });

    await expect(service.transcribe(Buffer.from([1]), 'audio/webm')).rejects.toThrow(
      /respondió 401/,
    );
    try {
      await service.transcribe(Buffer.from([1]), 'audio/webm');
      expect.unreachable();
    } catch (err) {
      const message = (err as Error).message;
      expect(message).not.toContain(apiKey);
      expect(message).not.toContain('Authorization');
    }
  });

  it('never leaks the API key on 500 errors', async () => {
    fetchMock.mockResolvedValue(new Response('internal error', { status: 500 }));

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.example.com/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-1',
    });

    await expect(service.transcribe(Buffer.from([1]), 'audio/webm')).rejects.toThrow(
      'La transcripción falló: openai-compatible respondió 500: internal error',
    );
  });

  it('fails when the response has no text', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ text: '   ' }), { status: 200 }));

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.example.com/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-1',
    });

    await expect(service.transcribe(Buffer.from([1]), 'audio/wav')).rejects.toThrow(
      'La transcripción no produjo texto',
    );
  });

  it('sends the vocabulary as the prompt field when provided', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ text: 'hola' }), { status: 200 }));

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.example.com/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-1',
      vocabulary: ['Proxmox', 'Navi', 'isoPulse'],
    });

    await service.transcribe(Buffer.from([1]), 'audio/webm');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const formData = init.body as FormData;
    expect(formData.get('prompt')).toBe('Proxmox, Navi, isoPulse');
  });

  it('omits the prompt field when vocabulary is empty', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ text: 'hola' }), { status: 200 }));

    const service = new OpenAICompatibleTranscriptionService({
      apiUrl: 'https://api.example.com/v1/audio/transcriptions',
      apiKey,
      model: 'whisper-1',
      vocabulary: [],
    });

    await service.transcribe(Buffer.from([1]), 'audio/webm');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const formData = init.body as FormData;
    expect(formData.get('prompt')).toBeNull();
  });
});

describe('parseSttVocabulary', () => {
  it('returns an empty list for undefined or blank input', () => {
    expect(parseSttVocabulary()).toEqual([]);
    expect(parseSttVocabulary('  , ; \n ')).toEqual([]);
  });

  it('splits by comma, semicolon and newline, trimming and deduplicating', () => {
    expect(parseSttVocabulary(' Proxmox, Navi; proxmox\nisoPulse , , NAVI ')).toEqual([
      'Proxmox',
      'Navi',
      'isoPulse',
    ]);
  });

  it('caps terms at 100 and the joined prompt at 800 characters', () => {
    const many = Array.from({ length: 150 }, (_, i) => `term${i}`).join(',');
    const terms = parseSttVocabulary(many);
    expect(terms).toHaveLength(100);

    const longTerms = Array.from({ length: 90 }, (_, i) => `${i}_${'x'.repeat(20)}`).join('\n');
    const bounded = parseSttVocabulary(longTerms);
    expect(bounded.join(', ').length).toBeLessThanOrEqual(800);
    expect(bounded.length).toBeGreaterThan(0);
    expect(bounded.length).toBeLessThan(90);
  });
});

describe('createTranscriptionServiceFromEnv', () => {
  beforeEach(() => {
    for (const name of [
      'STT_PROVIDER',
      'STT_API_URL',
      'STT_API_KEY',
      'STT_MODEL',
      'STT_LANGUAGE',
      'STT_VOCABULARY',
      'GROQ_API_KEY',
    ]) {
      vi.stubEnv(name, '');
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('auto selects groq when GROQ_API_KEY is present', () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk-test');
    const { service, status } = createTranscriptionServiceFromEnv();
    expect(service).toBeInstanceOf(OpenAICompatibleTranscriptionService);
    expect(status).toEqual({
      provider: 'groq',
      enabled: true,
      model: 'whisper-large-v3-turbo',
      acceptsRawAudio: true,
      vocabularyCount: 0,
    });
  });

  it('passes STT_VOCABULARY to remote providers and exposes vocabularyCount', () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk-test');
    vi.stubEnv('STT_VOCABULARY', 'Proxmox, Navi; proxmox');
    const { status } = createTranscriptionServiceFromEnv();
    expect(status.provider).toBe('groq');
    expect(status.vocabularyCount).toBe(2);
  });

  it('throws when STT_PROVIDER=groq without a key', () => {
    vi.stubEnv('STT_PROVIDER', 'groq');
    expect(() => createTranscriptionServiceFromEnv()).toThrow(
      'GROQ_API_KEY o STT_API_KEY es obligatoria cuando STT_PROVIDER=groq',
    );
  });

  it('supports explicit openai-compatible with STT_API_URL and STT_API_KEY', () => {
    vi.stubEnv('STT_PROVIDER', 'openai-compatible');
    vi.stubEnv('STT_API_URL', 'https://stt.example.com/v1/audio/transcriptions');
    vi.stubEnv('STT_API_KEY', 'sk-test');
    const { service, status } = createTranscriptionServiceFromEnv();
    expect(service).toBeInstanceOf(OpenAICompatibleTranscriptionService);
    expect(status).toEqual({
      provider: 'openai-compatible',
      enabled: true,
      model: 'whisper-1',
      acceptsRawAudio: true,
      vocabularyCount: 0,
    });
  });

  it('auto selects openai-compatible when STT_API_URL and STT_API_KEY are set', () => {
    vi.stubEnv('STT_API_URL', 'https://stt.example.com/v1/audio/transcriptions');
    vi.stubEnv('STT_API_KEY', 'sk-test');
    const { service, status } = createTranscriptionServiceFromEnv();
    expect(service).toBeInstanceOf(OpenAICompatibleTranscriptionService);
    expect(status.provider).toBe('openai-compatible');
  });

  it('disabled returns a service that throws TranscriptionDisabledError', async () => {
    vi.stubEnv('STT_PROVIDER', 'disabled');
    const { service, status } = createTranscriptionServiceFromEnv();
    expect(status).toEqual({
      provider: 'disabled',
      enabled: false,
      model: null,
      acceptsRawAudio: false,
      vocabularyCount: 0,
    });
    await expect(service.transcribe(Buffer.from([1]), 'audio/webm')).rejects.toBeInstanceOf(
      TranscriptionDisabledError,
    );
  });

  it('auto without remote credentials falls back to local whisper', () => {
    const { service, status } = createTranscriptionServiceFromEnv();
    expect(service).toBeInstanceOf(WhisperTranscriptionService);
    expect(status).toEqual({
      provider: 'local',
      enabled: true,
      model: 'Xenova/whisper-base',
      acceptsRawAudio: false,
      vocabularyCount: 0,
    });
  });
});

describe('decodeWavToFloat32', () => {
  it('decodes PCM16 mono with normalized values', () => {
    const samples = new Int16Array([16384, -16384, 32767]);
    const wav = makeWavPcm16(samples, 1, 16000);
    const decoded = decodeWavToFloat32(wav);

    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toBeCloseTo(0.5, 5);
    expect(decoded[1]).toBeCloseTo(-0.5, 5);
    expect(decoded[2]).toBeCloseTo(32767 / 32768, 5);
  });

  it('averages stereo channels to mono', () => {
    // Interleaved L/R/L/R
    const samples = new Int16Array([16384, 16384, -16384, -16384]);
    const wav = makeWavPcm16(samples, 2, 44100);
    const decoded = decodeWavToFloat32(wav);

    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toBeCloseTo(0.5, 5);
    expect(decoded[1]).toBeCloseTo(-0.5, 5);
  });

  it('decodes IEEE float32 WAV', () => {
    const buffer = Buffer.alloc(44 + 3 * 4);
    buffer.write('RIFF', 0, 'ascii');
    buffer.writeUInt32LE(36 + 3 * 4, 4);
    buffer.write('WAVE', 8, 'ascii');
    buffer.write('fmt ', 12, 'ascii');
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(3, 20); // IEEE float
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(16000, 24);
    buffer.writeUInt32LE(16000 * 4, 28);
    buffer.writeUInt16LE(4, 32);
    buffer.writeUInt16LE(32, 34);
    buffer.write('data', 36, 'ascii');
    buffer.writeUInt32LE(3 * 4, 40);
    buffer.writeFloatLE(0.25, 44);
    buffer.writeFloatLE(-0.5, 48);
    buffer.writeFloatLE(0.75, 52);

    const decoded = decodeWavToFloat32(buffer);
    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toBeCloseTo(0.25, 5);
    expect(decoded[1]).toBeCloseTo(-0.5, 5);
    expect(decoded[2]).toBeCloseTo(0.75, 5);
  });

  it('rejects a non-WAV buffer', () => {
    expect(() => decodeWavToFloat32(Buffer.alloc(44).fill(0))).toThrow('Firma RIFF no encontrada');
  });

  it('rejects an unsupported audio format', () => {
    const wav = makeWavPcm16(new Int16Array([0, 0]), 1);
    wav.writeUInt16LE(6, 20); // A-law / unsupported
    expect(() => decodeWavToFloat32(wav)).toThrow('Formato de audio no soportado');
  });
});

describe('wavDurationSeconds', () => {
  it('computes duration from the WAV header without decoding', () => {
    // 3 s at 16000 Hz mono.
    const wav = makeWavPcm16(new Int16Array(16000 * 3).fill(0), 1, 16000);
    expect(wavDurationSeconds(wav)).toBeCloseTo(3, 5);
    // Stereo halves the frame count per sample.
    const stereo = makeWavPcm16(new Int16Array(16000 * 2 * 2).fill(0), 2, 16000);
    expect(wavDurationSeconds(stereo)).toBeCloseTo(2, 5);
  });

  it('rejects a non-WAV buffer', () => {
    expect(() => wavDurationSeconds(Buffer.alloc(44).fill(0))).toThrow('Firma RIFF no encontrada');
  });
});

describe('Hono server Response global compatibility', () => {
  it('preserves native globalThis.Response when overrideGlobalObjects is false', async () => {
    const OriginalResponse = globalThis.Response;
    const server = serve({
      fetch: () => new OriginalResponse('ok'),
      port: 0,
      overrideGlobalObjects: false,
    });
    try {
      expect(globalThis.Response).toBe(OriginalResponse);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
