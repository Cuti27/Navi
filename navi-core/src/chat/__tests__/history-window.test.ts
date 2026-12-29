import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import type { ModelMessage } from 'ai';
import { convertToLanguageModelPrompt, createDefaultDownloadFunction } from 'ai/internal';
import type { Message } from '../../db/schema.js';
import {
  MISSING_TOOL_RESULT_ERROR,
  normalizeHistoryWindow,
  normalizeToolResultOutput,
} from '../history-window.js';

function buildMessage(role: Message['role'], overrides: Partial<Message> = {}): Message {
  return {
    id: randomUUID(),
    sessionId: 'session-1',
    role,
    content: '',
    imageUrl: null,
    toolCalls: null,
    parts: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function toModelMessages(messages: Message[]): ModelMessage[] {
  return messages
    .filter((message) => message.role !== 'system')
    .map((message): ModelMessage => {
      if (message.role === 'user') {
        return { role: 'user', content: message.content };
      }
      if (message.role === 'assistant') {
        return {
          role: 'assistant',
          content: (message.parts ?? message.content) as never,
        };
      }
      return { role: 'tool', content: message.parts as never };
    });
}

async function validateWithSdk(messages: Message[]): Promise<unknown> {
  return await convertToLanguageModelPrompt({
    prompt: { instructions: undefined, messages: toModelMessages(messages) },
    supportedUrls: {},
    download: createDefaultDownloadFunction(),
  });
}

describe('normalizeToolResultOutput', () => {
  it('wraps legacy objects and primitives as typed json output', () => {
    expect(normalizeToolResultOutput({ error: 'x' })).toEqual({
      type: 'json',
      value: { error: 'x' },
    });
    expect(normalizeToolResultOutput('boom')).toEqual({
      type: 'json',
      value: 'boom',
    });
    expect(normalizeToolResultOutput(null)).toEqual({ type: 'json', value: null });
    expect(normalizeToolResultOutput([1, 2])).toEqual({ type: 'json', value: [1, 2] });
  });

  it('preserves already typed AI SDK v7 outputs intact', () => {
    const outputs = [
      { type: 'text', value: 'ok' },
      { type: 'json', value: { ok: true } },
      { type: 'error-text', value: 'failed' },
      { type: 'error-json', value: { code: 500 } },
      { type: 'execution-denied', reason: 'denied' },
      { type: 'content', value: [{ type: 'text', text: 'hi' }] },
    ];

    for (const output of outputs) {
      expect(normalizeToolResultOutput(output)).toBe(output);
    }
  });
});

describe('normalizeHistoryWindow', () => {
  it('trims orphan tool messages at the start of the window without mutating input', () => {
    const calls = [
      buildMessage('tool', {
        content: JSON.stringify([
          {
            type: 'tool-result',
            toolCallId: 'call_old',
            toolName: 'stop_service',
            output: { type: 'json', value: { ok: true } },
          },
        ]),
        parts: [
          {
            type: 'tool-result',
            toolCallId: 'call_old',
            toolName: 'stop_service',
            output: { type: 'json', value: { ok: true } },
          },
        ],
      }),
      buildMessage('user', { content: 'hola' }),
      buildMessage('assistant', {
        content: '',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'stop_service',
            input: {},
          },
        ],
      }),
      buildMessage('tool', {
        content: JSON.stringify([
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'stop_service',
            output: { type: 'json', value: { stopped: true } },
          },
        ]),
        parts: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'stop_service',
            output: { type: 'json', value: { stopped: true } },
          },
        ],
      }),
    ];

    const result = normalizeHistoryWindow(calls);

    expect(result.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
    expect(result[1]?.parts).toEqual(calls[2]?.parts);
    expect(result[2]?.parts).toEqual(calls[3]?.parts);
    // The original array and its messages were not mutated.
    expect(calls).toHaveLength(4);
    expect(calls[0]?.role).toBe('tool');
  });

  it('repairs an assistant tool-call missing its tool-result with a synthetic result', async () => {
    const messages = [
      buildMessage('user', { content: 'detén el servicio' }),
      buildMessage('assistant', {
        content: '',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'call_missing',
            toolName: 'stop_service',
            input: { serviceId: 'svc' },
          },
        ],
      }),
      buildMessage('user', { content: 'siguiente mensaje' }),
    ];

    const result = normalizeHistoryWindow(messages);

    expect(result.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'user']);
    expect(result[2]).toMatchObject({
      role: 'tool',
      sessionId: 'session-1',
      parts: [
        {
          type: 'tool-result',
          toolCallId: 'call_missing',
          toolName: 'stop_service',
          output: {
            type: 'json',
            value: { error: MISSING_TOOL_RESULT_ERROR },
          },
        },
      ],
    });

    await expect(validateWithSdk(result)).resolves.toBeDefined();
  });

  it('repairs a trailing assistant tool-call at the end of the history', async () => {
    const result = normalizeHistoryWindow([
      buildMessage('user', { content: 'inicia' }),
      buildMessage('assistant', {
        content: '',
        toolCalls: [{ toolCallId: 'call_tail', toolName: 'start_service' }],
      }),
    ]);

    expect(result.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
    expect(result[2]?.parts).toEqual([
      {
        type: 'tool-result',
        toolCallId: 'call_tail',
        toolName: 'start_service',
        output: {
          type: 'json',
          value: { error: MISSING_TOOL_RESULT_ERROR },
        },
      },
    ]);

    await expect(validateWithSdk(result)).resolves.toBeDefined();
  });

  it('ignores provider-executed tool calls', async () => {
    const result = normalizeHistoryWindow([
      buildMessage('user', { content: 'busca' }),
      buildMessage('assistant', {
        content: '',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'call_provider',
            toolName: 'web_search',
            input: {},
            providerExecuted: true,
          },
        ],
      }),
    ]);

    expect(result.map((message) => message.role)).toEqual(['user', 'assistant']);
    await expect(validateWithSdk(result)).resolves.toBeDefined();
  });

  it('normalizes legacy tool-result outputs from parts and parseable content', () => {
    const fromParts = normalizeHistoryWindow([
      buildMessage('user', { content: 'hola' }),
      buildMessage('assistant', {
        content: '',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'call_legacy',
            toolName: 'stop_service',
            input: {},
          },
        ],
      }),
      buildMessage('tool', {
        content: JSON.stringify([
          {
            type: 'tool-result',
            toolCallId: 'call_legacy',
            toolName: 'stop_service',
            output: { error: 'x' },
          },
        ]),
        parts: [
          {
            type: 'tool-result',
            toolCallId: 'call_legacy',
            toolName: 'stop_service',
            output: { error: 'x' },
          },
        ],
      }),
    ]);

    const fromPartsParts = fromParts[2]?.parts as Array<{ output: unknown }> | undefined;
    expect(fromPartsParts?.[0]?.output).toEqual({
      type: 'json',
      value: { error: 'x' },
    });

    const fromContent = normalizeHistoryWindow([
      buildMessage('user', { content: 'hola' }),
      buildMessage('assistant', {
        content: '',
        toolCalls: [{ toolCallId: 'call_content', toolName: 'stop_service' }],
      }),
      buildMessage('tool', {
        content: JSON.stringify([
          {
            type: 'tool-result',
            toolCallId: 'call_content',
            toolName: 'stop_service',
            output: 'plain failure',
          },
        ]),
        parts: null,
      }),
    ]);

    const fromContentParts = fromContent[2]?.parts as Array<{ output: unknown }> | undefined;
    expect(fromContentParts?.[0]?.output).toEqual({
      type: 'json',
      value: 'plain failure',
    });
    expect(JSON.parse(fromContent[2]?.content ?? '[]')).toEqual(fromContent[2]?.parts);
  });

  it('does not alter already typed tool-result outputs', () => {
    const result = normalizeHistoryWindow([
      buildMessage('user', { content: 'hola' }),
      buildMessage('assistant', {
        content: '',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'call_typed',
            toolName: 'read_wiki',
            input: {},
          },
        ],
      }),
      buildMessage('tool', {
        content: JSON.stringify([
          {
            type: 'tool-result',
            toolCallId: 'call_typed',
            toolName: 'read_wiki',
            output: { type: 'text', value: 'ok' },
          },
        ]),
        parts: [
          {
            type: 'tool-result',
            toolCallId: 'call_typed',
            toolName: 'read_wiki',
            output: { type: 'text', value: 'ok' },
          },
        ],
      }),
    ]);

    const resultParts = result[2]?.parts as Array<{ output: unknown }> | undefined;
    expect(resultParts?.[0]?.output).toEqual({
      type: 'text',
      value: 'ok',
    });
  });

  it('returns an empty history unchanged', () => {
    expect(normalizeHistoryWindow([])).toEqual([]);
  });
});
