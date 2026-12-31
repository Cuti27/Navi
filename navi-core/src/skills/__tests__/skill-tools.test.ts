import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SkillStore } from '../skill-store.js';
import { createSkillTools, SKILL_READ_ONLY_TOOLS } from '../skill-tools.js';

type ExecutableTool = {
  inputSchema?: { safeParse: (value: unknown) => { success: boolean } };
  execute?: (input: unknown) => Promise<unknown>;
};

describe('createSkillTools', () => {
  let root: string;
  let store: SkillStore;
  let tools: Record<string, ExecutableTool>;

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'navi-skill-tools-'));
    const dir = path.join(root, 'deploy-app');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'SKILL.md'),
      '---\nname: Deploy App\ndescription: Deploy safely\ncommand: deploy\ntags: [ops]\n---\n# Steps\n\n1. Build',
      'utf8',
    );
    store = new SkillStore(root);
    await store.reload();
    tools = createSkillTools(store) as Record<string, ExecutableTool>;
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('exposes load_skill as a read-only tool with a bounded schema', () => {
    expect(SKILL_READ_ONLY_TOOLS.has('load_skill')).toBe(true);
    expect(SKILL_READ_ONLY_TOOLS.size).toBe(1);
    expect(Object.keys(tools)).toEqual(['load_skill']);
    const schema = tools.load_skill.inputSchema!;
    expect(schema.safeParse({ name: 'deploy' }).success).toBe(true);
    expect(schema.safeParse({ name: '' }).success).toBe(false);
    expect(schema.safeParse({ name: 'x'.repeat(121) }).success).toBe(false);
  });

  it('returns the full document when found by slug or command', async () => {
    const byCommand = await tools.load_skill.execute!({ name: 'deploy' });
    expect(byCommand).toMatchObject({
      slug: 'deploy-app',
      name: 'Deploy App',
      command: 'deploy',
      description: 'Deploy safely',
    });
    expect((byCommand as { content: string }).content).toContain('# Steps');

    const bySlug = await tools.load_skill.execute!({ name: 'deploy-app' });
    expect(bySlug).toEqual(byCommand);
  });

  it('returns an error object when the skill does not exist', async () => {
    const result = await tools.load_skill.execute!({ name: 'missing' });
    expect(result).toEqual({ error: 'Skill no encontrada: missing' });
  });
});
