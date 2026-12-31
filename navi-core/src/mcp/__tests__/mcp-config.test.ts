import { describe, it, expect } from 'vitest';
import {
  mcpConfig,
  expandEnvVars,
  loadMcpConfig,
  getMissingRequiredEnv,
  isToolAllowed,
  matchesGlob,
  parseToolRule,
  matchesToolRule,
  evaluateToolPermission,
  type McpServerConfig,
} from '../mcp-config.js';

describe('expandEnvVars', () => {
  it('replaces ${VAR} placeholders with environment variable values', () => {
    process.env.TEST_EXA_KEY = 'exa_test_123';
    const result = expandEnvVars('Bearer ${TEST_EXA_KEY}');
    expect(result).toBe('Bearer exa_test_123');
    delete process.env.TEST_EXA_KEY;
  });

  it('leaves missing variables unchanged', () => {
    const result = expandEnvVars('Bearer ${MISSING_VAR}');
    expect(result).toBe('Bearer ${MISSING_VAR}');
  });

  it('expands variables inside nested objects and arrays', () => {
    process.env.TEST_ARG = '--verbose';
    const result = expandEnvVars({
      args: ['${TEST_ARG}'],
      headers: { Authorization: 'Bearer ${TEST_ARG}' },
    });
    expect(result).toEqual({
      args: ['--verbose'],
      headers: { Authorization: 'Bearer --verbose' },
    });
    delete process.env.TEST_ARG;
  });
});

describe('getMissingRequiredEnv', () => {
  it('detects missing and blank requiredEnv variables', () => {
    const unsetName = 'NAVI_TEST_UNSET_REQUIRED';
    const blankName = 'NAVI_TEST_BLANK_REQUIRED';
    delete process.env[unsetName];
    process.env[blankName] = '   ';

    try {
      expect(
        getMissingRequiredEnv({
          name: 'required-env-test',
          requiredEnv: [unsetName, blankName],
        }),
      ).toEqual([unsetName, blankName]);
    } finally {
      delete process.env[blankName];
    }
  });

  it('returns an empty list when requiredEnv variables are set', () => {
    const presentName = 'NAVI_TEST_PRESENT_REQUIRED';
    process.env[presentName] = 'value';

    try {
      expect(
        getMissingRequiredEnv({
          name: 'present-env-test',
          requiredEnv: [presentName],
        }),
      ).toEqual([]);
    } finally {
      delete process.env[presentName];
    }
  });

  it('detects unresolved placeholders across transport fields without duplicates', () => {
    const config: McpServerConfig = {
      name: 'placeholder-test',
      url: 'https://example.com/${NAVI_TEST_PLACEHOLDER_URL}',
      headers: {
        Authorization: 'Bearer ${NAVI_TEST_PLACEHOLDER_HEADER}',
        'X-Duplicate': '${NAVI_TEST_PLACEHOLDER_URL}',
      },
      command: '${NAVI_TEST_PLACEHOLDER_COMMAND}',
      args: ['--token', '${NAVI_TEST_PLACEHOLDER_ARG}'],
      env: { API_KEY: '${NAVI_TEST_PLACEHOLDER_ENV}' },
    };

    expect(getMissingRequiredEnv(config)).toEqual([
      'NAVI_TEST_PLACEHOLDER_URL',
      'NAVI_TEST_PLACEHOLDER_HEADER',
      'NAVI_TEST_PLACEHOLDER_COMMAND',
      'NAVI_TEST_PLACEHOLDER_ARG',
      'NAVI_TEST_PLACEHOLDER_ENV',
    ]);
  });

  it('does not mark placeholders with a default value as missing', () => {
    const variable = 'NAVI_TEST_DEFAULTED_URL';
    delete process.env[variable];

    expect(
      getMissingRequiredEnv({
        name: 'defaulted-test',
        url: `\${${variable}:-http://localhost:3000/mcp}`,
      }),
    ).toEqual([]);
  });

  it('deduplicates a variable listed in requiredEnv and left as a placeholder', () => {
    const variable = 'NAVI_TEST_DUPLICATED_MISSING';
    delete process.env[variable];

    expect(
      getMissingRequiredEnv({
        name: 'duplicate-test',
        requiredEnv: [variable],
        headers: { Authorization: `Bearer \${${variable}}` },
      }),
    ).toEqual([variable]);
  });
});

