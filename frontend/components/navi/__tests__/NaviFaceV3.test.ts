import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { nextTick } from 'vue';

const mocks = vi.hoisted(() => {
  const setState = vi.fn((_state: string) => true);
  const destroy = vi.fn();
  return {
    setState,
    destroy,
    createAvatar: vi.fn((_target: HTMLElement, _options: Record<string, unknown>) => ({
      setState,
      destroy,
    })),
  };
});

vi.mock('@bible-strong/avatar-web', () => ({
  createAvatar: mocks.createAvatar,
}));

import NaviFaceV3 from '../NaviFaceV3.vue';

describe('NaviFaceV3', () => {
  beforeEach(() => {
    mocks.setState.mockClear();
    mocks.destroy.mockClear();
    mocks.createAvatar.mockClear();
  });

  it('mounts the new avatar engine with the mapped state and custom library', async () => {
    await mountSuspended(NaviFaceV3, { props: { state: 'thinking' } });
    expect(mocks.createAvatar).toHaveBeenCalledTimes(1);
    const [target, options] = mocks.createAvatar.mock.calls[0];
    expect(target).toBeTruthy();
    expect(options.state).toBe('navi-thinking');
    expect(options.character).toMatchObject({ name: 'Navi' });
    expect(options.library).toMatchObject({ states: expect.any(Array) });
  });

  it('maps every NaviFace state to a catalogue or library state', async () => {
    const states = [
      'idle',
      'thinking',
      'tool-calling',
      'awaiting-approval',
      'error',
      'compacting',
    ] as const;
    const expected = [
      'navi-idle',
      'navi-thinking',
      'working',
      'navi-awaiting',
      'navi-error',
      'drowsy',
    ];
    const wrapper = await mountSuspended(NaviFaceV3, { props: { state: 'idle' } });
    for (const state of states.slice(1)) {
      await wrapper.setProps({ state });
      await nextTick();
    }
    const played = mocks.setState.mock.calls.map((c) => c[0]);
    expect(played).toEqual(expected.slice(1));
  });

  it('destroys the avatar on unmount', async () => {
    const wrapper = await mountSuspended(NaviFaceV3, { props: { state: 'idle' } });
    wrapper.unmount();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it('ships a valid v3 character and library definition', async () => {
    const character = (await import('../v3/navi.avatar.json')).default as {
      name: string;
      body: { primary: { width: number }; nodes: Array<{ color?: string }> };
      colors: unknown;
      face: { eyes: { width: number; height: number } };
    };
    expect(character.name).toBe('Navi');
    expect(character.body.primary.width).toBe(152);
    expect(character.colors).toBeTruthy();
    expect(character.face.eyes.width).toBeGreaterThan(character.face.eyes.height);
    expect(character.body.nodes.map((n) => n.color).slice(-2)).toEqual(['#738f8a', '#738f8b']);

    const library = (await import('../v3/navi.library.json')).default as {
      states: Array<{ name: string; clips: string[] }>;
    };
    const stateNames = library.states.map((s) => s.name);
    expect(stateNames).toEqual(['navi-idle', 'navi-thinking', 'navi-awaiting', 'navi-error']);
    expect(library.states.find((s) => s.name === 'navi-idle')?.clips).toEqual(['Idle_B']);
  });

  it('sets the animated body colour for the state', async () => {
    const wrapper = await mountSuspended(NaviFaceV3, { props: { state: 'thinking' } });
    expect(wrapper.element.style.getPropertyValue('--navi-body')).toBe('#4ade80');
  });

  it('sets the decorative ring color for the state', async () => {
    const wrapper = await mountSuspended(NaviFaceV3, { props: { state: 'awaiting-approval' } });
    expect(wrapper.element.style.getPropertyValue('--navi-ring')).toBe('#3b82f6');
  });

  it('does not apply decorative ring when decorations is disabled', async () => {
    const wrapper = await mountSuspended(NaviFaceV3, {
      props: { state: 'error', decorations: false },
    });
    expect(wrapper.classes()).not.toContain('navi-face-v3--decorations');
  });
});
