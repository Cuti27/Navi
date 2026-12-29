import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import MarkdownRenderer from '../MarkdownRenderer.vue';

describe('MarkdownRenderer', () => {
  it('renders plain text', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: 'Hello world' },
    });
    expect(wrapper.text()).toContain('Hello world');
  });

  it('renders bold text', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '**bold** text' },
    });
    expect(wrapper.html()).toContain('<strong>');
  });

  it('renders code blocks', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '`code` here' },
    });
    expect(wrapper.html()).toContain('<code>');
  });

  it('renders links with rel noopener noreferrer', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '[click](https://example.com)' },
    });
    expect(wrapper.html()).toContain('<a href');
    expect(wrapper.html()).toContain('rel="noopener noreferrer"');
  });

  it('opens http preview links in a new tab with target _blank', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '[Abrir preview](http://localhost:3002/p/demo/tok/)' },
    });
    const link = wrapper.find('a');
    expect(link.exists()).toBe(true);
    expect(link.attributes('href')).toBe('http://localhost:3002/p/demo/tok/');
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  });

  it('opens https links in a new tab with target _blank', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '[click](https://example.com)' },
    });
    const link = wrapper.find('a');
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  });

  it('does not add target _blank to mailto links', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '[correo](mailto:navi@example.com)' },
    });
    const link = wrapper.find('a');
    expect(link.exists()).toBe(true);
    expect(link.attributes('target')).toBeUndefined();
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  });

  it('blocks javascript links', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '[xss](javascript:alert(1))' },
    });
    const links = wrapper.findAll('a');
    for (const link of links) {
      expect(link.attributes('href') ?? '').not.toMatch(/^javascript:/i);
    }
    expect(wrapper.html()).not.toContain('href="javascript:');
  });

  it('renders lists', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '- item 1\n- item 2' },
    });
    expect(wrapper.html()).toContain('<ul>');
    expect(wrapper.text()).toContain('item 1');
    expect(wrapper.text()).toContain('item 2');
  });

  it('sanitizes HTML (does not render raw HTML)', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '<script>alert("xss")</script>' },
    });
    expect(wrapper.html()).not.toContain('<script>');
  });

  it('sanitizes event handlers in raw HTML', () => {
    const wrapper = mount(MarkdownRenderer, {
      props: { content: '<img src="x" onerror="alert(1)">' },
    });
    // markdown-it escapes raw HTML, and sanitize-html strips any dangerous
    // attributes if html were enabled. The raw tag must not appear as DOM.
    expect(wrapper.html()).not.toContain('<img');
    expect(wrapper.html()).toContain('&lt;img');
  });
});
