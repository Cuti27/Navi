import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Configuration for a single MCP server.
 */
export interface McpServerConfig {
  name: string;
  enabled?: boolean;
  /**
   * Transport type. Defaults to "http" for backwards compatibility.
   */
  transport?: 'http' | 'sse' | 'stdio';
  /**
   * URL for HTTP/SSE transports. Required when transport is "http" or "sse".
   * Supports environment variable expansion with `${VAR}` syntax.
   */
  url?: string;
  headers?: Record<string, string>;
  /**
   * Command for stdio transport. Required when transport is "stdio".
   * Supports environment variable expansion with `${VAR}` syntax.
   */
  command?: string;
  /**
   * Arguments for stdio transport.
   * Supports environment variable expansion with `${VAR}` syntax.
   */
  args?: string[];
  /**
   * Environment variables for stdio transport.
   */
  env?: Record<string, string>;
  /**
   * Working directory for stdio transport.
   */
  cwd?: string;
  /**
   * Tool names that should be considered read-only and therefore auto-approved.
   * Useful when the MCP server does not publish `annotations.readOnlyHint`.
   */
  autoApproveTools?: string[];
  /**
   * Environment variables that must be set for this server to be connected.
   * Servers with missing required env vars are disabled at startup.
   */
  requiredEnv?: string[];
  /**
   * Allowlist of tool names exposed to the LLM. When present and non-empty,
   * only these tools are discovered and exposed.
   */
  allowTools?: string[];
  /**
   * Denylist of tool names that must never be exposed to the LLM.
   * Takes precedence over `allowTools`.
   */
  denyTools?: string[];
}

/**
 * Root MCP configuration loaded from mcp.config.json.
 */
export interface McpConfig {
  servers: McpServerConfig[];
}

/**
 * Expand `${VAR}` and `${VAR:-default}` placeholders inside string values
 * using `process.env`. Missing variables without a default are left unchanged.
 */
export function expandEnvVars(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([^}]+?)(?::-(.*?))?\}/g, (match, name, defaultValue) => {
      const env = process.env[name];
      if (env !== undefined) return env;
      if (defaultValue !== undefined) return defaultValue;
      return match;
    });
  }

  if (Array.isArray(value)) {
    return value.map(expandEnvVars);
  }

  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      result[key] = expandEnvVars(val);
    }
    return result;
  }

  return value;
}

const UNRESOLVED_PLACEHOLDER_PATTERN = /\$\{([^}:-]+)\}/g;

function collectUnresolvedPlaceholders(value: unknown, missing: Set<string>): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(UNRESOLVED_PLACEHOLDER_PATTERN)) {
      missing.add(match[1]);
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectUnresolvedPlaceholders(item, missing);
    }
    return;
  }

  if (value && typeof value === 'object') {
    for (const val of Object.values(value)) {
      collectUnresolvedPlaceholders(val, missing);
    }
  }
}

/**
 * Returns the required environment variables that are missing for a server.
 *
 * Checks both the explicit `requiredEnv` list and any unresolved `${VAR}`
 * placeholders left in the transport configuration after expansion. Duplicates
 * are removed while preserving discovery order.
 */
export function getMissingRequiredEnv(config: McpServerConfig): string[] {
  const missing = new Set<string>();

  for (const name of config.requiredEnv ?? []) {
    const value = process.env[name];
    if (!value || value.trim() === '') {
      missing.add(name);
    }
  }

  collectUnresolvedPlaceholders(config.url, missing);
  collectUnresolvedPlaceholders(config.headers, missing);
  collectUnresolvedPlaceholders(config.command, missing);
  collectUnresolvedPlaceholders(config.args, missing);
  collectUnresolvedPlaceholders(config.env, missing);

  return [...missing];
}

/**
 * Iterative glob matcher supporting `*` and `?` without building a RegExp.
 */
export function matchesGlob(pattern: string, value: string): boolean {
  let p = 0;
  let v = 0;
  let star = -1;
  let match = 0;

  while (v < value.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === value[v])) {
      p += 1;
      v += 1;
    } else if (p < pattern.length && pattern[p] === '*') {
      star = p;
      match = v;
      p += 1;
    } else if (star !== -1) {
      p = star + 1;
      match += 1;
      v = match;
    } else {
      return false;
    }
  }

  while (p < pattern.length && pattern[p] === '*') {
    p += 1;
  }
  return p === pattern.length;
}

