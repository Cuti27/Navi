import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { McpServerConfig } from '../mcp-config.js';

const mockClient = {
  listTools: vi.fn(),
  tools: vi.fn(),
};

const mockStdioTransport = vi.fn();

vi.mock('@ai-sdk/mcp', () => ({
  createMCPClient: vi.fn().mockResolvedValue(mockClient),
}));

vi.mock('@ai-sdk/mcp/mcp-stdio', () => ({
  Experimental_StdioMCPTransport: mockStdioTransport,
}));

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('McpToolService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('connects to a server and exposes its tools', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [{ name: 'tool1', description: 'A test tool', annotations: {} }],
    });
    mockClient.tools.mockResolvedValue({ tool1: { description: 'A test tool' } });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [{ name: 'test-server', url: 'http://localhost:9999/mcp' }];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const services = service.getActiveServices();
    expect(services).toHaveLength(1);
    expect(services[0].name).toBe('test-server');
    expect(services[0].status).toBe('connected');
    expect(services[0].tools).toEqual(['tool1']);
  });

  it('marks server as disabled when configured', async () => {
    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      { name: 'disabled-server', url: 'http://localhost:9999/mcp', enabled: false },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const services = service.getActiveServices();
    expect(services[0].status).toBe('disabled');
  });

  it('disables a server with missing requiredEnv without creating a client', async () => {
    const missingVar = 'NAVI_TEST_MCP_MISSING_REQUIRED_ENV';
    delete process.env[missingVar];

    const { McpToolService } = await import('../mcp-tool-service.js');
    const { createMCPClient } = await import('@ai-sdk/mcp');
    const configs: McpServerConfig[] = [
      {
        name: 'missing-env-server',
        url: 'http://localhost:9999/mcp',
        requiredEnv: [missingVar],
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const services = service.getActiveServices();
    expect(services[0].status).toBe('disabled');
    expect(services[0].error).toBe(`Missing required env: ${missingVar}`);
    expect(createMCPClient).not.toHaveBeenCalled();
    expect(await service.getEnabledTools()).toEqual({});
  });

  it('disables a server with unresolved env placeholders without creating a client', async () => {
    const missingVar = 'NAVI_TEST_MCP_UNRESOLVED_PLACEHOLDER';
    delete process.env[missingVar];

    const { McpToolService } = await import('../mcp-tool-service.js');
    const { createMCPClient } = await import('@ai-sdk/mcp');
    const configs: McpServerConfig[] = [
      {
        name: 'unresolved-placeholder-server',
        url: 'http://localhost:9999/mcp',
        headers: { Authorization: `Bearer \${${missingVar}}` },
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const services = service.getActiveServices();
    expect(services[0].status).toBe('disabled');
    expect(services[0].error).toBe(`Missing required env: ${missingVar}`);
    expect(createMCPClient).not.toHaveBeenCalled();
  });

  it('filters discovered and enabled tools using allowTools and denyTools', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [
        { name: 'read_tool', description: 'Allowed read tool', annotations: {} },
        { name: 'write_tool', description: 'Denied write tool', annotations: {} },
        { name: 'other_tool', description: 'Not in allowlist', annotations: {} },
      ],
    });
    mockClient.tools.mockResolvedValue({
      read_tool: { description: 'Allowed read tool' },
      write_tool: { description: 'Denied write tool' },
      other_tool: { description: 'Not in allowlist' },
    });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      {
        name: 'filtered-server',
        url: 'http://localhost:9999/mcp',
        allowTools: ['read_tool', 'write_tool'],
        denyTools: ['write_tool'],
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    expect(service.getActiveServices()[0].status).toBe('connected');
    expect(service.getAvailableTools().map((t) => t.name)).toEqual(['read_tool']);
    expect(service.getActiveServices()[0].tools).toEqual(['read_tool']);
    expect(Object.keys(await service.getEnabledTools())).toEqual(['read_tool']);
  });

  it('does not auto-approve tools excluded by allowTools', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [
        { name: 'safe_tool', description: 'Safe tool', annotations: {} },
        { name: 'hidden_tool', description: 'Excluded safe tool', annotations: {} },
      ],
    });
    mockClient.tools.mockResolvedValue({
      safe_tool: { description: 'Safe tool' },
      hidden_tool: { description: 'Excluded safe tool' },
    });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      {
        name: 'guarded-server',
        url: 'http://localhost:9999/mcp',
        allowTools: ['safe_tool'],
        autoApproveTools: ['safe_tool', 'hidden_tool'],
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    expect(service.isToolReadOnly('safe_tool')).toBe(true);
    expect(service.isToolReadOnly('hidden_tool')).toBe(false);
    expect(Object.keys(await service.getEnabledTools())).toEqual(['safe_tool']);
  });

  it('arr only auto-approves radarr_lookup, sonarr_lookup and list_indexers', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [
        { name: 'radarr_lookup', description: 'Lookup movies', annotations: {} },
        { name: 'sonarr_lookup', description: 'Lookup series', annotations: {} },
        { name: 'list_indexers', description: 'List indexers', annotations: {} },
        { name: 'radarr_add_movie', description: 'Add a movie', annotations: {} },
        { name: 'sonarr_add_series', description: 'Add a series', annotations: {} },
        { name: 'radarr_delete_movie', description: 'Delete a movie', annotations: {} },
      ],
    });
    mockClient.tools.mockResolvedValue({
      radarr_lookup: { description: 'Lookup movies' },
      sonarr_lookup: { description: 'Lookup series' },
      list_indexers: { description: 'List indexers' },
      radarr_add_movie: { description: 'Add a movie' },
      sonarr_add_series: { description: 'Add a series' },
      radarr_delete_movie: { description: 'Delete a movie' },
    });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      {
        name: 'arr',
        url: 'http://localhost:9999/mcp',
        autoApproveTools: ['radarr_lookup', 'sonarr_lookup', 'list_indexers'],
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    expect(service.isToolReadOnly('radarr_lookup')).toBe(true);
    expect(service.isToolReadOnly('sonarr_lookup')).toBe(true);
    expect(service.isToolReadOnly('list_indexers')).toBe(true);
    expect(service.isToolReadOnly('radarr_add_movie')).toBe(false);
    expect(service.isToolReadOnly('sonarr_add_series')).toBe(false);
    expect(service.isToolReadOnly('radarr_delete_movie')).toBe(false);
  });

  it('returns empty tools when no servers are connected', async () => {
    mockClient.listTools.mockRejectedValue(new Error('Connection refused'));

    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [{ name: 'broken', url: 'http://localhost:1/mcp' }];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const tools = await service.getEnabledTools();
    expect(Object.keys(tools)).toHaveLength(0);
  });

  it('isToolReadOnly returns true for autoApproveTools when tool is found', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [
        { name: 'safe_tool', description: 'A safe tool', annotations: { readOnlyHint: false } },
        { name: 'unsafe_tool', description: 'Needs approval', annotations: {} },
      ],
    });
    mockClient.tools.mockResolvedValue({
      safe_tool: { description: 'A safe tool' },
      unsafe_tool: { description: 'Needs approval' },
    });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      {
        name: 'test',
        url: 'http://localhost:9999/mcp',
        autoApproveTools: ['safe_tool'],
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    expect(service.isToolReadOnly('safe_tool')).toBe(true);
    expect(service.isToolReadOnly('unsafe_tool')).toBe(false);
    expect(service.isToolReadOnly('unknown')).toBe(false);
  });

  it('connects to a stdio server and exposes its tools', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [{ name: 'stdio_tool', description: 'A stdio tool', annotations: {} }],
    });
    mockClient.tools.mockResolvedValue({ stdio_tool: { description: 'A stdio tool' } });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const { createMCPClient } = await import('@ai-sdk/mcp');
    const configs: McpServerConfig[] = [
      {
        name: 'test-stdio',
        transport: 'stdio',
        command: 'node',
        args: ['server.js'],
        env: { FOO: 'bar' },
      },
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    expect(mockStdioTransport).toHaveBeenCalledWith({
      command: 'node',
      args: ['server.js'],
      env: { FOO: 'bar' },
      cwd: undefined,
    });
    expect(createMCPClient).toHaveBeenCalledWith(
      expect.objectContaining({
        transport: expect.anything(),
      }),
    );

    const services = service.getActiveServices();
    expect(services[0].name).toBe('test-stdio');
    expect(services[0].status).toBe('connected');
    expect(services[0].url).toBeUndefined();
    expect(services[0].tools).toEqual(['stdio_tool']);
  });

  it('marks stdio server as error when command is missing', async () => {
    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      {
        name: 'bad-stdio',
        transport: 'stdio',
      } as McpServerConfig,
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const services = service.getActiveServices();
    expect(services[0].status).toBe('error');
    expect(services[0].error).toContain('missing "command"');
  });

  it('marks http server as error when url is missing', async () => {
    const { McpToolService } = await import('../mcp-tool-service.js');
    const configs: McpServerConfig[] = [
      {
        name: 'bad-http',
        transport: 'http',
      } as McpServerConfig,
    ];
    const service = new McpToolService(configs);
    void service.connect();
    await flushMicrotasks();

    const services = service.getActiveServices();
    expect(services[0].status).toBe('error');
    expect(services[0].error).toContain('missing "url"');
  });

  it('exposes permission rules on active services', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [{ name: 'tool1', description: 'Tool', annotations: {} }],
    });
    mockClient.tools.mockResolvedValue({ tool1: { description: 'Tool' } });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const service = new McpToolService([
      {
        name: 'rules-server',
        url: 'http://localhost:9999/mcp',
        allowTools: ['tool*'],
        denyTools: ['tool(/etc/*)'],
        autoApproveTools: ['tool1'],
      },
    ]);
    void service.connect();
    await flushMicrotasks();

    expect(service.getActiveServices()[0].rules).toEqual({
      allowTools: ['tool*'],
      denyTools: ['tool(/etc/*)'],
      autoApproveTools: ['tool1'],
    });
  });

  it('evaluates deny rules with argument patterns over readOnlyHint and autoApproveTools', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [
        { name: 'fs_write', description: 'Write', annotations: { readOnlyHint: true } },
        { name: 'fs_read', description: 'Read', annotations: { readOnlyHint: true } },
      ],
    });
    mockClient.tools.mockResolvedValue({
      fs_write: { description: 'Write' },
      fs_read: { description: 'Read' },
    });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const service = new McpToolService([
      {
        name: 'fs-server',
        url: 'http://localhost:9999/mcp',
        denyTools: ['fs_write(/etc/*)'],
        autoApproveTools: ['fs_write'],
      },
    ]);
    void service.connect();
    await flushMicrotasks();

    expect(service.getActiveServices()[0].tools.toSorted()).toEqual(['fs_read', 'fs_write']);
    expect(service.isToolCallDenied('fs_write', { path: '/etc/passwd' })).toBe(true);
    expect(service.isToolReadOnly('fs_write', { path: '/etc/passwd' })).toBe(false);
    expect(service.isToolCallDenied('fs_write', { path: '/tmp/ok' })).toBe(false);
    expect(service.isToolReadOnly('fs_write', { path: '/tmp/ok' })).toBe(true);
    expect(service.isToolCallDenied('fs_read', { path: '/etc/passwd' })).toBe(false);
    expect(service.isToolReadOnly('fs_read', { path: '/etc/passwd' })).toBe(true);
  });

  it('enforces argument-pattern allow rules on execution even when the tool is discovered', async () => {
    mockClient.listTools.mockResolvedValue({
      tools: [
        { name: 'fs_write', description: 'Write', annotations: {} },
        { name: 'fs_read', description: 'Read', annotations: { readOnlyHint: true } },
      ],
    });
    mockClient.tools.mockResolvedValue({
      fs_write: { description: 'Write' },
      fs_read: { description: 'Read' },
    });

    const { McpToolService } = await import('../mcp-tool-service.js');
    const service = new McpToolService([
      {
        name: 'restricted-server',
        url: 'http://localhost:9999/mcp',
        allowTools: ['fs_write(/tmp/*)'],
        autoApproveTools: ['fs_write'],
      },
    ]);
    void service.connect();
    await flushMicrotasks();

    expect(service.getActiveServices()[0].tools).toEqual(['fs_write']);
    expect(service.isToolCallDenied('fs_write', { path: '/etc/passwd' })).toBe(true);
    expect(service.isToolReadOnly('fs_write', { path: '/etc/passwd' })).toBe(false);
    expect(service.isToolCallDenied('fs_write', { path: '/tmp/file.txt' })).toBe(false);
    expect(service.isToolReadOnly('fs_write', { path: '/tmp/file.txt' })).toBe(true);
  });
});
