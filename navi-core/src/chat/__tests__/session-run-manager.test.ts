import { describe, it, expect, vi } from 'vitest';
import {
  SessionRunManager,
  RunConflictError,
  type SessionStatusEvent,
} from '../session-run-manager.js';

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  return output;
}

describe('SessionRunManager', () => {
  it('cancelling a subscriber does not abort the run', async () => {
    const manager = new SessionRunManager();
    const run = manager.startRun('session-1');
    const stream = manager.subscribe('session-1');
    const reader = stream.getReader();

    await reader.cancel();

    expect(run.abortController.signal.aborted).toBe(false);
    expect(manager.getActiveRun('session-1')).not.toBeNull();
    // Emitting after the subscriber left must not throw.
    manager.emitFrame('session-1', 'message', 'sigue');
    expect(manager.getActiveRun('session-1')?.accumulatedText).toBe('sigue');
  });

  it('replays snapshot state and delivers live frames until done', async () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');

    manager.emitFrame('session-1', 'message', 'Hola ');
    manager.emitFrame('session-1', 'status', { phase: 'tool', message: 'Ejecutando tool...' });
    manager.emitFrame('session-1', 'tool-result', {
      toolCallId: 'call-1',
      toolName: 'test_tool',
      output: { ok: true },
    });
    manager.emitFrame('session-1', 'file', {
      id: 'file-1',
      mediaType: 'image/png',
      url: '/api/v1/files/file-1',
    });

    const stream = manager.subscribe('session-1');
    manager.emitFrame('session-1', 'message', 'mundo');
    manager.finishRun('session-1', 'complete', 0);

    const output = await readStream(stream);
    expect(output).toContain('event: tool-result');
    expect(output).toContain('"toolCallId":"call-1"');
    expect(output).toContain('event: file');
    expect(output).toContain('"id":"file-1"');
    expect(output).toContain('data: "Hola "');
    expect(output).toContain('event: status');
    expect(output).toContain('"message":"Ejecutando tool..."');
    expect(output).toContain('data: "mundo"');
    expect(output).toContain('"reason":"complete"');

    expect(output.indexOf('event: tool-result')).toBeLessThan(output.indexOf('event: file'));
    expect(output.indexOf('event: file')).toBeLessThan(output.indexOf('data: "Hola "'));
    expect(output.indexOf('data: "Hola "')).toBeLessThan(output.indexOf('event: status'));
    expect(output.indexOf('event: status')).toBeLessThan(output.indexOf('data: "mundo"'));
    expect(output.indexOf('data: "mundo"')).toBeLessThan(output.indexOf('event: done'));
  });

  it('returns a completed done frame when subscribing without an active run', async () => {
    const manager = new SessionRunManager();
    const output = await readStream(manager.subscribe('missing-session'));
    expect(output).toBe('event: done\ndata: {"reason":"complete","pendingCount":0}\n\n');
  });

  it('cancelRun aborts the run and allows finishing as cancelled', async () => {
    const manager = new SessionRunManager();
    const run = manager.startRun('session-1');
    const stream = manager.subscribe('session-1');

    expect(manager.cancelRun('session-1')).toBe(true);
    expect(run.abortController.signal.aborted).toBe(true);
    expect(run.abortController.signal.reason).toBe('user_cancelled');

    manager.finishRun('session-1', 'cancelled', 0);
    const output = await readStream(stream);
    expect(output).toContain('"reason":"cancelled"');
    expect(manager.getActiveRun('session-1')).toBeNull();
    expect(manager.cancelRun('session-1')).toBe(false);
  });

  it('rejects a second active run for the same session with 409', () => {
    const manager = new SessionRunManager();
    manager.startRun('session-1');

    let error: unknown;
    try {
      manager.startRun('session-1');
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(RunConflictError);
    expect((error as RunConflictError).status).toBe(409);
  });

  it('notifies global listeners on state transitions and supports unsubscribing', () => {
    const manager = new SessionRunManager();
    const events: SessionStatusEvent[] = [];
    const unsubscribe = manager.subscribeGlobalEvents((ev) => events.push(ev));

    manager.startRun('session-1');
    manager.emitFrame('session-1', 'status', { phase: 'tool', message: 'Usando herramienta...' });
    manager.emitFrame('session-1', 'tool-approval-request', {
      approvalId: 'approval-1',
      toolCallId: 'call-1',
      toolName: 'test_tool',
      input: {},
      description: "Navi quiere ejecutar 'test_tool'",
    });
    manager.emitFrame('session-1', 'error', { message: 'fallo' });
    manager.finishRun('session-1', 'complete', 0);

    expect(events.map((ev) => ev.runState)).toEqual([
      'thinking',
      'tool-calling',
      'awaiting-approval',
      'error',
      'idle',
    ]);
    expect(events[0]).toEqual({
      sessionId: 'session-1',
      runState: 'thinking',
      statusMessage: 'Pensando...',
    });
    expect(events[1]?.statusMessage).toBe('Usando herramienta...');

    unsubscribe();
    const before = events.length;
    manager.startRun('session-2');
    expect(events).toHaveLength(before);
  });

  it('updates notifyOnFinish only for active runs and exposes defensive snapshots', () => {
    const manager = new SessionRunManager();
    expect(manager.setNotifyOnFinish('session-1', true)).toEqual({
      active: false,
      notifyOnFinish: false,
    });

    manager.startRun('session-1');
    expect(manager.setNotifyOnFinish('session-1', true)).toEqual({
      active: true,
      notifyOnFinish: true,
    });

    const snapshot = manager.getActiveRun('session-1');
    expect(snapshot?.notifyOnFinish).toBe(true);
    snapshot!.files.push({ id: 'mutated', mediaType: 'image/png', url: '/x' });
    expect(manager.getActiveRun('session-1')?.files).toEqual([]);

    const states = manager.getSessionStates();
    expect(states.get('session-1')).toEqual({
      state: 'thinking',
      statusMessage: 'Pensando...',
    });

    const finishSpy = vi.fn();
    manager.subscribeGlobalEvents(finishSpy);
    const finished = manager.finishRun('session-1', 'awaiting-approval', 2);
    expect(finished.notifyOnFinish).toBe(true);
    expect(finishSpy).toHaveBeenCalledWith({
      sessionId: 'session-1',
      runState: 'awaiting-approval',
      statusMessage: null,
    });
  });
});
