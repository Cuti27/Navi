import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DynamicSystemPromptBuilder } from '../dynamic-system-prompt.js';

vi.mock('node:os', () => ({
  hostname: () => 'test-host',
  networkInterfaces: () => ({
    eth0: [
      {
        family: 'IPv4',
        address: '192.168.1.10',
        internal: false,
      },
    ],
  }),
}));

function createMockToolExecutor() {
  return {
    connect: vi.fn(),
    getActiveServices: () => [
      { name: 'test-service', url: 'http://test', status: 'connected' as const, tools: ['tool1'] },
    ],
    getAvailableTools: () => [],
    getEnabledTools: () => Promise.resolve({}),
    setToolEnabled: vi.fn(),
    isToolReadOnly: () => false,
  };
}

describe('DynamicSystemPromptBuilder', () => {
  let builder: DynamicSystemPromptBuilder;

  beforeEach(() => {
    builder = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi, un asistente útil.',
      toolExecutor: createMockToolExecutor(),
    });
  });

  it('builds a system prompt containing the base prompt', () => {
    const result = builder.build();
    expect(result).toContain('Eres Navi, un asistente útil.');
  });

  it('includes environment context', () => {
    const result = builder.build();
    expect(result).toContain('test-host');
    expect(result).toContain('192.168.1.10');
    expect(result).toContain('test-service');
  });

  it('only lists connected MCP services in the prompt', () => {
    const builderWithMixedServices = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: {
        ...createMockToolExecutor(),
        getActiveServices: () => [
          {
            name: 'connected-service',
            url: 'http://connected',
            status: 'connected',
            tools: ['tool1'],
          },
          { name: 'disabled-service', url: 'http://disabled', status: 'disabled', tools: [] },
          { name: 'connecting-service', url: 'http://connecting', status: 'connecting', tools: [] },
          {
            name: 'error-service',
            url: 'http://error',
            status: 'error',
            tools: [],
            error: 'failed',
          },
        ],
      },
    });

    const result = builderWithMixedServices.build();
    expect(result).toContain('Servicios MCP disponibles: connected-service');
    expect(result).not.toContain('disabled-service');
    expect(result).not.toContain('connecting-service');
    expect(result).not.toContain('error-service');
  });

  it('reports no MCP services when none are connected', () => {
    const builderWithoutConnected = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: {
        ...createMockToolExecutor(),
        getActiveServices: () => [
          { name: 'disabled-service', url: 'http://disabled', status: 'disabled', tools: [] },
        ],
      },
    });

    const result = builderWithoutConnected.build();
    expect(result).toContain('Servicios MCP disponibles: ninguno');
    expect(result).not.toContain('disabled-service');
  });

  it('includes date in Spanish locale', () => {
    const result = builder.build();
    expect(result).toContain('Contexto temporal y de entorno');
    expect(result).toContain('Hora:');
  });

  it('includes HITL policy section', () => {
    const result = builder.build();
    expect(result).toContain('Política de ejecución de herramientas');
    expect(result).toContain('HITL');
    expect(result).toContain('aprobación explícita');
  });

  it('includes memory section when memory tool names are provided', () => {
    const builderWithMemory = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      memoryToolNames: ['memory_search', 'memory_save'],
    });
    const result = builderWithMemory.build();
    expect(result).toContain('Memoria a largo plazo');
    expect(result).toContain('memory_search');
    expect(result).toContain('memory_save');
  });

  it('omits memory section when no memory tools', () => {
    const result = builder.build();
    expect(result).not.toContain('Memoria a largo plazo');
  });

  it('mentions mobile-concise style instruction', () => {
    const result = builder.build();
    expect(result).toContain('telefono móvil');
  });

  it('includes prototypes section and preview instructions when prototype tools are provided', () => {
    const builderWithPrototypes = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      prototypeToolNames: ['prototype_create', 'prototype_write_files'],
    });
    const result = builderWithPrototypes.build();
    expect(result).toContain('## Prototipos web y previews');
    expect(result).toContain('prototype_create');
    expect(result).toContain('prototype_write_files');
    expect(result).toContain('rutas relativas');
    expect(result).toContain('[Abrir preview](<url>)');
    expect(result).toContain('prototype_get_preview_url');
    expect(result).toContain('prototype_delete');
    expect(result).toContain('prototype_promote');
    expect(result).toContain('aprobación explícita');
    expect(result).toContain('100% autocontenidos');
    expect(result).toContain('https://cdn.jsdelivr.net');
    expect(result).toContain('https://unpkg.com');
    expect(result).toContain('avisar explícitamente al usuario');
    expect(result).toContain('qué CDN/librería vas a usar y por qué');
    expect(result).toContain('llamadas separadas');
    expect(result).toContain('>150–200 líneas');
  });

  it('omits prototypes section when no prototype tools are provided', () => {
    const result = builder.build();
    expect(result).not.toContain('## Prototipos web y previews');
  });

  it('includes the default VaultTrack/isoPulse design directive and PIN guidance', () => {
    const builderWithPrototypes = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      prototypeToolNames: ['prototype_create', 'prototype_set_pin'],
    });
    const result = builderWithPrototypes.build();
    expect(result).toContain('Precision CAD');
    expect(result).toContain('Analogue Blueprint');
    expect(result).toContain('VaultTrack/isoPulse');
    for (const color of [
      '#fff8f6',
      '#ffffff',
      '#221a17',
      '#55433d',
      '#dbc1b9',
      '#d97757',
      '#526077',
    ]) {
      expect(result).toContain(color);
    }
    expect(result).toContain('1px solid #dbc1b9');
    expect(result).toContain('2px');
    expect(result).toContain('4px');
    expect(result).toContain('tabular-nums');
    expect(result).toContain('gradientes');
    expect(result).toContain('glassmorphism');
    expect(result).toContain('emojis');
    expect(result).toContain('prototype_set_pin');
  });

  it('includes ntfy section only when ntfy tools are provided and restricts use', () => {
    const withoutNtfy = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
    });
    expect(withoutNtfy.build()).not.toContain('## Notificaciones (ntfy)');

    const withNtfy = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      ntfyToolNames: ['notify_send'],
    });
    const result = withNtfy.build();
    expect(result).toContain('## Notificaciones (ntfy)');
    expect(result).toContain('notify_send');
    expect(result).toContain('ÚNICAMENTE');
    expect(result).toContain('explícitamente');
    expect(result).toContain('avísame cuando');
    expect(result).toContain('mándame una notificación');
    expect(result).toContain('proactiva');
    expect(result).toContain('automática');
  });

  it('includes dynamic skills section only when the skill index is non-empty', () => {
    const empty = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      skillStore: { getPromptIndex: () => '' } as never,
    });
    expect(empty.build()).not.toContain('## Skills dinámicas');

    const withSkills = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      skillStore: {
        getPromptIndex: () => '- /deploy — Deploy: Despliega la app',
      } as never,
    });
    const result = withSkills.build();
    expect(result).toContain('## Skills dinámicas');
    expect(result).toContain('load_skill');
    expect(result).toContain('/comando');
    expect(result).toContain('- /deploy — Deploy: Despliega la app');
  });

  it('includes ask_user guidance only when hasAskUserTool is enabled', () => {
    const without = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
    });
    expect(without.build()).not.toContain('## Preguntas al usuario');

    const withAskUser = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      hasAskUserTool: true,
    });
    const result = withAskUser.build();
    expect(result).toContain('## Preguntas al usuario (ask_user)');
    expect(result).toContain('ask_user');
    expect(result).toContain('decisión');
    expect(result).toContain('triviales');
  });

  it('includes history search and checkpoint guidance when history tools are provided', () => {
    const builderWithHistory = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      historyToolNames: ['history_search', 'compaction_checkpoint'],
    });
    const result = builderWithHistory.build();
    expect(result).toContain('## Historial y checkpoints');
    expect(result).toContain('history_search');
    expect(result).toContain('compaction_checkpoint');
    expect(result).toContain('compactados');
  });

  it('includes schedule guidance with explicit request and HITL rules', () => {
    const withoutSchedules = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
    });
    expect(withoutSchedules.build()).not.toContain('## Tareas programadas');

    const withSchedules = new DynamicSystemPromptBuilder({
      basePrompt: 'Eres Navi.',
      toolExecutor: createMockToolExecutor(),
      scheduleToolNames: ['schedule_list', 'schedule_create', 'schedule_toggle', 'schedule_delete'],
    });
    const result = withSchedules.build();
    expect(result).toContain('## Tareas programadas');
    expect(result).toContain('schedule_list');
    expect(result).toContain('solo cuando el usuario lo pida explícitamente');
    expect(result).toContain('solo lectura');
    expect(result).toContain('HITL');
  });
});
