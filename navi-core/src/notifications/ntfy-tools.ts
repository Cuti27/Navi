import { tool, type Tool } from 'ai';
import { z } from 'zod';
import type { NtfyService } from './ntfy-service.js';

export const NTFY_AUTO_APPROVE_TOOLS: Set<string> = new Set(['notify_send']);

/**
 * Builds the ntfy tool set. Returns an empty object when ntfy is not
 * configured so the tool is not exposed to the model at all.
 */
export function createNtfyTools(ntfyService: NtfyService): Record<string, Tool> {
  if (!ntfyService.isEnabled()) {
    return {};
  }

  return {
    notify_send: tool({
      description:
        'Send a push notification via ntfy ONLY when the user explicitly asks to be notified or to send a notification. Never call proactively without explicit user request.',
      inputSchema: z.object({
        title: z.string().min(1).max(120),
        message: z.string().min(1).max(1000),
        priority: z.enum(['min', 'low', 'default', 'high', 'urgent']).optional(),
        clickUrl: z.string().url().optional(),
        tags: z.array(z.string().max(32)).max(5).optional(),
      }),
      execute: async ({
        title,
        message,
        priority,
        clickUrl,
        tags,
      }: {
        title: string;
        message: string;
        priority?: 'min' | 'low' | 'default' | 'high' | 'urgent';
        clickUrl?: string;
        tags?: string[];
      }) => {
        return ntfyService.send({ title, message, priority, clickUrl, tags });
      },
    }),
  };
}
