import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SkillStore } from '../../../skills/skill-store.js';
import { createSkillRoute } from '../skill.route.js';

describe('createSkillRoute', () => {
  let root: string;
  let store: SkillStore;
  let app: ReturnType<typeof createSkillRoute>;

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'navi-skill-route-'));
    const dir = path.join(root, 'deploy-app');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'SKILL.md'),
      '---\nname: Deploy App\ndescription: Deploy safely\ncommand: deploy\ntags: [ops, deploy]\n---\n# Deploy\n\nRun it.',
      'utf8',
    );
    store = new SkillStore(root);
    await store.reload();
    app = createSkillRoute(store);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('GET /skills returns summaries without markdown content', async () => {
    const res = await app.request('/skills');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      skills: [
        {
          slug: 'deploy-app',
          name: 'Deploy App',
          description: 'Deploy safely',
          command: 'deploy',
          tags: ['ops', 'deploy'],
        },
      ],
      count: 1,
    });
  });

  it('GET /skills/:slug returns the full document or 404', async () => {
    const found = await app.request('/skills/deploy-app');
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({
      slug: 'deploy-app',
      name: 'Deploy App',
      description: 'Deploy safely',
      command: 'deploy',
      tags: ['ops', 'deploy'],
      content: '# Deploy\n\nRun it.',
    });

    const byCommand = await app.request('/skills/deploy');
    expect(byCommand.status).toBe(200);

    const missing = await app.request('/skills/nope');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'Skill no encontrada: nope' });
  });

  it('POST /skills/reload refreshes skills from disk', async () => {
    const dir = path.join(root, 'new-skill');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: New Skill\n---\nBody', 'utf8');

    const res = await app.request('/skills/reload', { method: 'POST' });
    expect(res.status).toBe(200);
    const body: { skills: Array<{ slug: string }>; count: number } = await res.json();
    expect(body.count).toBe(2);
    expect(body.skills.map((s) => s.slug).toSorted()).toEqual(['deploy-app', 'new-skill']);
  });
});
