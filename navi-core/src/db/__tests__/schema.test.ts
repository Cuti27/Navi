import { describe, it, expect } from 'vitest';
import {
  sessions,
  messages,
  toolApprovals,
  memories,
  userQuestions,
  scheduledTasks,
} from '../schema.js';

describe('schema', () => {
  it('sessions table has the expected columns', () => {
    const columns = Object.keys(sessions);
    expect(columns).toContain('id');
    expect(columns).toContain('title');
    expect(columns).toContain('contextSummary');
    expect(columns).toContain('lastCompactedMessageId');
    expect(columns).toContain('modelOverride');
    expect(columns).toContain('totalInputTokens');
    expect(columns).toContain('totalOutputTokens');
    expect(columns).toContain('lastReadAt');
    expect(columns).toContain('lastAssistantMessageAt');
    expect(columns).toContain('compactionCheckpoint');
    expect(columns).toContain('branchParentSessionId');
    expect(columns).toContain('branchedFromMessageId');
    expect(columns).toContain('createdAt');
    expect(columns).toContain('updatedAt');
  });

  it('sessions have token counter defaults at zero', () => {
    expect(sessions.totalInputTokens.default).toBe(0);
    expect(sessions.totalOutputTokens.default).toBe(0);
    expect(sessions.totalInputTokens.notNull).toBe(true);
    expect(sessions.totalOutputTokens.notNull).toBe(true);
  });

  it('userQuestions table has expected columns and defaults', () => {
    const columns = Object.keys(userQuestions);
    expect(columns).toContain('id');
    expect(columns).toContain('sessionId');
    expect(columns).toContain('toolCallId');
    expect(columns).toContain('title');
    expect(columns).toContain('prompt');
    expect(columns).toContain('options');
    expect(columns).toContain('recommendedOptionId');
    expect(columns).toContain('allowFreeText');
    expect(columns).toContain('requiresTap');
    expect(columns).toContain('status');
    expect(columns).toContain('selectedOptionId');
    expect(columns).toContain('answerText');
    expect(columns).toContain('answeredAt');
    expect(columns).toContain('createdAt');
    expect(userQuestions.status.enumValues).toEqual(['open', 'answered', 'dismissed', 'withdrawn']);
    expect(userQuestions.status.default).toBe('open');
    expect(userQuestions.allowFreeText.default).toBe(true);
    expect(userQuestions.requiresTap.default).toBe(false);
    expect(userQuestions.options.default).toEqual([]);
    expect(userQuestions.createdAt.default).toBeDefined();
  });

  it('scheduledTasks table has expected columns and defaults', () => {
    const columns = Object.keys(scheduledTasks);
    expect(columns).toContain('id');
    expect(columns).toContain('title');
    expect(columns).toContain('prompt');
    expect(columns).toContain('scheduleKind');
    expect(columns).toContain('ruleJson');
    expect(columns).toContain('timezone');
    expect(columns).toContain('targetSessionId');
    expect(columns).toContain('notifyOnFinish');
    expect(columns).toContain('enabled');
    expect(columns).toContain('nextRunAt');
    expect(columns).toContain('lastRunAt');
    expect(columns).toContain('lastRunStatus');
    expect(columns).toContain('lastRunSessionId');
    expect(columns).toContain('lastRunError');
    expect(columns).toContain('runCount');
    expect(columns).toContain('createdBy');
    expect(columns).toContain('createdAt');
    expect(columns).toContain('updatedAt');
    expect(scheduledTasks.scheduleKind.enumValues).toEqual([
      'once',
      'daily',
      'weekdays',
      'weekly',
      'monthly',
    ]);
    expect(scheduledTasks.lastRunStatus.enumValues).toEqual(['success', 'error', 'skipped']);
    expect(scheduledTasks.createdBy.enumValues).toEqual(['user', 'agent']);
    expect(scheduledTasks.createdBy.default).toBe('user');
    expect(scheduledTasks.timezone.default).toBe('UTC');
    expect(scheduledTasks.enabled.default).toBe(true);
    expect(scheduledTasks.notifyOnFinish.default).toBe(false);
    expect(scheduledTasks.runCount.default).toBe(0);
    expect(scheduledTasks.createdAt.default).toBeDefined();
    expect(scheduledTasks.updatedAt.default).toBeDefined();
  });

  it('messages table references sessions', () => {
    const foreignKeys = messages['_' as keyof typeof messages];
    expect(Object.keys(messages)).toContain('sessionId');
  });

  it('messages table has role enum columns', () => {
    const columns = Object.keys(messages);
    expect(columns).toContain('role');
    expect(columns).toContain('content');
    expect(columns).toContain('parts');
    expect(columns).toContain('toolCalls');
    expect(columns).toContain('imageUrl');
  });

  it('toolApprovals table has status enum', () => {
    const columns = Object.keys(toolApprovals);
    expect(columns).toContain('status');
    expect(columns).toContain('reason');
    expect(columns).toContain('signature');
    expect(columns).toContain('decidedAt');
  });

  it('memories table has contentHash for dedup', () => {
    const columns = Object.keys(memories);
    expect(columns).toContain('contentHash');
    expect(columns).toContain('filePath');
    expect(columns).toContain('tags');
  });

  it('sessions have default timestamps', () => {
    const createdAtDefault = sessions.createdAt['default'];
    expect(createdAtDefault).toBeDefined();
    const updatedAtDefault = sessions.updatedAt['default'];
    expect(updatedAtDefault).toBeDefined();
  });
});