describe('isToolAllowed', () => {
  const base: McpServerConfig = { name: 'test' };

  it('allows every tool when no allow or deny list is configured', () => {
    expect(isToolAllowed(base, 'any_tool')).toBe(true);
  });

  it('respects allowTools when non-empty', () => {
    const config: McpServerConfig = { ...base, allowTools: ['kb_search', 'kb_get_page'] };

    expect(isToolAllowed(config, 'kb_search')).toBe(true);
    expect(isToolAllowed(config, 'kb_upsert_page')).toBe(false);
  });

  it('allows every tool when allowTools is empty', () => {
    expect(isToolAllowed({ ...base, allowTools: [] }, 'any_tool')).toBe(true);
  });

  it('rejects tools in denyTools even when allowTools is absent', () => {
    const config: McpServerConfig = { ...base, denyTools: ['dangerous_tool'] };

    expect(isToolAllowed(config, 'dangerous_tool')).toBe(false);
    expect(isToolAllowed(config, 'safe_tool')).toBe(true);
  });

  it('gives denyTools precedence over allowTools', () => {
    const config: McpServerConfig = {
      ...base,
      allowTools: ['tool_a', 'tool_b'],
      denyTools: ['tool_b'],
    };

    expect(isToolAllowed(config, 'tool_a')).toBe(true);
    expect(isToolAllowed(config, 'tool_b')).toBe(false);
  });

  it('supports glob patterns in allowTools and denyTools discovery rules', () => {
    const config: McpServerConfig = {
      ...base,
      allowTools: ['radarr_*'],
      denyTools: ['radarr_delete_*'],
    };

    expect(isToolAllowed(config, 'radarr_lookup')).toBe(true);
    expect(isToolAllowed(config, 'radarr_delete_movie')).toBe(false);
    expect(isToolAllowed(config, 'sonarr_lookup')).toBe(false);
  });

  it('does not hide tools at discovery time when denyTools has an argument pattern', () => {
    const config: McpServerConfig = {
      ...base,
      denyTools: ['fs_write(/etc/*)'],
    };

    expect(isToolAllowed(config, 'fs_write')).toBe(true);
  });

  it('discovers tools allowed by a name-only or argument-pattern allowTools rule', () => {
    const config: McpServerConfig = {
      ...base,
      allowTools: ['fs_write(/tmp/*)'],
    };

    expect(isToolAllowed(config, 'fs_write')).toBe(true);
    expect(isToolAllowed(config, 'fs_read')).toBe(false);
  });
});

describe('matchesGlob', () => {
  it('matches literals, ?, * and multiple wildcards', () => {
    expect(matchesGlob('radarr_lookup', 'radarr_lookup')).toBe(true);
    expect(matchesGlob('radarr_lookup', 'radarr_add')).toBe(false);
    expect(matchesGlob('radarr_*', 'radarr_lookup')).toBe(true);
    expect(matchesGlob('*_lookup', 'radarr_lookup')).toBe(true);
    expect(matchesGlob('rad?rr_lookup', 'radarr_lookup')).toBe(true);
    expect(matchesGlob('rad?rr_lookup', 'radrr_lookup')).toBe(false);
    expect(matchesGlob('*ubuntu*', 'find ubuntu 24.04 iso')).toBe(true);
    expect(matchesGlob('/etc/*', '/etc/passwd')).toBe(true);
    expect(matchesGlob('/etc/*', '/tmp/passwd')).toBe(false);
    expect(matchesGlob('a*b*c', 'a---b---c')).toBe(true);
    expect(matchesGlob('*', '')).toBe(true);
    expect(matchesGlob('', '')).toBe(true);
    expect(matchesGlob('', 'x')).toBe(false);
  });
});

describe('parseToolRule', () => {
  it('parses plain tool names and Tool(argPattern) rules', () => {
    expect(parseToolRule('radarr_lookup')).toEqual({ toolPattern: 'radarr_lookup' });
    expect(parseToolRule('  fs_write(/etc/*)  ')).toEqual({
      toolPattern: 'fs_write',
      argPattern: '/etc/*',
    });
    expect(parseToolRule('radarr_search( *ubuntu* )')).toEqual({
      toolPattern: 'radarr_search',
      argPattern: '*ubuntu*',
    });
    expect(parseToolRule('weird(pattern')).toEqual({ toolPattern: 'weird(pattern' });
  });
});

