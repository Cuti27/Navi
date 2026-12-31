import { tool, type Tool } from 'ai';
import { z } from 'zod';
import type { SkillStore } from './skill-store.js';

export const SKILL_READ_ONLY_TOOLS: Set<string> = new Set(['load_skill']);

export function createSkillTools(skillStore: SkillStore): Record<string, Tool> {
  return {
    load_skill: tool({
      description:
        'Load the full instructions of a skill by its slug or command name. Use this when the task matches a skill listed in the system prompt.',
      inputSchema: z.object({
        name: z.string().min(1).max(120).describe('Skill slug or command name.'),
      }),
      execute: async ({ name }: { name: string }) => {
        const skill = skillStore.get(name);
        if (!skill) {
          return { error: `Skill no encontrada: ${name}` };
        }
        return skill;
      },
    }),
  };
}
