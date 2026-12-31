import { describe, it, expect } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import QuestionCard from '../QuestionCard.vue';
import type { UserQuestion } from '~/lib/types';

function buildQuestion(overrides: Partial<UserQuestion> = {}): UserQuestion {
  return {
    id: 'question-1',
    sessionId: 'session-1',
    title: '¿Qué estilo prefieres?',
    prompt: 'Elige una de las opciones propuestas.',
    options: [
      { id: 'opt-a', label: 'Minimalista', description: 'Menos elementos visuales' },
      { id: 'opt-b', label: 'Detallado', description: 'Más información en pantalla' },
    ],
    recommendedOptionId: 'opt-a',
    allowFreeText: true,
    requiresTap: false,
    status: 'open',
    createdAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('QuestionCard', () => {
  it('renders the micro-header, title, prompt, options and recommended badge', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: { question: buildQuestion() },
    });

    expect(wrapper.text()).toContain('PREGUNTA // ASK_USER');
    expect(wrapper.text()).toContain('¿Qué estilo prefieres?');
    expect(wrapper.text()).toContain('Elige una de las opciones propuestas.');
    const options = wrapper.findAll('[data-testid="question-option"]');
    expect(options).toHaveLength(2);
    expect(options[0].text()).toContain('Minimalista');
    expect(options[0].text()).toContain('RECOMENDADA');
    expect(options[1].text()).not.toContain('RECOMENDADA');
  });

  it('highlights the selected option and emits the selected option id', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: { question: buildQuestion() },
    });

    const options = wrapper.findAll('[data-testid="question-option"]');
    await options[1].trigger('click');

    expect(options[1].classes()).toContain('border-primary');
    expect(options[1].classes()).toContain('bg-primary/10');
    expect(options[1].attributes('aria-pressed')).toBe('true');

    await wrapper.find('[data-testid="question-answer-button"]').trigger('click');
    expect(wrapper.emitted('answer')).toEqual([[{ selectedOptionId: 'opt-b' }]]);
  });

  it('requires selecting an option when requiresTap is true even with free text', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: {
        question: buildQuestion({ requiresTap: true, allowFreeText: true }),
      },
    });

    const answerButton = wrapper.find('[data-testid="question-answer-button"]');
    expect(answerButton.attributes('disabled')).toBeDefined();

    await wrapper.find('[data-testid="question-free-text"]').setValue('Respuesta libre');
    expect(answerButton.attributes('disabled')).toBeDefined();
    await wrapper.find('[data-testid="question-option"]').trigger('click');
    expect(answerButton.attributes('disabled')).toBeUndefined();

    await answerButton.trigger('click');
    expect(wrapper.emitted('answer')).toEqual([
      [{ selectedOptionId: 'opt-a', answerText: 'Respuesta libre' }],
    ]);
  });

  it('hides free text input and requires an option when allowFreeText is false', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: {
        question: buildQuestion({ allowFreeText: false }),
      },
    });

    expect(wrapper.find('[data-testid="question-free-text"]').exists()).toBe(false);
    const answerButton = wrapper.find('[data-testid="question-answer-button"]');
    expect(answerButton.attributes('disabled')).toBeDefined();

    await wrapper.findAll('[data-testid="question-option"]')[0].trigger('click');
    expect(answerButton.attributes('disabled')).toBeUndefined();

    await answerButton.trigger('click');
    expect(wrapper.emitted('answer')).toEqual([[{ selectedOptionId: 'opt-a' }]]);
  });

  it('emits free text answers when no option is selected and tap is not required', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: {
        question: buildQuestion({ requiresTap: false, allowFreeText: true }),
      },
    });

    const answerButton = wrapper.find('[data-testid="question-answer-button"]');
    expect(answerButton.attributes('disabled')).toBeDefined();

    await wrapper.find('[data-testid="question-free-text"]').setValue('  Texto propio  ');
    expect(answerButton.attributes('disabled')).toBeUndefined();

    await answerButton.trigger('click');
    expect(wrapper.emitted('answer')).toEqual([[{ answerText: 'Texto propio' }]]);
  });

  it('emits dismiss when clicking Descartar', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: { question: buildQuestion() },
    });

    await wrapper.find('[data-testid="question-dismiss-button"]').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });

  it('disables interactions when disabled prop is true', async () => {
    const wrapper = await mountSuspended(QuestionCard, {
      props: { question: buildQuestion(), disabled: true },
    });

    expect(
      wrapper.find('[data-testid="question-answer-button"]').attributes('disabled'),
    ).toBeDefined();
    expect(wrapper.find('[data-testid="question-option"]').attributes('disabled')).toBeDefined();
  });
});
