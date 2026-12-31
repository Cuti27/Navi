import type { Tool } from 'ai';
import { createMCPClient, type MCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import { getLogger } from '../logger/logger.js';
import {
  evaluateToolPermission,
  getMissingRequiredEnv,
  isToolAllowed,
  type McpServerConfig,
} from './mcp-config.js';
import type { ActiveService, AvailableTool } from './mcp-types.js';
import type { ToolExecutor } from './tool-executor.js';

const log = getLogger('mcp');

interface ServerConnection {
  config: McpServerConfig;
  client: MCPClient | null;
  status: 'connecting' | 'connected' | 'error' | 'disabled';
  error?: string;
  missingEnv?: string[];
  availableTools: AvailableTool[];
  enabledTools: Record<string, Tool> | null;
  toolEnabledFlags: Map<string, boolean>;
}

/**
 * MCP tool executor.
 *
 * Connects to HTTP/SSE and stdio MCP servers, discovers their tools, and
 * exposes them to the LLM through the ToolExecutor interface. Tools can be
 * enabled or disabled individually at runtime (in memory).
 */
export class McpToolService implements ToolExecutor {
  private readonly connections: ServerConnection[] = [];

  constructor(configs: McpServerConfig[]) {
    for (const config of configs) {
      let status: ServerConnection['status'] = config.enabled === false ? 'disabled' : 'connecting';
      let error: string | undefined;
      let missingEnv: string[] | undefined;

      if (config.enabled !== false) {
        missingEnv = getMissingRequiredEnv(config);
        if (missingEnv.length > 0) {
          status = 'disabled';
          error = `Missing required env: ${missingEnv.join(', ')}`;
        }
      }

      this.connections.push({
        config,
        client: null,
        status,
        error,
        missingEnv,
        availableTools: [],
        enabledTools: null,
        toolEnabledFlags: new Map(),
      });
    }
  }

  async connect(): Promise<void> {
    for (const connection of this.connections) {
      if (connection.missingEnv && connection.missingEnv.length > 0) {
        log.info(
          { server: connection.config.name, missingEnv: connection.missingEnv },
          'mcp server disabled: missing required env',
        );
      }
      void this.connectServer(connection);
    }
  }

  private async connectServer(connection: ServerConnection): Promise<void> {
    if (connection.status === 'disabled') {
      return;
    }

    try {
      const transport = this.buildTransport(connection.config);
      const client = await createMCPClient({ transport });

      const listResult = await client.listTools();
      const convertedTools = await client.tools();

      const allowedTools = listResult.tools.filter((t) => isToolAllowed(connection.config, t.name));
      const allowedConvertedTools = Object.fromEntries(
        Object.entries(convertedTools as Record<string, Tool>).filter(([name]) =>
          isToolAllowed(connection.config, name),
        ),
      );

      connection.client = client;
      connection.availableTools = allowedTools.map((t) => ({
        name: t.name,
        description: t.description,
        serverName: connection.config.name,
        enabled: true,
        readOnlyHint: readOnlyHintFromAnnotations(t.annotations),
      }));
      connection.enabledTools = allowedConvertedTools;

      for (const tool of allowedTools) {
        connection.toolEnabledFlags.set(tool.name, true);
      }

      connection.status = 'connected';
      log.info(
        {
          server: connection.config.name,
          toolsCount: connection.availableTools.length,
          tools: connection.availableTools.map((t) => t.name),
        },
        'connected',
      );
    } catch (error) {
      connection.status = 'error';
      connection.error = error instanceof Error ? error.message : String(error);
      log.error({ server: connection.config.name, err: connection.error }, 'connection failed');
    }
  }

  private buildTransport(config: McpServerConfig) {
    const transport = config.transport ?? 'http';

    if (transport === 'stdio') {
      if (!config.command) {
        throw new Error(
          `MCP server "${config.name}" is configured with stdio transport but missing "command"`,
        );
      }
      return new Experimental_StdioMCPTransport({
        command: config.command,
        args: config.args,
        env: config.env,
        cwd: config.cwd,
      });
    }

    if (!config.url) {
      throw new Error(
        `MCP server "${config.name}" is configured with ${transport} transport but missing "url"`,
      );
    }

    return {
      type: transport,
      url: config.url,
      headers: config.headers,
    };
  }

  getActiveServices(): ActiveService[] {
    return this.connections.map((connection) => ({
      name: connection.config.name,
      url: connection.config.url,
      status: connection.status,
      tools: connection.availableTools.map((tool) => tool.name),
      error: connection.error,
      rules: {
        allowTools: [...(connection.config.allowTools ?? [])],
        denyTools: [...(connection.config.denyTools ?? [])],
        autoApproveTools: [...(connection.config.autoApproveTools ?? [])],
      },
    }));
  }

  getAvailableTools(): AvailableTool[] {
    return this.connections.flatMap((connection) =>
      connection.availableTools.map((tool) => ({
        ...tool,
        enabled: connection.toolEnabledFlags.get(tool.name) ?? tool.enabled,
      })),
    );
  }

  async getEnabledTools(): Promise<Record<string, Tool>> {
    const result: Record<string, Tool> = {};

    for (const connection of this.connections) {
      if (connection.status !== 'connected' || !connection.enabledTools) {
        continue;
      }

      for (const [name, tool] of Object.entries(connection.enabledTools)) {
        if (connection.toolEnabledFlags.get(name) !== false) {
          result[name] = tool;
        }
      }
    }

    return result;
  }

  setToolEnabled(name: string, enabled: boolean): void {
    for (const connection of this.connections) {
      if (connection.toolEnabledFlags.has(name)) {
        connection.toolEnabledFlags.set(name, enabled);
        return;
      }
    }

    throw new Error(`Tool not found: ${name}`);
  }

  isToolReadOnly(name: string, input?: unknown): boolean {
    for (const connection of this.connections) {
      const tool = connection.availableTools.find((t) => t.name === name);
      if (!tool) continue;

      return (
        evaluateToolPermission(connection.config, name, input, tool.readOnlyHint) ===
        'auto-approved'
      );
    }

    return false;
  }

  isToolCallDenied(name: string, input?: unknown): boolean {
    for (const connection of this.connections) {
      const tool = connection.availableTools.find((t) => t.name === name);
      if (!tool) continue;

      return evaluateToolPermission(connection.config, name, input, tool.readOnlyHint) === 'denied';
    }

    return false;
  }
}

function readOnlyHintFromAnnotations(annotations: unknown): boolean | undefined {
  if (annotations && typeof annotations === 'object' && 'readOnlyHint' in annotations) {
    return Boolean(annotations.readOnlyHint);
  }
  return undefined;
}
