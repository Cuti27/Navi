import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MAX_SKILL_BYTES, SkillStore } from '../skill-store.js';

function writeSkill(root: string, dirName: string, content: string): void {
  const dir = path.join(root, dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
}

describe('SkillStore', () => {
  let root: string;
  let skillsDir: string;
  let store: SkillStore;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'navi-skills-'));
    skillsDir = path.join(root, 'skills');
    mkdirSync(skillsDir);
    store = new SkillStore(skillsDir);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('returns an empty list when the skills directory does not exist', async () => {
    const missing = new SkillStore(path.join(root, 'does-not-exist'));
    expect(await missing.reload()).toEqual([]);
    expect(missing.list()).toEqual([]);
    expect(missing.get('anything')).toBeUndefined();
  });

  it('parses frontmatter, filters content from summaries and sorts by name', async () => {
    writeSkill(
      skillsDir,
      'deploy-app',
      [
        '---',
        'name: Zeta Deploy',
        'description: Deploy an application safely',
        'command: /deploy',
        'tags: [ops, deploy]',
        '---',
        '# Deploy',
        '',
        'Run the deployment steps.',
      ].join('\n'),
    );
    writeSkill(
      skillsDir,
      'alpha',
      [
        '---',
        'name: Alpha Skill',
        'description: First alphabetically',
        'tags: one, two',
        '---',
        'Body',
      ].join('\n'),
    );

    const summaries = await store.reload();
    expect(summaries.map((s) => s.name)).toEqual(['Alpha Skill', 'Zeta Deploy']);
    expect(summaries[0]).toEqual({
      slug: 'alpha',
      name: 'Alpha Skill',
      description: 'First alphabetically',
      command: 'alpha',
      tags: ['one', 'two'],
    });
    expect('content' in summaries[0]).toBe(false);

    const doc = store.get('deploy-app');
    expect(doc).toBeDefined();
    expect(doc?.command).toBe('deploy');
    expect(doc?.tags).toEqual(['ops', 'deploy']);
    expect(doc?.content).toBe('# Deploy\n\nRun the deployment steps.');
    expect(store.get('/deploy')?.slug).toBe('deploy-app');
    expect(store.get('DEPLOY')?.slug).toBe('deploy-app');
    expect(store.get('missing')).toBeUndefined();
  });

  it('falls back to slug and first body line when frontmatter is absent', async () => {
    writeSkill(skillsDir, 'plain-skill', '\n# Plain Title\n\nMore details');
    const summaries = await store.reload();
    expect(summaries).toEqual([
      {
        slug: 'plain-skill',
        name: 'plain-skill',
        description: 'Plain Title',
        command: 'plain-skill',
        tags: [],
      },
    ]);
    expect(store.get('plain-skill')?.content).toContain('More details');
  });

  it('ignores oversized skills, dotfiles and invalid directory names', async () => {
    writeSkill(skillsDir, 'good', '---\nname: Good\n---\nok');
    writeSkill(skillsDir, 'too-big', 'x'.repeat(MAX_SKILL_BYTES + 1));
    writeSkill(skillsDir, '.hidden', '---\nname: Hidden\n---\nhidden');
    writeSkill(skillsDir, 'bad name', '---\nname: Bad\n---\nbad');
    mkdirSync(path.join(skillsDir, 'empty-dir'));

    const summaries = await store.reload();
    expect(summaries.map((s) => s.slug)).toEqual(['good']);
  });

  it('rejects symlinked directories and files that escape the skills root', async () => {
    const outside = path.join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'SKILL.md'), '---\nname: Escaped\n---\nsecret', 'utf8');
    symlinkSync(outside, path.join(skillsDir, 'escaped-dir'));

    writeSkill(skillsDir, 'escaped-file', 'placeholder');
    rmSync(path.join(skillsDir, 'escaped-file', 'SKILL.md'));
    symlinkSync(path.join(outside, 'SKILL.md'), path.join(skillsDir, 'escaped-file', 'SKILL.md'));

    const summaries = await store.reload();
    expect(summaries).toEqual([]);
    expect(store.get('escaped-dir')).toBeUndefined();
    expect(store.get('escaped-file')).toBeUndefined();
  });

  it('detects new skills on reload without recreating the store', async () => {
    writeSkill(skillsDir, 'first', '---\nname: First\n---\nbody');
    await store.reload();
    expect(store.list().map((s) => s.slug)).toEqual(['first']);

    writeSkill(skillsDir, 'second', '---\nname: Second\n---\nbody');
    const reloaded = await store.reload();
    expect(reloaded.map((s) => s.slug)).toEqual(['first', 'second']);
    expect(store.get('second')?.name).toBe('Second');
  });

  it('builds a compact prompt index capped at 40 skills', async () => {
    for (let i = 0; i < 42; i++) {
      const suffix = String(i).padStart(2, '0');
      writeSkill(
        skillsDir,
        `skill-${suffix}`,
        `---\nname: Skill ${suffix}\ndescription: Description ${suffix}\ncommand: cmd-${suffix}\n---\nbody`,
      );
    }
    await store.reload();
    const index = store.getPromptIndex();
    const lines = index.split('\n');
    expect(lines).toHaveLength(40);
    expect(lines[0]).toBe('- /cmd-00 — Skill 00: Description 00');
  });
});
