# navi-core

Core backend of **Navi**, the private AI Agent for Homelab.

This folder contains the **Orchestration and Logic Layer** of the system. It is a Node.js server built with [Hono](https://hono.dev/) and designed to act as a secure bridge between clients (frontend/mobile/desktop) and the various services in the cluster, including MCP (Model Context Protocol) servers.

> 🇪🇸 [Versión en español](./README.es.md)

## Goal

`navi-core` is the orchestrator brain that:

- Exposes a secure HTTP API for chat and agent management.
- Validates the **Master Token** on every incoming request.
- Safely holds the **LLM API Key** and other sensitive credentials (only in backend environment variables).
- Manages conversation history in a centralized **SQLite** database via Drizzle ORM.
- Builds a **dynamic System Prompt** (date, time, and basic network info) for each LLM request.
- Implements the hybrid context strategy: **sliding window + summaries** so memory is not lost and the model context is not exceeded.
- Streams LLM responses via **SSE** and emits real-time Tool Calling status events.
- Acts as the main **MCP client**, connecting to MCP servers in the environment.
- Implements the **Human-in-the-Loop (HITL)** flow: pauses execution of any tool that modifies cluster state until it receives explicit user approval.

## Technologies

- [Hono](https://hono.dev/) — lightweight Web Standards-based web framework.
- [@hono/zod-openapi](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) — OpenAPI/Swagger generation.
- [Vercel AI SDK](https://sdk.vercel.ai/) — LLM integration and streaming.
- [Drizzle ORM](https://orm.drizzle.team/) — type-safe ORM for SQLite.
- [SQLite](https://www.sqlite.org/) + `better-sqlite3` — embedded local database with WAL.
- [tsx](https://github.com/privatenumber/tsx) — TypeScript execution in development.

## Scripts

```bash
# Install dependencies (from the monorepo root)
pnpm install

# Development with hot reload at http://localhost:3000
pnpm dev:core

# Compile TypeScript to dist/
pnpm --filter navi-core build

# Run the compiled version
pnpm --filter navi-core start

# Typecheck without emitting
pnpm --filter navi-core typecheck

# Tests
pnpm --filter navi-core test
pnpm --filter navi-core test:watch
pnpm --filter navi-core test:coverage

# Generate a new Drizzle migration
pnpm --filter navi-core exec drizzle-kit generate
```

## Environment

Copy `.env.example` to `.env` and configure at least the required variables:

```bash
cp .env.example .env
```

| Variable | Required | Description | Default |
|---|---|---|---|
| `AI_MODEL` | Yes | Language model identifier. | — |
| `MASTER_TOKEN` | Yes | Bearer authentication token for all `/api/v1/*` routes. Generate with `openssl rand -hex 32`. | — |
| `AI_PROVIDER` | No | AI provider: `openai` or `opencode`. | `openai` |
| `AI_PROVIDER_API_URL` | No | Provider base URL. | — |
| `AI_PROVIDER_API_KEY` | No | Provider API key. | — |
| `OPENCODE_SESSION_ID` | No | Fallback session ID sent in the `x-opencode-session` header when using `opencode`. Requests tied to a conversation override it with the conversation id to keep routing/caching affinity per session. Random UUID per startup if unset. | Random UUID |
| `OPENCODE_USER_AGENT` | No | `User-Agent` used to identify Navi to OpenCode Go (must not be a generic SDK name). | `navi-core/0.1.0` |
| `OPENCODE_CLIENT` | No | Client name sent in the `x-opencode-client` header when using `opencode`. | `navi-core` |
| `DATABASE_URL` | No | SQLite file path. | `./data/navi.db` |
| `MEMORY_DIR` | No | Persistent memory directory. | `./data/memory` |
| `COMPACTION_THRESHOLD` | No | Message compaction threshold. | `30` |
| `TITLE_MODEL` | No | Model used to auto-generate session titles after the first message. | `AI_MODEL` |
| `TITLE_MAX_WORDS` | No | Max words for auto-generated session titles. | `6` |
| `FILES_DIR` | No | Directory where generated image files are stored. | `./data/files` |
| `STT_MODEL` | No | Local Whisper model id for voice transcription (transformers.js). | `Xenova/whisper-base` |
| `STT_LANGUAGE` | No | Language used by the local transcriber. | `es` |
| `STT_CACHE_DIR` | No | Directory where the Whisper model is downloaded on first use. | `./data/transformers` |
| `MAX_AUDIO_SECONDS` | No | Max audio duration (seconds) allowed per transcription. | `120` |
| `AI_SYSTEM_PROMPT` | No | Additional system prompt fragment. | `""` |
| `CORS_ORIGINS` | Yes | Allowed origins (comma-separated list). | — |
| `EXA_API_KEY` | No | [Exa](https://exa.ai/) API key for web search via MCP. | — |
| `PORTAINER_MCP_URL` / `PORTAINER_MCP_TOKEN` | No | Portainer MCP server URL and bearer token (used by the `portainer` MCP server). | — |
| `ARR_MCP_URL` / `ARR_MCP_TOKEN` | No | Arr MCP server URL and bearer token (used by the `arr` MCP server). | `http://arr-mcp:3000/mcp` / — |
| `GITHUB_USER` | No | GitHub username for Docker image namespace when using docker-compose. | `cuti27` |

> `AI_MODEL` is required: the server will fail to start if missing.
> `MASTER_TOKEN` has no default; without it all requests will return `401`.
> `CORS_ORIGINS` is now required: the server will fail to start if missing.

## Architecture within the monorepo

```
┌─────────────────┐
│   Frontend(s)   │  ← Vue/Nuxt + Tauri (web/desktop/mobile)
└────────┬────────┘
         │ Master Token + SSE
         ▼
┌─────────────────┐
│   navi-core     │  ← This project (orchestrator + AI + MCP)
│  (Node + Hono)  │
└────────┬────────┘
         │
    ┌────┴────┐
    ▼         ▼
┌───────┐  ┌─────────────┐
│ SQLite│  │ MCP servers │
│  DB   │  └─────────────┘
└───────┘
```

## `src/` structure

```
src/
├── chat/              # Chat logic, streaming, and compaction
├── db/                # SQLite client, schema, repositories, and migrations
├── memory/            # Internal agent memory (store, repo, tools)
├── mcp/               # MCP tool configuration and service
├── middleware/        # Hono middleware (CORS, logging, masterAuth)
├── prompts/           # Dynamic system prompt builder
├── providers/         # AI provider factory
├── routes/v1/         # API v1 HTTP routes
├── test/              # Test utilities, factories, and mocks
├── types/             # Shared types
└── index.ts           # Entry point
```

## API

All routes are under `/api/v1` and require the header:

```
Authorization: Bearer <MASTER_TOKEN>
```

Interactive documentation (Swagger UI) is available at `/api/v1/docs` when the server is running.

Main route modules:

- `chat` — conversation streaming.
- `session` — chat session management.
- `approval` — Human-in-the-Loop approvals.
- `mcp` — MCP tool listing and execution.
- `memory` — internal memory tools.

## MCP and Human-in-the-Loop (HITL)

- MCP servers are declared in `mcp.config.json` and loaded via `mcp-config.ts` → `mcp-tool-service.ts`.
- **HTTP**, **SSE**, and **stdio** transports are supported.
- `mcp.config.json` supports environment variables using the `${VAR}` syntax (for example, in headers or stdio commands).
- Tools listed in `autoApproveTools` run without confirmation.
- **All other tools require user approval** before execution.
- Read-only memory tools are exempt from HITL.
- The approval flow is managed in `routes/v1/approval.route.ts` and its associated repositories.

### Default MCP servers

The `mcp.config.json` file includes by default:

- **`deepwiki`** (HTTP): repository documentation.
- **`exa`** (HTTP): web search and page fetching. Requires `EXA_API_KEY`. The `web_search_exa` and `web_fetch_exa` tools are auto-approved.
- **`portainer`** (HTTP): Portainer management via `mcp-portainer-lite`. Requires `PORTAINER_MCP_URL` and `PORTAINER_MCP_TOKEN`. Read-only tools are auto-approved; mutations require HITL.
- **`arr`** (HTTP): Radarr/Sonarr via `mcp-arr-lite`. Requires `ARR_MCP_TOKEN` (and `ARR_MCP_URL`), plus `RADARR_URL`/`RADARR_API_KEY` and `SONARR_URL`/`SONARR_API_KEY` (see the [arr-mcp repo](https://github.com/cuti27/mcp-arr-lite)). `radarr_lookup`, `sonarr_lookup`, and `list_indexers` are auto-approved; add/search/grab require HITL.
  - **Reaching Radarr/Sonarr**: the `arr-mcp` container joins the external `jellyfin_default` network in `docker-compose.yml` so it can reach Radarr/Sonarr when they run on a separate network or behind custom domains. If `RADARR_URL`/`SONARR_URL` use a public hostname and the container cannot reach it (hairpin NAT / firewall), use the internal container name (e.g. `http://sonarr:8989`) or a `hosts` entry — see the root [`README.md`](../README.md#network-and-custom-domains).
- **`fetch`** (stdio): **temporarily disabled** due to the `private-ip` SSRF vulnerability in `mcp-fetch-server`. It can be re-enabled in `mcp.config.json` once patched.

To enable Exa, add your API key to `navi-core/.env`:

```bash
EXA_API_KEY=your_exa_api_key
```

The `Authorization: Bearer ${EXA_API_KEY}` header is injected automatically from the MCP configuration.

## Persistence

- Schema in `src/db/schema.ts`.
- Drizzle migrations are applied automatically when the server starts.
- Generate new migrations with `pnpm --filter navi-core exec drizzle-kit generate`.
- The `./data/` directory (database + memory) is created at runtime.

> **Important:** in production, mount `./data` on a persistent physical volume to avoid losing the agent state during cluster updates.

## Tests

- **Framework**: Vitest with Node environment.
- **Database**: temporary SQLite created with `mkdtempSync` and migrated with Drizzle.
- **Infrastructure**: `src/test/setup.ts` exports `createTestDb()`; factories in `test/factories.ts`; mocks in `test/mocks/`.
- **Coverage target**: ≥ 70 % lines in `src/` (excluding `index.ts` and pure types).

Run tests with:

```bash
pnpm --filter navi-core test
```

## Security

- The frontend never stores LLM credentials. All keys live exclusively in this backend's environment variables.
- Every request to `/api/v1/*` must include a valid `MASTER_TOKEN`.
- In production, expose `navi-core` only inside the cluster network or behind a TLS proxy.

## Important notes

- The project uses ESM (`"type": "module"`). Relative imports must include the `.js` extension (e.g. `./providers/factory-provider.js`), even though source files are `.ts`.
- `tsconfig.json` enables `verbatimModuleSyntax` and `module: NodeNext`; respect it when adding new imports.
- This service is deployed as a Docker container. See `docker-compose.yml` at the monorepo root and the [main README](../README.md#docker-deployment) for deployment instructions.
