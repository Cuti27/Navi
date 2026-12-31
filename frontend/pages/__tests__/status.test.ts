import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import type { McpService, McpTool, ProvidersStatus, SkillSummary } from '~/lib/types';

vi.stubGlobal('useRuntimeConfig', () => ({
  public: { apiBase: 'http://localhost:3000/api/v1' },
}));

const mockApi = vi.hoisted(() => ({
  getProvidersStatus: vi.fn(),
  getMcpServices: vi.fn(),
  getMcpTools: vi.fn(),
  toggleMcpTool: vi.fn(),
  getSkills: vi.fn(),
  reloadSkills: vi.fn(),
}));

vi.mock('../../composables/useNaviApi', () => ({
  useNaviApi: () => mockApi,
}));

function buildProviders(overrides: Partial<ProvidersStatus> = {}): ProvidersStatus {
  return {
    assistant: {
      provider: 'opencode',
      model: 'deepseek-v4.1-flash',
      baseUrl: 'https://api.opencode.example',
    },
    coder: {
      provider: 'opencode',
      model: 'deepseek-v4.1-flash',
      baseUrl: null,
      inherited: true,
    },
    vision: {
      provider: 'google',
      model: 'gemini-2.0-flash',
      baseUrl: null,
      inherited: false,
    },
    fallback: null,
    supportedProviders: ['openai', 'anthropic', 'google', 'opencode'],
    stt: {
      provider: 'local',
      enabled: true,
      model: 'Xenova/whisper-base',
      acceptsRawAudio: true,
    },
    ntfy: {
      enabled: true,
      url: 'https://ntfy.sh',
      topic: 'navi-alerts',
    },
    ...overrides,
  };
}

function buildServices(): McpService[] {
  return [
    {
      name: 'isopulse',
      url: 'http://isopulse:3000',
      status: 'connected',
      tools: ['kb_index'],
    },
    { name: 'arr', status: 'disabled', tools: [] },
    { name: 'exa', status: 'error', tools: [], error: 'Missing EXA_API_KEY' },
    { name: 'docs', status: 'connecting', tools: [] },
  ];
}

function buildSkills(): SkillSummary[] {
  return [
    {
      slug: 'deploy',
      name: 'Despliegue',
      description: 'Publica la aplicación en el servidor',
      command: 'deploy',
      tags: ['ops', 'produccion'],
    },
  ];
}

function buildTools(): McpTool[] {
  return [
    {
      name: 'kb_index',
      description: 'Lista páginas del segundo cerebro',
      serverName: 'isopulse',
      enabled: true,
      readOnlyHint: true,
    },
    {
      name: 'arr_search',
      description: 'Busca películas y series',
      serverName: 'arr',
      enabled: false,
    },
  ];
}

