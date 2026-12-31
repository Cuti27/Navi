/**
 * Shared size/duration limits. Read lazily so tests can vary them via env.
 */

export function getMaxBodySize(): number {
  return Number(process.env.MAX_BODY_SIZE) || 10 * 1024 * 1024;
}

export function getMaxAudioSeconds(): number {
  return Number(process.env.MAX_AUDIO_SECONDS) || 120;
}

const DEFAULT_MAX_TOOL_STEPS = 12;
const MAX_TOOL_STEPS_LIMIT = 50;

export function getMaxToolSteps(): number {
  const raw = process.env.MAX_TOOL_STEPS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_MAX_TOOL_STEPS;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TOOL_STEPS_LIMIT) {
    return DEFAULT_MAX_TOOL_STEPS;
  }

  return parsed;
}

const DEFAULT_STREAM_INACTIVITY_MS = 0;
const MIN_STREAM_INACTIVITY_MS = 10_000;
const MAX_STREAM_INACTIVITY_MS = 900_000;

export function getStreamInactivityMs(): number {
  const raw = process.env.STREAM_INACTIVITY_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_STREAM_INACTIVITY_MS;

  const parsed = Number(raw);
  if (parsed === 0) return 0;
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_STREAM_INACTIVITY_MS ||
    parsed > MAX_STREAM_INACTIVITY_MS
  ) {
    return DEFAULT_STREAM_INACTIVITY_MS;
  }

  return parsed;
}

export function isPreviewAllowCdns(): boolean {
  const raw = process.env.PREVIEW_ALLOW_CDNS;
  const normalized = raw?.trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0';
}