describe('matchesToolRule', () => {
  it('matches tool names with globs and argument patterns against strings and objects', () => {
    expect(matchesToolRule('fs_write', 'fs_write')).toBe(true);
    expect(matchesToolRule('fs_write', 'fs_read')).toBe(false);
    expect(matchesToolRule('fs_write(/etc/*)', 'fs_write', '/etc/passwd')).toBe(true);
    expect(matchesToolRule('fs_write(/etc/*)', 'fs_write', { path: '/etc/passwd' })).toBe(true);
    expect(matchesToolRule('fs_write(/etc/*)', 'fs_write', { path: '/tmp/ok' })).toBe(false);
    expect(
      matchesToolRule('radarr_search(*ubuntu*)', 'radarr_search', { query: 'ubuntu 24.04' }),
    ).toBe(true);
    expect(
      matchesToolRule('radarr_search(*ubuntu*)', 'radarr_search', { query: 'debian 12' }),
    ).toBe(false);
    expect(matchesToolRule('fs_write(/etc/*)', 'fs_write')).toBe(false);
  });
});

describe('evaluateToolPermission', () => {
  const base: McpServerConfig = { name: 'perm-test' };

  it('asks for approval by default and auto-approves read-only hints or matching rules', () => {
    expect(evaluateToolPermission(base, 'tool_a')).toBe('ask-user');
    expect(evaluateToolPermission(base, 'tool_a', { q: 'x' }, true)).toBe('auto-approved');
    expect(evaluateToolPermission({ ...base, autoApproveTools: ['tool_*'] }, 'tool_a')).toBe(
      'auto-approved',
    );
    expect(evaluateToolPermission({ ...base, autoApproveTools: ['tool_a'] }, 'tool_b')).toBe(
      'ask-user',
    );
  });

  it('gives denyTools strict precedence over allowTools, readOnlyHint and autoApproveTools', () => {
    const config: McpServerConfig = {
      ...base,
      allowTools: ['fs_*'],
      denyTools: ['fs_write(/etc/*)'],
      autoApproveTools: ['fs_write', 'fs_*'],
    };

    expect(evaluateToolPermission(config, 'fs_write', { path: '/etc/passwd' }, true)).toBe(
      'denied',
    );
    expect(evaluateToolPermission(config, 'fs_write', { path: '/tmp/a' }, true)).toBe(
      'auto-approved',
    );
    expect(evaluateToolPermission(config, 'fs_read', { path: '/etc/passwd' }, true)).toBe(
      'auto-approved',
    );
  });

  it('denies tools outside allowTools and argument patterns that do not match', () => {
    const config: McpServerConfig = {
      ...base,
      allowTools: ['fs_write(/tmp/*)'],
      autoApproveTools: ['fs_write'],
    };

    expect(evaluateToolPermission(config, 'fs_read', { path: '/tmp/x' }, true)).toBe('denied');
    expect(evaluateToolPermission(config, 'fs_write', { path: '/etc/passwd' }, true)).toBe(
      'denied',
    );
    expect(evaluateToolPermission(config, 'fs_write', { path: '/tmp/x' }, false)).toBe(
      'auto-approved',
    );
  });

  it('supports wildcard allow rules without argument patterns', () => {
    const config: McpServerConfig = { ...base, allowTools: ['radarr_*'] };
    expect(evaluateToolPermission(config, 'radarr_lookup')).toBe('ask-user');
    expect(evaluateToolPermission(config, 'sonarr_lookup')).toBe('denied');
  });
});

