import { describe, it, expect } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import type { Session } from '~/lib/types';
import SessionItem from '../SessionItem.vue';

describe('SessionItem', () => {
  const session: Session = {
    id: 's1',
    title: 'Test Chat',
    contextSummary: null,
    createdAt: '2026-07-13T10:00:00.000Z',
    updatedAt: '2026-07-13T12:00:00.000Z',
  };

  it('renders session title', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session },
    });
    expect(wrapper.text()).toContain('Test Chat');
  });

  it('renders formatted date with tabular numbers', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session },
    });
    expect(wrapper.text()).toContain('2026');
    const date = wrapper.find('[data-testid="session-item"] .tabular-nums');
    expect(date.exists()).toBe(true);
  });

  it('renders a root container with sibling buttons and no nested buttons', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session },
    });
    const root = wrapper.find('[data-testid="session-item"]');
    expect(root.exists()).toBe(true);
    expect(root.element.tagName).toBe('DIV');
    expect(wrapper.find('[data-testid="session-select-button"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="session-delete-button"]').exists()).toBe(true);
    expect(wrapper.findAll('button button')).toHaveLength(0);
  });

  it('emits select on select button click', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session },
    });
    await wrapper.find('[data-testid="session-select-button"]').trigger('click');
    expect(wrapper.emitted('select')).toHaveLength(1);
    expect(wrapper.emitted('select')![0]).toEqual(['s1']);
  });

  it('emits delete without emitting select on delete button click', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session },
    });
    await wrapper.find('[data-testid="session-delete-button"]').trigger('click');
    expect(wrapper.emitted('delete')).toHaveLength(1);
    expect(wrapper.emitted('delete')![0]).toEqual(['s1']);
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('applies active styling on the root container when active is true', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session, active: true },
    });
    const root = wrapper.find('[data-testid="session-item"]');
    expect(root.classes()).toContain('bg-accent');
    expect(root.classes()).toContain('border-ring');
  });

  it('applies inactive styling on the root container when active is false', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session, active: false },
    });
    const root = wrapper.find('[data-testid="session-item"]');
    expect(root.classes()).toContain('bg-card');
    expect(root.classes()).toContain('border-border');
  });

  it('renders TRABAJANDO with status message while thinking', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: {
          ...session,
          runState: 'thinking',
          statusMessage: 'Leyendo archivos del proyecto',
        },
      },
    });
    expect(wrapper.text()).toContain('TRABAJANDO');
    expect(wrapper.text()).toContain('Leyendo archivos del proyecto');
    const dot = wrapper.find('[data-testid="session-live-dot"]');
    expect(dot.classes()).toContain('bg-primary');
    expect(dot.classes()).toContain('animate-pulse');
    expect(dot.classes()).toContain('h-1.5');
    expect(dot.classes()).toContain('w-1.5');
  });

  it('renders TRABAJANDO while tool-calling', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: {
          ...session,
          runState: 'tool-calling',
          statusMessage: 'Ejecutando búsqueda',
        },
      },
    });
    expect(wrapper.text()).toContain('TRABAJANDO');
    expect(wrapper.text()).toContain('Ejecutando búsqueda');
  });

  it('renders APROBACIÓN when awaiting approval', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: { ...session, runState: 'awaiting-approval' },
      },
    });
    expect(wrapper.text()).toContain('APROBACIÓN');
    const dot = wrapper.find('[data-testid="session-live-dot"]');
    expect(dot.classes()).toContain('bg-amber-600');
    expect(dot.classes()).toContain('animate-pulse');
  });

  it('renders APROBACIÓN when there are pending approvals', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: { ...session, runState: 'idle', pendingApprovalsCount: 2 },
      },
    });
    expect(wrapper.text()).toContain('APROBACIÓN');
  });

  it('renders ERROR when runState is error', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: { ...session, runState: 'error' },
      },
    });
    expect(wrapper.text()).toContain('ERROR');
    const dot = wrapper.find('[data-testid="session-live-dot"]');
    expect(dot.classes()).toContain('bg-destructive');
  });

  it('does not render live status when idle without pending approvals', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: { ...session, runState: 'idle', pendingApprovalsCount: 0 },
      },
    });
    expect(wrapper.find('[data-testid="session-live-status"]').exists()).toBe(false);
  });

  it('renders the SIN LEER badge only when unread is true', async () => {
    const unreadWrapper = await mountSuspended(SessionItem, {
      props: { session: { ...session, unread: true } },
    });
    const badge = unreadWrapper.find('[data-testid="session-unread-badge"]');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toBe('SIN LEER');
    expect(unreadWrapper.find('[data-testid="session-question-badge"]').exists()).toBe(false);
    expect(unreadWrapper.find('[data-testid="session-branch-badge"]').exists()).toBe(false);

    const readWrapper = await mountSuspended(SessionItem, {
      props: { session: { ...session, unread: false } },
    });
    expect(readWrapper.find('[data-testid="session-unread-badge"]').exists()).toBe(false);
  });

  it('renders the PREGUNTA badge when openQuestionsCount is greater than zero', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session: { ...session, openQuestionsCount: 2 } },
    });
    const badge = wrapper.find('[data-testid="session-question-badge"]');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toBe('PREGUNTA');

    const zeroWrapper = await mountSuspended(SessionItem, {
      props: { session: { ...session, openQuestionsCount: 0 } },
    });
    expect(zeroWrapper.find('[data-testid="session-question-badge"]').exists()).toBe(false);
  });

  it('renders the Rama indicator when branchParentSessionId is present', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: { session: { ...session, branchParentSessionId: 'parent-1' } },
    });
    const badge = wrapper.find('[data-testid="session-branch-badge"]');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toContain('Rama');

    const rootWrapper = await mountSuspended(SessionItem, {
      props: { session: { ...session, branchParentSessionId: null } },
    });
    expect(rootWrapper.find('[data-testid="session-branch-badge"]').exists()).toBe(false);
  });

  it('renders all badges without nested buttons', async () => {
    const wrapper = await mountSuspended(SessionItem, {
      props: {
        session: {
          ...session,
          unread: true,
          openQuestionsCount: 1,
          branchParentSessionId: 'parent-1',
        },
      },
    });
    expect(wrapper.find('[data-testid="session-unread-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="session-question-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="session-branch-badge"]').exists()).toBe(true);
    expect(wrapper.findAll('button button')).toHaveLength(0);
  });
});