export interface ParsedToolRule {
  toolPattern: string;
  argPattern?: string;
}

/**
 * Parses `Tool` or `Tool(argPattern)` permission rules.
 */
export function parseToolRule(rule: string): ParsedToolRule {
  const trimmed = rule.trim();
  const open = trimmed.indexOf('(');
  if (open > 0 && trimmed.endsWith(')')) {
    const toolPattern = trimmed.slice(0, open).trim();
    const argPattern = trimmed.slice(open + 1, -1).trim();
    if (toolPattern) {
      return { toolPattern, argPattern };
    }
  }
  return { toolPattern: trimmed };
}

function serializeInput(input: unknown): string {
  if (input === undefined) return '';
  if (typeof input === 'string') return input;
  try {
    return JSON.stringify(input) ?? '';
  } catch {
    return String(input);
  }
}

function inputCandidates(input: unknown): string[] {
  const candidates = [serializeInput(input)];
  if (input && typeof input === 'object') {
    for (const value of Object.values(input as Record<string, unknown>)) {
      if (typeof value === 'string') {
        candidates.push(value);
      }
    }
  }
  return candidates;
}

/**
 * Returns whether a tool call matches a `Tool` or `Tool(argPattern)` rule.
 */
export function matchesToolRule(rule: string, toolName: string, input?: unknown): boolean {
  const parsed = parseToolRule(rule);
  if (!matchesGlob(parsed.toolPattern, toolName)) return false;
  const argPattern = parsed.argPattern;
  if (!argPattern) return true;
  return inputCandidates(input).some((candidate) => matchesGlob(argPattern, candidate));
}

type ToolPermission = 'denied' | 'auto-approved' | 'ask-user';

/**
 * Evaluates HITL permissions for a concrete tool call.
 *
 * Precedence: deny rules, allowlist gate, read-only hint, auto-approve rules,
 * and finally interactive approval.
 */
export function evaluateToolPermission(
  config: McpServerConfig,
  toolName: string,
  input?: unknown,
  readOnlyHint?: boolean,
): ToolPermission {
  for (const rule of config.denyTools ?? []) {
    if (matchesToolRule(rule, toolName, input)) {
      return 'denied';
    }
  }

  const allowRules = config.allowTools ?? [];
  if (allowRules.length > 0) {
    let nameMatched = false;
    let allowedByRule = false;
    for (const rule of allowRules) {
      const parsed = parseToolRule(rule);
      if (!matchesGlob(parsed.toolPattern, toolName)) continue;
      nameMatched = true;
      if (!parsed.argPattern) {
        allowedByRule = true;
        break;
      }
      if (matchesToolRule(rule, toolName, input)) {
        allowedByRule = true;
        break;
      }
    }
    if (!nameMatched || !allowedByRule) {
      return 'denied';
    }
  }

  if (readOnlyHint === true) {
    return 'auto-approved';
  }

  for (const rule of config.autoApproveTools ?? []) {
    if (matchesToolRule(rule, toolName, input)) {
      return 'auto-approved';
    }
  }

  return 'ask-user';
}

/**
 * Returns whether a tool is allowed to be exposed for the given server config.
 */
export function isToolAllowed(config: McpServerConfig, toolName: string): boolean {
  const allowRules = config.allowTools ?? [];
  if (
    allowRules.length > 0 &&
    !allowRules.some((rule) => matchesGlob(parseToolRule(rule).toolPattern, toolName))
  ) {
    return false;
  }

  for (const rule of config.denyTools ?? []) {
    const parsed = parseToolRule(rule);
    if (parsed.argPattern) continue;
    if (matchesGlob(parsed.toolPattern, toolName)) {
      return false;
    }
  }

  return true;
}

export function loadMcpConfig(): McpConfig {
  const candidates = [
    // Development: src/mcp/ -> project root
    join(__dirname, '..', '..', 'mcp.config.json'),
    // Production: dist/src/mcp/ -> project root
    join(__dirname, '..', '..', '..', 'mcp.config.json'),
    // Fallback: current working directory
    join(process.cwd(), 'mcp.config.json'),
  ];

  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) {
    throw new Error(`mcp.config.json not found. Searched: ${candidates.join(', ')}`);
  }

  const raw = readFileSync(path, 'utf-8');
  const parsed = JSON.parse(raw) as McpConfig;
  return expandEnvVars(parsed) as McpConfig;
}

export const mcpConfig: McpConfig = loadMcpConfig();