describe('status page', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getProvidersStatus.mockResolvedValue(buildProviders());
    mockApi.getMcpServices.mockResolvedValue(buildServices());
    mockApi.getMcpTools.mockResolvedValue(buildTools());
    mockApi.toggleMcpTool.mockImplementation(async (name: string, enabled: boolean) => {
      const tool = buildTools().find((item) => item.name === name);
      return { ...tool!, enabled };
    });
    mockApi.getSkills.mockResolvedValue({ skills: [], count: 0 });
    mockApi.reloadSkills.mockResolvedValue({ skills: [], count: 0 });
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('loads and renders providers, STT, ntfy, MCP services and tools', async () => {
    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(mockApi.getProvidersStatus).toHaveBeenCalledTimes(1);
    expect(mockApi.getMcpServices).toHaveBeenCalledTimes(1);
    expect(mockApi.getMcpTools).toHaveBeenCalledTimes(1);

    const page = wrapper.find('[data-testid="status-page"]');
    expect(page.exists()).toBe(true);
    expect(page.classes()).toContain('blueprint-grid');
    expect(wrapper.find('h1').text()).toBe('Estado');
    expect(wrapper.text()).toContain('SYSTEM // TELEMETRY');
    expect(wrapper.findAll('.tech-panel').length).toBeGreaterThanOrEqual(3);

    const text = wrapper.text();
    expect(text).toContain('Assistant');
    expect(text).toContain('deepseek-v4.1-flash');
    expect(text).toContain('Coder');
    expect(text).toContain('HEREDADO');
    expect(text).toContain('Vision');
    expect(text).toContain('gemini-2.0-flash');
    expect(text).toContain('Fallback');
    expect(text).toContain('SIN CONFIGURAR');
    expect(text).toContain('Transcripción (STT)');
    expect(text).toContain('Xenova/whisper-base');
    expect(text).toContain('AUDIO RAW');
    expect(text).toContain('Notificaciones (ntfy)');
    expect(text).toContain('https://ntfy.sh');
    expect(text).toContain('navi-alerts');
    expect(text).toContain('Solo bajo petición explícita');
    expect(text).toContain('Servidores MCP y Herramientas');
    expect(text).toContain('isopulse');
    expect(text).toContain('CONNECTED');
    expect(text).toContain('DISABLED');
    expect(text).toContain('ERROR');
    expect(text).toContain('CONNECTING');
    expect(text).toContain('Missing EXA_API_KEY');
    expect(text).toContain('kb_index');
    expect(text).toContain('LECTURA');
    expect(text).toContain('Lista páginas del segundo cerebro');
    expect(text).toContain('arr_search');
    expect(text).toContain('Busca películas y series');

    const switches = wrapper.findAll('[role="switch"]');
    expect(switches).toHaveLength(2);
    expect(switches[0].attributes('aria-checked')).toBe('true');
    expect(switches[1].attributes('aria-checked')).toBe('false');
  });

  it('renders disabled STT/ntfy and a configured fallback provider', async () => {
    mockApi.getProvidersStatus.mockResolvedValue(
      buildProviders({
        fallback: {
          provider: 'anthropic',
          model: 'claude-sonnet',
          baseUrl: null,
        },
        vision: {
          provider: 'opencode',
          model: 'deepseek-v4.1-flash',
          baseUrl: null,
          inherited: true,
        },
        stt: {
          provider: 'disabled' as const,
          enabled: false,
          model: null,
          acceptsRawAudio: false,
        },
        ntfy: { enabled: false, url: null, topic: null },
      }),
    );

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="stt-status"]').text()).toBe('DESHABILITADO');
    expect(wrapper.find('[data-testid="ntfy-status"]').text()).toBe('DESHABILITADO');
    expect(wrapper.find('[data-testid="stt-raw-audio"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="provider-vision-inherited"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="provider-fallback"]').text()).toContain('anthropic');
    expect(wrapper.find('[data-testid="provider-fallback"]').text()).toContain('claude-sonnet');
    expect(wrapper.text()).toContain('Solo bajo petición explícita');
  });

  it('toggles an MCP tool and sends the new state to the API', async () => {
    mockApi.toggleMcpTool.mockResolvedValue({
      ...buildTools()[1],
      enabled: true,
    });

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    const toolRow = wrapper.find('[data-testid="mcp-tool-arr_search"]');
    const toggle = toolRow.find('[role="switch"]');
    expect(toggle.attributes('aria-checked')).toBe('false');

    await toggle.trigger('click');
    await flushPromises();

    expect(mockApi.toggleMcpTool).toHaveBeenCalledWith('arr_search', true);
    expect(toolRow.find('[role="switch"]').attributes('aria-checked')).toBe('true');
    expect(toolRow.find('[data-testid="mcp-tool-error"]').exists()).toBe(false);
  });

  it('rolls back the MCP tool switch and shows an inline error when toggling fails', async () => {
    mockApi.toggleMcpTool.mockRejectedValue(new Error('network down'));

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    const toolRow = wrapper.find('[data-testid="mcp-tool-arr_search"]');
    const toggle = toolRow.find('[role="switch"]');
    expect(toggle.attributes('aria-checked')).toBe('false');

    await toggle.trigger('click');
    await flushPromises();

    expect(mockApi.toggleMcpTool).toHaveBeenCalledWith('arr_search', true);
    expect(toolRow.find('[role="switch"]').attributes('aria-checked')).toBe('false');
    const error = toolRow.find('[data-testid="mcp-tool-error"]');
    expect(error.exists()).toBe(true);
    expect(error.text()).toContain('No se pudo actualizar la herramienta');
  });

  it('shows an error state when loading fails and retries on refresh', async () => {
    mockApi.getProvidersStatus.mockRejectedValueOnce(new Error('offline'));

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="status-error"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('No se pudo cargar el estado del sistema');

    const retry = wrapper
      .find('[data-testid="status-error"]')
      .findAll('button')
      .find((button) => button.text().includes('Reintentar'));
    expect(retry).toBeTruthy();
    await retry!.trigger('click');
    await flushPromises();

    expect(mockApi.getProvidersStatus).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="status-models"]').exists()).toBe(true);
  });

  it('renders selectable models when available', async () => {
    mockApi.getProvidersStatus.mockResolvedValue(
      buildProviders({
        selectableModels: [
          {
            id: 'opencode/deepseek-v4.1-flash',
            provider: 'opencode',
            model: 'deepseek-v4.1-flash',
            label: 'DeepSeek Flash',
            role: 'assistant',
          },
          {
            id: 'google/gemini-2.0-flash',
            provider: 'google',
            model: 'gemini-2.0-flash',
            label: 'Gemini Flash',
          },
        ],
      }),
    );

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    const block = wrapper.find('[data-testid="status-selectable-models"]');
    expect(block.exists()).toBe(true);
    expect(block.text()).toContain('DeepSeek Flash');
    expect(block.text()).toContain('opencode/deepseek-v4.1-flash');
    expect(block.text()).toContain('assistant');
    expect(block.text()).toContain('Gemini Flash');
    expect(block.text()).toContain('google/gemini-2.0-flash');
  });

  it('hides selectable models and vocabulary badge when there is nothing to show', async () => {
    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="status-selectable-models"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="stt-vocabulary-badge"]').exists()).toBe(false);
  });

  it('shows the STT vocabulary badge when vocabularyCount is positive', async () => {
    mockApi.getProvidersStatus.mockResolvedValue(
      buildProviders({
        stt: {
          provider: 'local',
          enabled: true,
          model: 'Xenova/whisper-base',
          acceptsRawAudio: true,
          vocabularyCount: 42,
        },
      }),
    );

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    const badge = wrapper.find('[data-testid="stt-vocabulary-badge"]');
    expect(badge.exists()).toBe(true);
    expect(badge.text()).toContain('VOCABULARIO: 42');
  });

  it('renders HITL rules for MCP services in compact mono lines', async () => {
    mockApi.getMcpServices.mockResolvedValue([
      {
        name: 'isopulse',
        status: 'connected',
        tools: ['kb_index'],
        rules: {
          allowTools: ['kb_index', 'kb_search'],
          denyTools: ['kb_delete'],
          autoApproveTools: ['kb_get_page'],
        },
      },
    ]);

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    const service = wrapper.find('[data-testid="mcp-service-isopulse"]');
    expect(service.exists()).toBe(true);
    expect(service.find('[data-testid="mcp-rule-allow"]').text()).toContain('ALLOW');
    expect(service.find('[data-testid="mcp-rule-allow"]').text()).toContain('kb_search');
    expect(service.find('[data-testid="mcp-rule-deny"]').text()).toContain('DENY');
    expect(service.find('[data-testid="mcp-rule-deny"]').text()).toContain('kb_delete');
    expect(service.find('[data-testid="mcp-rule-auto"]').text()).toContain('AUTO');
    expect(service.find('[data-testid="mcp-rule-auto"]').text()).toContain('kb_get_page');
  });

  it('loads and renders skills with command, description and tags', async () => {
    mockApi.getSkills.mockResolvedValue({ skills: buildSkills(), count: 1 });

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(mockApi.getSkills).toHaveBeenCalledTimes(1);
    const section = wrapper.find('[data-testid="status-skills"]');
    expect(section.exists()).toBe(true);
    expect(section.text()).toContain('/deploy');
    expect(section.text()).toContain('Despliegue');
    expect(section.text()).toContain('Publica la aplicación en el servidor');
    expect(section.text()).toContain('ops');
    expect(section.text()).toContain('produccion');
  });

  it('shows a clean empty state when no skills are loaded', async () => {
    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="skills-empty"]').text()).toBe(
      'Sin skills cargadas en SKILLS_DIR.',
    );
  });

  it('keeps the main status when skills loading fails', async () => {
    mockApi.getSkills.mockRejectedValue(new Error('skills down'));

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    expect(wrapper.find('[data-testid="status-models"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="skills-error"]').text()).toContain(
      'No se pudieron cargar las skills',
    );
  });

  it('reloads skills from the status section', async () => {
    mockApi.reloadSkills.mockResolvedValue({ skills: buildSkills(), count: 1 });

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    await wrapper.find('[data-testid="reload-skills-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.reloadSkills).toHaveBeenCalledTimes(1);
    const section = wrapper.find('[data-testid="status-skills"]');
    expect(section.text()).toContain('/deploy');
    expect(section.text()).toContain('Despliegue');
    expect(wrapper.find('[data-testid="reload-skills-error"]').exists()).toBe(false);
  });

  it('shows an inline error when reloading skills fails', async () => {
    mockApi.getSkills.mockResolvedValue({ skills: buildSkills(), count: 1 });
    mockApi.reloadSkills.mockRejectedValue(new Error('reload failed'));

    const { default: StatusPage } = await import('../../pages/status.vue');
    const wrapper = await mountSuspended(StatusPage);
    await flushPromises();

    await wrapper.find('[data-testid="reload-skills-button"]').trigger('click');
    await flushPromises();

    expect(mockApi.reloadSkills).toHaveBeenCalledTimes(1);
    const error = wrapper.find('[data-testid="reload-skills-error"]');
    expect(error.exists()).toBe(true);
    expect(error.text()).toContain('No se pudieron recargar las skills');
    expect(wrapper.find('[data-testid="status-skills"]').text()).toContain('/deploy');
  });
});
