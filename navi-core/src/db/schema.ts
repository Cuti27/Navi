import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export interface UserQuestionOption {
  id: string;
  label: string;
  description?: string;
}

export interface ScheduleRule {
  hour: number;
  minute: number;
  dayOfWeek?: number;
  dayOfMonth?: number;
}

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  contextSummary: text('context_summary'),
  lastCompactedMessageId: text('last_compacted_message_id'),
  modelOverride: text('model_override'),
  totalInputTokens: integer('total_input_tokens').notNull().default(0),
  totalOutputTokens: integer('total_output_tokens').notNull().default(0),
  lastReadAt: integer('last_read_at', { mode: 'timestamp' }),
  lastAssistantMessageAt: integer('last_assistant_message_at', { mode: 'timestamp' }),
  compactionCheckpoint: text('compaction_checkpoint'),
  branchParentSessionId: text('branch_parent_session_id'),
  branchedFromMessageId: text('branched_from_message_id'),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
});

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant', 'system', 'tool'] }).notNull(),
    content: text('content').notNull(),
    imageUrl: text('image_url'),
    toolCalls: text('tool_calls', { mode: 'json' }),
    /**
     * Structured ModelMessage content parts for assistant tool calls and
     * tool results/approval-responses. Enables HITL round-tripping.
     */
    parts: text('parts', { mode: 'json' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [index('messages_session_created_idx').on(table.sessionId, table.createdAt)],
);

/**
 * Tracks the lifecycle of each HITL tool approval request.
 */
export const toolApprovals = sqliteTable('tool_approvals', {
  id: text('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  toolCallId: text('tool_call_id').notNull(),
  toolName: text('tool_name').notNull(),
  input: text('input', { mode: 'json' }).notNull(),
  description: text('description'),
  status: text('status', { enum: ['pending', 'approved', 'denied'] })
    .notNull()
    .default('pending'),
  reason: text('reason'),
  signature: text('signature'),
  decidedAt: integer('decided_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
});

/**
 * Generated files produced by the model in chat responses. The binary content
 * lives on disk (FILES_DIR) keyed by id; this table tracks metadata and links
 * files to the session that produced them.
 */
export const files = sqliteTable('files', {
  id: text('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  mediaType: text('media_type').notNull(),
  fileName: text('file_name'),
  size: integer('size').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
});

/**
 * Long-term memory index. Source of truth are markdown files under MEMORY_DIR.
 * This table keeps an indexed copy for fast retrieval and FTS5 search.
 */
export const memories = sqliteTable('memories', {
  id: text('id').primaryKey(),
  filePath: text('file_path').notNull().unique(),
  title: text('title').notNull(),
  category: text('category').notNull().default('general'),
  content: text('content').notNull(),
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
  contentHash: text('content_hash').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(strftime('%s', 'now'))`),
});

export const userQuestions = sqliteTable(
  'user_questions',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    toolCallId: text('tool_call_id'),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    options: text('options', { mode: 'json' }).$type<UserQuestionOption[]>().notNull().default([]),
    recommendedOptionId: text('recommended_option_id'),
    allowFreeText: integer('allow_free_text', { mode: 'boolean' }).notNull().default(true),
    requiresTap: integer('requires_tap', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: ['open', 'answered', 'dismissed', 'withdrawn'] })
      .notNull()
      .default('open'),
    selectedOptionId: text('selected_option_id'),
    answerText: text('answer_text'),
    answeredAt: integer('answered_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [index('user_questions_session_status_idx').on(table.sessionId, table.status)],
);

export const scheduledTasks = sqliteTable(
  'scheduled_tasks',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    scheduleKind: text('schedule_kind', {
      enum: ['once', 'daily', 'weekdays', 'weekly', 'monthly'],
    }).notNull(),
    ruleJson: text('rule_json', { mode: 'json' }).$type<ScheduleRule | null>(),
    timezone: text('timezone').notNull().default('UTC'),
    targetSessionId: text('target_session_id').references(() => sessions.id, {
      onDelete: 'set null',
    }),
    notifyOnFinish: integer('notify_on_finish', { mode: 'boolean' }).notNull().default(false),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    nextRunAt: integer('next_run_at', { mode: 'timestamp' }),
    lastRunAt: integer('last_run_at', { mode: 'timestamp' }),
    lastRunStatus: text('last_run_status', { enum: ['success', 'error', 'skipped'] }),
    lastRunSessionId: text('last_run_session_id'),
    lastRunError: text('last_run_error'),
    runCount: integer('run_count').notNull().default(0),
    createdBy: text('created_by', { enum: ['user', 'agent'] })
      .notNull()
      .default('user'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [index('scheduled_tasks_enabled_next_idx').on(table.enabled, table.nextRunAt)],
);

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;

export type ToolApproval = typeof toolApprovals.$inferSelect;
export type NewToolApproval = typeof toolApprovals.$inferInsert;

export type File = typeof files.$inferSelect;
export type NewFile = typeof files.$inferInsert;

export type Memory = typeof memories.$inferSelect;
export type NewMemory = typeof memories.$inferInsert;

export type UserQuestion = typeof userQuestions.$inferSelect;
export type NewUserQuestion = typeof userQuestions.$inferInsert;

export type ScheduledTask = typeof scheduledTasks.$inferSelect;
export type NewScheduledTask = typeof scheduledTasks.$inferInsert;
