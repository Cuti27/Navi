import type { Message } from '../db/schema.js';

/**
 * Output types accepted by the AI SDK v7 `tool-result` part contract.
 * Any other shape is a legacy or malformed value that must be wrapped.
 */
const VALID_TOOL_RESULT_OUTPUT_TYPES = new Set([
  'json',
  'text',
  'error-text',
  'error-json',
  'execution-denied',
  'content',
]);

export const MISSING_TOOL_RESULT_ERROR =
  'Resultado de herramienta no disponible en la ventana de historial';

type ToolResultOutputEnvelope = { type: 'json'; value: unknown } | Record<string, unknown>;

interface ToolCallReference {
  toolCallId: string;
  toolName: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Ensures a tool-result output matches the typed `ToolResultOutput` union
 * required by AI SDK v7. Already-valid outputs are preserved untouched;
 * legacy payloads (e.g. `{ error: "..." }`) and primitives are wrapped as
 * `{ type: "json", value: <original> }`.
 */
export function normalizeToolResultOutput(output: unknown): ToolResultOutputEnvelope {
  if (
    isRecord(output) &&
    typeof output.type === 'string' &&
    VALID_TOOL_RESULT_OUTPUT_TYPES.has(output.type)
  ) {
    return output;
  }

  return { type: 'json', value: output };
}

function normalizeToolResultParts(parts: unknown[]): unknown[] {
  let changed = false;
  const normalized = parts.map((part) => {
    if (isRecord(part) && part.type === 'tool-result' && 'output' in part) {
      const output = normalizeToolResultOutput(part.output);
      if (output !== part.output) {
        changed = true;
        return { ...part, output };
      }
    }
    return part;
  });

  return changed ? normalized : parts;
}

function parseContentParts(content: string): unknown[] | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Not JSON: leave the message untouched.
  }
  return undefined;
}

/**
 * Normalizes the outputs of a tool message, whether they come from the
 * structured `parts` column or from a legacy JSON `content` column.
 */
function normalizeToolMessage(message: Message): Message {
  if (message.role !== 'tool') return message;

  if (Array.isArray(message.parts)) {
    const parts = normalizeToolResultParts(message.parts);
    if (parts === message.parts) return message;
    return { ...message, content: JSON.stringify(parts), parts };
  }

  if (typeof message.content === 'string') {
    const parsed = parseContentParts(message.content);
    if (parsed) {
      const parts = normalizeToolResultParts(parsed);
      if (parts !== parsed) {
        return { ...message, content: JSON.stringify(parts), parts };
      }
    }
  }

  return message;
}

function extractAssistantToolCalls(message: Message): ToolCallReference[] {
  const calls: ToolCallReference[] = [];
  const seen = new Set<string>();

  const addCall = (raw: unknown) => {
    if (!isRecord(raw) || raw.providerExecuted === true) return;
    const toolCallId =
      typeof raw.toolCallId === 'string'
        ? raw.toolCallId
        : typeof raw.id === 'string'
          ? raw.id
          : undefined;
    if (!toolCallId || seen.has(toolCallId)) return;

    const toolName =
      typeof raw.toolName === 'string'
        ? raw.toolName
        : typeof raw.name === 'string'
          ? raw.name
          : 'unknown';

    seen.add(toolCallId);
    calls.push({ toolCallId, toolName });
  };

  if (Array.isArray(message.parts)) {
    for (const part of message.parts) {
      if (isRecord(part) && part.type === 'tool-call') {
        addCall(part);
      }
    }
  }

  if (Array.isArray(message.toolCalls)) {
    for (const toolCall of message.toolCalls) {
      addCall(toolCall);
    }
  }

  return calls;
}

function extractToolResultIds(message: Message): string[] {
  if (message.role !== 'tool') return [];

  let parts: unknown[] | undefined;
  if (Array.isArray(message.parts)) {
    parts = message.parts;
  } else if (typeof message.content === 'string') {
    parts = parseContentParts(message.content);
  }

  if (!parts) return [];

  const ids: string[] = [];
  for (const part of parts) {
    if (isRecord(part) && part.type === 'tool-result' && typeof part.toolCallId === 'string') {
      ids.push(part.toolCallId);
    }
  }
  return ids;
}

function createSyntheticToolMessage(source: Message, calls: ToolCallReference[]): Message {
  const parts = calls.map((call) => ({
    type: 'tool-result' as const,
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    output: {
      type: 'json' as const,
      value: { error: MISSING_TOOL_RESULT_ERROR },
    },
  }));

  return {
    id: `synthetic:${source.sessionId}:${calls.map((call) => call.toolCallId).join(',')}`,
    sessionId: source.sessionId,
    role: 'tool',
    content: JSON.stringify(parts),
    imageUrl: null,
    toolCalls: null,
    parts,
    createdAt: source.createdAt,
  };
}

/**
 * Normalizes a sliding-window slice of history so it can always be converted
 * into a valid AI SDK prompt. Pure: never mutates the input messages.
 *
 * Criteria:
 * 1. Leading tool messages are dropped: their assistant tool-call fell
 *    outside the `maxHistoryMessages` cutoff.
 * 2. Tool-result outputs are normalized to the typed AI SDK v7 shape.
 * 3. Each assistant tool-call is matched with a tool-result issued before the
 *    next user/system message (or the end of the window), mirroring the AI
 *    SDK validation. Unmatched calls get a synthetic tool-result message
 *    inserted at the end of the turn (just before the next user/system or at
 *    the end of history) so `convertToLanguageModelPrompt` never throws
 *    `MissingToolResultsError`.
 */
export function normalizeHistoryWindow(messages: Message[]): Message[] {
  if (messages.length === 0) return [];

  const firstContextIndex = messages.findIndex(
    (message) => message.role === 'assistant' || message.role === 'user',
  );
  const withoutLeadingTool = messages.filter(
    (message, index) =>
      message.role !== 'tool' || (firstContextIndex !== -1 && index > firstContextIndex),
  );

  const normalized = withoutLeadingTool.map(normalizeToolMessage);
  const result: Message[] = [];
  let pending = new Map<string, ToolCallReference>();
  let lastTurnMessage: Message | undefined;

  const flushPending = () => {
    if (pending.size === 0) return;
    const source = lastTurnMessage ?? normalized[normalized.length - 1];
    result.push(createSyntheticToolMessage(source, [...pending.values()]));
    pending = new Map();
  };

  for (const message of normalized) {
    if (message.role === 'user' || message.role === 'system') {
      flushPending();
      result.push(message);
      lastTurnMessage = undefined;
      continue;
    }

    if (message.role === 'assistant') {
      result.push(message);
      lastTurnMessage = message;
      for (const call of extractAssistantToolCalls(message)) {
        pending.set(call.toolCallId, call);
      }
      continue;
    }

    if (message.role === 'tool') {
      result.push(message);
      lastTurnMessage = message;
      for (const toolCallId of extractToolResultIds(message)) {
        pending.delete(toolCallId);
      }
      continue;
    }
  }

  flushPending();
  return result;
}