describe('mcpConfig', () => {
  it('has a servers array', () => {
    expect(Array.isArray(mcpConfig.servers)).toBe(true);
  });

  it('each server has a valid transport configuration', () => {
    for (const server of mcpConfig.servers) {
      expect(typeof server.name).toBe('string');
      expect(server.name.length).toBeGreaterThan(0);

      const transport = server.transport ?? 'http';
      if (transport === 'stdio') {
        expect(typeof server.command).toBe('string');
        expect(server.command!.length).toBeGreaterThan(0);
      } else {
        expect(typeof server.url).toBe('string');
        expect(server.url!.length).toBeGreaterThan(0);
      }
    }
  });

  it('autoApproveTools is an array when present', () => {
    for (const server of mcpConfig.servers) {
      if (server.autoApproveTools) {
        expect(Array.isArray(server.autoApproveTools)).toBe(true);
      }
    }
  });

  it('disables portainer in the homelab configuration', () => {
    const portainer = mcpConfig.servers.find((s) => s.name === 'portainer');
    expect(portainer).toBeDefined();
    expect(portainer?.enabled).toBe(false);
  });

  it('requires EXA_API_KEY for exa and ARR_MCP_TOKEN for arr', () => {
    const exa = mcpConfig.servers.find((s) => s.name === 'exa');
    const arr = mcpConfig.servers.find((s) => s.name === 'arr');
    expect(exa?.requiredEnv).toEqual(['EXA_API_KEY']);
    expect(arr?.requiredEnv).toEqual(['ARR_MCP_TOKEN']);
  });

  it('arr only auto-approves radarr_lookup, sonarr_lookup and list_indexers', () => {
    const arr = mcpConfig.servers.find((s) => s.name === 'arr');
    expect(arr).toBeDefined();
    expect(arr?.autoApproveTools).toEqual(['radarr_lookup', 'sonarr_lookup', 'list_indexers']);
  });

  it('isopulse exposes and auto-approves only read-only tools', () => {
    const isopulse = mcpConfig.servers.find((s) => s.name === 'isopulse');
    expect(isopulse).toBeDefined();
    expect(isopulse?.enabled).toBe(true);
    expect(isopulse?.transport).toBe('http');
    expect(isopulse?.requiredEnv).toEqual(['ISOPULSE_MCP_URL', 'ISOPULSE_MCP_TOKEN']);

    const expectedReadOnlyTools = [
      'kb_index',
      'kb_search',
      'kb_get_page',
      'kb_context_pack',
      'kb_graph',
      'get_topology',
      'get_live_metrics',
      'list_sources',
      'search_docs',
    ];
    expect(isopulse?.allowTools).toEqual(expectedReadOnlyTools);
    expect(isopulse?.autoApproveTools).toEqual(expectedReadOnlyTools);

    const forbiddenTools = [
      'kb_upsert_page',
      'kb_patch_page',
      'kb_delete_page',
      'upsert_entity',
      'delete_entity',
      'bind_node_telemetry',
      'connect_nodes',
      'test_source',
    ];
    for (const tool of forbiddenTools) {
      expect(isopulse?.allowTools).not.toContain(tool);
      expect(isopulse?.autoApproveTools).not.toContain(tool);
    }
  });

  it('dokploy uses HTTP transport and never auto-approves mutating actions', () => {
    const dokploy = mcpConfig.servers.find((s) => s.name === 'dokploy');
    expect(dokploy).toBeDefined();
    expect(dokploy?.enabled).toBe(true);
    expect(dokploy?.transport).toBe('http');
    expect(dokploy?.command).toBeUndefined();
    expect(dokploy?.args).toBeUndefined();
    expect(dokploy?.requiredEnv).toEqual(['DOKPLOY_MCP_URL', 'DOKPLOY_MCP_TOKEN']);
    expect(dokploy?.autoApproveTools).toEqual([
      'project-all',
      'project-one',
      'application-one',
      'server-all',
      'server-one',
    ]);

    const mutatingActions = [
      'deploy',
      'redeploy',
      'start',
      'stop',
      'restart',
      'delete',
      'create',
      'update',
      'env',
      'saveEnvironment',
    ];
    for (const tool of dokploy?.autoApproveTools ?? []) {
      for (const action of mutatingActions) {
        expect(tool.toLowerCase()).not.toContain(action.toLowerCase());
      }
    }
  });

  it('loads configuration from disk and expands env vars', () => {
    const originalKey = process.env.EXA_API_KEY;
    process.env.EXA_API_KEY = 'exa_live_key';
    try {
      const config = loadMcpConfig();
      const exa = config.servers.find((s) => s.name === 'exa');
      expect(exa).toBeDefined();
      expect(exa?.headers?.Authorization).toBe('Bearer exa_live_key');
    } finally {
      if (originalKey === undefined) {
        delete process.env.EXA_API_KEY;
      } else {
        process.env.EXA_API_KEY = originalKey;
      }
    }
  });
});
