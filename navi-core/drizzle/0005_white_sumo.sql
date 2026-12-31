CREATE TABLE `scheduled_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`prompt` text NOT NULL,
	`schedule_kind` text NOT NULL,
	`rule_json` text,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`target_session_id` text,
	`notify_on_finish` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`next_run_at` integer,
	`last_run_at` integer,
	`last_run_status` text,
	`last_run_session_id` text,
	`last_run_error` text,
	`run_count` integer DEFAULT 0 NOT NULL,
	`created_by` text DEFAULT 'user' NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	FOREIGN KEY (`target_session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `scheduled_tasks_enabled_next_idx` ON `scheduled_tasks` (`enabled`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `user_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`tool_call_id` text,
	`title` text NOT NULL,
	`prompt` text NOT NULL,
	`options` text DEFAULT '[]' NOT NULL,
	`recommended_option_id` text,
	`allow_free_text` integer DEFAULT true NOT NULL,
	`requires_tap` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`selected_option_id` text,
	`answer_text` text,
	`answered_at` integer,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_questions_session_status_idx` ON `user_questions` (`session_id`,`status`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `model_override` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `total_input_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `total_output_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `last_read_at` integer;--> statement-breakpoint
ALTER TABLE `sessions` ADD `last_assistant_message_at` integer;--> statement-breakpoint
ALTER TABLE `sessions` ADD `compaction_checkpoint` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `branch_parent_session_id` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `branched_from_message_id` text;