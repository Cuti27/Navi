# navi-core

Core backend of **Navi**, the private AI Agent for Homelab.

This folder contains the **Orchestration and Logic Layer** of the system. It is a Node.js server built with [Hono](https://hono.dev/) and designed to act as a secure bridge between clients (frontend/mobile/desktop) and the various services in the cluster, including MCP (Model Context Protocol) servers.

> 🇪🇸 [Versión en español](./README.es.md)

## Goal

`navi-core` is the orchestrator brain that:

- Exposes a secure HTTP API for chat and agent management.
- Validates the **Master Token** on every incoming request.
- Safely holds the **LLM API Key** and other sensitive credentials (only in backend environment variables).
- Routes models by role (`assistant`, `coder`, optional `vision`) and optional `fallback` through `ModelRouter`.
- Manages conversation history in a centralized **SQLite** database via Drizzle ORM.
- Builds a **dynamic System Prompt** (date, time, and basic network info) for each LLM request.
- Implements the hybrid context strategy: **sliding window + summaries** with head+tail tool-output pruning (`pruneToolOutput`), `compaction_checkpoint` and `history_search`.
- Streams LLM responses via **SSE** and emits real-time Tool Calling status events, keeping runs alive in the background (`SessionRunManager`) with SSE reattach, explicit cancel, a FIFO mid-run queue + redirect and a global session-events stream.
- Accepts secure image uploads (PNG/JPEG/GIF/WebP validated by magic bytes) and routes image turns through the optional `vision` role.
- Transcribes voice through a configurable STT provider (`auto`, `groq`, `openai-compatible`, `local` or `disabled`), with optional vocabulary hints (`STT_VOCABULARY`).
- Tracks per-session model overrides (`modelOverride`, `SELECTABLE_MODELS`) and token usage (`totalInputTokens`/`totalOutputTokens`, SSE `usage`).
- Sends `ntfy` push notifications only on explicit request or when the _Avísame_ toggle is enabled for an active run.
- Acts as the main **MCP client**, connecting to MCP servers in the environment.
- Implements the **Human-in-the-Loop (HITL)** flow: pauses execution of any tool that modifies cluster state until it receives explicit user approval, with glob permissions (`Tool` / `Tool(argPattern)`).
- Provides structured user questions (`ask_user`) and the unified For You inbox (`/for-you`).
- Runs SQLite-backed scheduled tasks (`once`, `daily`, `weekdays`, `weekly`, `monthly`) with IANA/DST handling and no incoming webhooks or event hooks.
- Provides global accent-insensitive FTS5 search (`GET /search`), conversation rewind/branching (`POST /sessions/:id/rewind`), per-session artifacts (`GET /sessions/:id/artifacts`) and dynamic skills (`SKILL.md` under `SKILLS_DIR`).
- Manages disposable multi-file prototypes and serves authenticated previews on a separate port/origin, with optional PIN protection, safe Inspect mode and ZIP download.

## Technologies

- [Hono](https://hono.dev/) — lightweight Web Standards-based web framework.
- [@hono/zod-openapi](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) — OpenAPI/Swagger generation.
- [Vercel AI SDK](https://sdk.vercel.ai/) — LLM integration and streaming (`@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/mcp`).
- [Drizzle ORM](https://orm.drizzle.team/) — type-safe ORM for SQLite.
- [SQLite](https://www.sqlite.org/) + `better-sqlite3` — embedded local database with WAL.
- [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) + `onnxruntime-node` — local Whisper fallback for speech-to-text.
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

From the monorepo root you can also run the shared quality pipeline: `pnpm lint`, `pnpm lint:fix`, `pnpm format`, `pnpm format:check`, `pnpm check:all`, `pnpm knip`, `pnpm jscpd`, `pnpm test:all` and `pnpm verify:all`.

## Environment

Copy `.env.example` to `.env` and configure at least the required variables:

```bash
cp .env.example .env
```

### Providers and model roles

| Variable                                     | Required | Description                                                                                                                                                                                                                             | Default                                     |
| -------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `AI_MODEL`                                   | Yes      | Language model identifier for the `assistant` role (example/Compose default: `deepseek-v4.1-flash`).                                                                                                                                    | — (`deepseek-v4.1-flash` in `.env.example`) |
| `AI_PROVIDER`                                | Yes      | AI provider for the `assistant` role: `openai`, `anthropic`, `opencode`, or `google`.                                                                                                                                                   | `opencode` (example)                        |
| `AI_PROVIDER_API_KEY`                        | Yes\*    | Provider API key. \*For `google`, `GOOGLE_GENERATIVE_AI_API_KEY` may be used instead.                                                                                                                                                   | —                                           |
| `AI_PROVIDER_API_URL`                        | No       | Provider base URL. For `openai` it enables OpenAI-compatible endpoints (OpenRouter, Ollama, vLLM, etc.).                                                                                                                                | —                                           |
| `GOOGLE_GENERATIVE_AI_API_KEY`               | No       | Alternative Google Generative AI key used when `AI_PROVIDER=google` and `AI_PROVIDER_API_KEY` is unset.                                                                                                                                 | —                                           |
| `CODER_AI_PROVIDER` / `CODER_AI_MODEL`       | No       | Optional `coder` role provider/model; inherits `AI_PROVIDER`/`AI_MODEL` when omitted.                                                                                                                                                   | Inherited from `assistant`                  |
| `CODER_AI_PROVIDER_API_KEY`                  | No       | API key for `coder` when it uses a different provider; if same provider, `AI_PROVIDER_API_KEY` is reused.                                                                                                                               | Inherited when same provider                |
| `CODER_AI_PROVIDER_API_URL`                  | No       | Base URL for `coder` when it uses a different provider; if same provider, `AI_PROVIDER_API_URL` is reused.                                                                                                                              | Inherited when same provider                |
| `FALLBACK_AI_PROVIDER` / `FALLBACK_AI_MODEL` | No       | Optional fallback endpoint. Both must be set together.                                                                                                                                                                                  | —                                           |
| `FALLBACK_AI_PROVIDER_API_KEY`               | No       | API key for the fallback endpoint (required when fallback is configured).                                                                                                                                                               | —                                           |
| `FALLBACK_AI_PROVIDER_API_URL`               | No       | Base URL for the fallback endpoint.                                                                                                                                                                                                     | —                                           |
| `VISION_AI_PROVIDER` / `VISION_AI_MODEL`     | No       | Optional `vision` role for multimodal image inputs; when both are omitted the role inherits `assistant`.                                                                                                                                | Inherited from `assistant`                  |
| `VISION_AI_PROVIDER_API_KEY`                 | No       | API key for the `vision` role when it switches provider (for `google`, `GOOGLE_GENERATIVE_AI_API_KEY` is accepted).                                                                                                                     | Inherited when same provider                |
| `VISION_AI_PROVIDER_API_URL`                 | No       | Base URL for the `vision` role; inherits `AI_PROVIDER_API_URL` when it uses the same provider.                                                                                                                                          | Inherited when same provider                |
| `OPENCODE_SESSION_ID`                        | No       | Fallback session ID sent in the `x-opencode-session` header when using `opencode`. Requests tied to a conversation override it with the conversation id to keep routing/caching affinity per session. Random UUID per startup if unset. | Random UUID                                 |
| `OPENCODE_USER_AGENT`                        | No       | `User-Agent` used to identify Navi to OpenCode Go (must not be a generic SDK name).                                                                                                                                                     | `navi-core/0.1.0`                           |
| `OPENCODE_CLIENT`                            | No       | Client name sent in the `x-opencode-client` header when using `opencode`.                                                                                                                                                               | `navi-core`                                 |
| `SELECTABLE_MODELS`                          | No       | Comma-separated list of models selectable per session (`modelOverride`); accepts optional `provider:model` prefixes.                                                                                                                    | —                                           |

`GET /api/v1/providers/status` exposes the resolved role metadata (`assistant`, `coder` with `inherited`, `vision` with `inherited`, optional `fallback`, `supportedProviders`, plus optional `stt` and `ntfy` status) with sanitized base URLs and **never** API keys. Provider configuration examples are available in `.env.example`.

### Core, persistence, safety and voice

| Variable                                  | Required | Description                                                                                                                                                                                                                           | Default               |
| ----------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `MASTER_TOKEN`                            | Yes      | Bearer authentication token for all `/api/v1/*` routes. Generate with `openssl rand -hex 32`.                                                                                                                                         | —                     |
| `CORS_ORIGINS`                            | Yes      | Allowed origins (comma-separated list). The server fails to start if missing.                                                                                                                                                         | —                     |
| `DATABASE_URL`                            | No       | SQLite file path. Not present in `.env.example` but used by `drizzle.config.ts` and `src/index.ts`.                                                                                                                                   | `./data/navi.db`      |
| `MEMORY_DIR`                              | No       | Persistent memory directory.                                                                                                                                                                                                          | `./data/memory`       |
| `FILES_DIR`                               | No       | Directory where generated image files are stored.                                                                                                                                                                                     | `./data/files`        |
| `SKILLS_DIR`                              | No       | Directory containing dynamic skills (`SKILL.md` per skill); loaded at startup and reloadable.                                                                                                                                         | `./data/skills`       |
| `NAVI_PUBLIC_URL`                         | No       | Public Navi URL used for links injected by preview Inspect mode (e.g. `https://navi.example.com`).                                                                                                                                    | `""`                  |
| `COMPACTION_THRESHOLD`                    | No       | Message compaction threshold.                                                                                                                                                                                                         | `30`                  |
| `MAX_TOOL_STEPS`                          | No       | Maximum tool-calling steps per turn (1–50).                                                                                                                                                                                           | `12`                  |
| `STREAM_INACTIVITY_MS`                    | No       | SSE stream inactivity timeout in milliseconds (`0` disables it; optional range `10000`–`900000`). Out-of-range or invalid values fall back to `0`.                                                                                    | `0`                   |
| `TITLE_MODEL`                             | No       | Model used to auto-generate session titles after the first message.                                                                                                                                                                   | `AI_MODEL`            |
| `TITLE_MAX_WORDS`                         | No       | Max words for auto-generated session titles.                                                                                                                                                                                          | `6`                   |
| `AI_SYSTEM_PROMPT`                        | No       | Additional system prompt fragment.                                                                                                                                                                                                    | `""`                  |
| `LOG_LEVEL`                               | No       | Pino log level (`debug`, `info`, `warn`, `error`, ...).                                                                                                                                                                               | `info`                |
| `NODE_ENV`                                | No       | Node environment (`development`, `production`); `production` disables Swagger docs.                                                                                                                                                   | `development`         |
| `MAX_BODY_SIZE`                           | No       | Maximum request body size in bytes.                                                                                                                                                                                                   | `10485760` (10 MB)    |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | No       | Rate limit per window (default `100` in production, `1000` in development) and window in ms.                                                                                                                                          | `100`/`1000`; `60000` |
| `STT_PROVIDER`                            | No       | Speech-to-text backend: `auto`, `groq`, `openai-compatible`, `local` or `disabled`. `auto` uses Groq when `GROQ_API_KEY` is set, an OpenAI-compatible endpoint when `STT_API_URL`/`STT_API_KEY` are set, and otherwise local Whisper. | `auto`                |
| `GROQ_API_KEY`                            | No       | Groq API key; filling only this key uses `whisper-large-v3-turbo` on Groq's free tier with raw audio from iOS/mobile.                                                                                                                 | —                     |
| `STT_API_URL` / `STT_API_KEY`             | No       | Custom OpenAI-compatible transcription endpoint and key (used by `openai-compatible`, or by `auto` when set).                                                                                                                         | —                     |
| `STT_MODEL`                               | No       | Model id: defaults to `whisper-large-v3-turbo` (`groq`), `whisper-1` (`openai-compatible`) or `Xenova/whisper-base` (`local`).                                                                                                        | Per provider          |
| `STT_LANGUAGE`                            | No       | Language passed to the transcriber (remote and local).                                                                                                                                                                                | `es`                  |
| `STT_CACHE_DIR`                           | No       | Directory where the local Whisper model is downloaded on first use.                                                                                                                                                                   | `./data/transformers` |
| `MAX_AUDIO_SECONDS`                       | No       | Max audio duration (seconds) allowed per local Whisper transcription.                                                                                                                                                                 | `120`                 |
| `STT_VOCABULARY`                          | No       | Comma-separated terminology hints for OpenAI-compatible and Groq STT providers (max 100 terms / 800 chars).                                                                                                                           | —                     |
| `NTFY_URL`                                | No       | `ntfy` server base URL (e.g. `https://ntfy.example.com`, LAN only when self-hosted). With `NTFY_TOPIC` it enables `notify_send`.                                                                                                      | —                     |
| `NTFY_TOPIC`                              | No       | `ntfy` topic for notifications.                                                                                                                                                                                                       | —                     |
| `NTFY_TOKEN`                              | No       | Optional bearer token if the `ntfy` topic requires authentication.                                                                                                                                                                    | —                     |
| `EXA_API_KEY`                             | No       | [Exa](https://exa.ai/) API key for web search via MCP. Enables the `exa` server.                                                                                                                                                      | —                     |

### MCP servers

| Variable                                  | Required | Description                                                                                                                                                    | Default                       |
| ----------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `ISOPULSE_MCP_URL` / `ISOPULSE_MCP_TOKEN` | No       | isoPulse Second Brain MCP URL and **READ-only** token (never `ADMIN`). Both are required to enable the `isopulse` server; otherwise it is skipped.             | —                             |
| `DOKPLOY_MCP_URL` / `DOKPLOY_MCP_TOKEN`   | No       | Optional Dokploy MCP HTTP endpoint and bearer token. Both are required for the `dokploy` server to connect.                                                    | —                             |
| `ARR_MCP_URL` / `ARR_MCP_TOKEN`           | No       | Arr MCP server URL and bearer token (used by the `arr` server).                                                                                                | `http://arr-mcp:3000/mcp` / — |
| `RADARR_URL` / `RADARR_API_KEY`           | No       | Radarr URL and API key consumed by the `arr-mcp` container (Compose).                                                                                          | `http://radarr:7878` / —      |
| `SONARR_URL` / `SONARR_API_KEY`           | No       | Sonarr URL and API key consumed by the `arr-mcp` container (Compose).                                                                                          | `http://sonarr:8989` / —      |
| `DOKPLOY_MCP_IMAGE`                       | No       | Compose-only: own HTTP wrapper image for the optional `dokploy-mcp` sidecar (profile `dokploy`). There is no confirmed official HTTP image for `@dokploy/mcp`. | —                             |
| `DOKPLOY_URL` / `DOKPLOY_API_KEY`         | No       | Compose-only: Dokploy instance URL and least-privilege API key passed to the `dokploy-mcp` wrapper.                                                            | —                             |
| `DOKPLOY_TOOL_PRESET`                     | No       | Compose-only: wrapper tool preset; `minimal` is recommended.                                                                                                   | `minimal`                     |

### Prototypes, previews and workspaces

| Variable                    | Required | Description                                                                                                                                                                                                                                         | Default                     |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `WORKSPACES_DIR`            | No       | Persistent work directory (`/app/workspaces` in Docker) containing `protos/` and `projects/`.                                                                                                                                                       | `./data/workspaces`         |
| `PREVIEW_ENABLED`           | No       | Starts the authenticated preview server on `PREVIEW_PORT` unless set to `false`.                                                                                                                                                                    | `true`                      |
| `PREVIEW_PORT`              | No       | Port for the separate preview server (not the API port 3000).                                                                                                                                                                                       | `3002`                      |
| `PREVIEW_PUBLIC_URL`        | No       | Public origin used to build preview links (should differ from the main app origin).                                                                                                                                                                 | `http://localhost:3002`     |
| `PREVIEW_SIGNING_SECRET`    | No       | Long random secret for signing preview tokens. If omitted, a key is derived from `MASTER_TOKEN`. Generate with `openssl rand -hex 32`.                                                                                                              | Derived from `MASTER_TOKEN` |
| `PREVIEW_TOKEN_TTL_SECONDS` | No       | Preview token validity in seconds.                                                                                                                                                                                                                  | `86400` (24 h)              |
| `PREVIEW_ALLOW_CDNS`        | No       | Controlled hybrid CSP: when `true` (or unset), allows only specific public CDNs (`cdn.jsdelivr.net`, `unpkg.com`, `tessdata.projectnaptha.com`) while LAN/`self` remain blocked in `connect-src`. `false`/`0` restores strict `connect-src 'none'`. | `true`                      |

### Docker Compose / Dokploy reference (not read directly by navi-core)

| Variable               | Required | Description                                                                   | Default                        |
| ---------------------- | -------- | ----------------------------------------------------------------------------- | ------------------------------ |
| `NAVI_NETWORK`         | No       | Compose default stack network name.                                           | `navi_default`                 |
| `DOKPLOY_NETWORK`      | No       | External Dokploy/Traefik network joined by the stack. Must exist on the host. | `dokploy-network`              |
| `GITHUB_USER`          | No       | GitHub username for Docker image namespace when using docker-compose.         | `cuti27`                       |
| `NUXT_PUBLIC_API_BASE` | No       | Frontend API base URL injected into the frontend container.                   | `http://navi-core:3000/api/v1` |

> `AI_MODEL`, `AI_PROVIDER` and an API key are required: the server fails to start if missing.
> `MASTER_TOKEN` has no default; without it all requests will return `401`.
> `CORS_ORIGINS` is required: the server fails to start if missing.

## Architecture within the monorepo

```
┌─────────────────┐
│   Frontend(s)   │  ← Vue/Nuxt + Tauri (web/desktop/mobile)
└────────┬────────┘
         │ Master Token + SSE
         ▼
┌─────────────────┐         ┌──────────────────────────┐
│   navi-core     │ ──────▶ │ Preview server :3002     │
│  (Node + Hono)  │         │ /p/<slug>/<token>/       │
└────────┬────────┘         └──────────────────────────┘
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
├── chat/              # Chat logic, streaming, titles, transcription, compaction
├── config/            # Limits and provider/role constants
├── db/                # SQLite client, schema, repositories, and migrations
├── files/             # Generated file store
├── logger/            # Pino logger setup
├── memory/            # Internal agent memory (store, repo, tools)
├── mcp/               # MCP tool configuration and service
├── notifications/     # ntfy service and on-demand notify_send tool
├── middleware/        # Hono middleware (CORS, security headers, rate/body limits, logging, masterAuth)
├── preview/           # HMAC preview tokens and static preview server
├── prompts/           # Dynamic system prompt builder
├── prototypes/        # Multi-file prototype manager and agent tools
├── providers/         # AI provider factory, implementations and ModelRouter
├── routes/v1/         # API v1 HTTP routes
├── schedules/         # SQLite scheduled tasks (calculator, SchedulerService, tools)
├── skills/            # Dynamic skills store (SKILL.md), tools and routes
├── test/              # Test utilities, factories, and mocks
└── index.ts           # Entry point (port 3000 hardcoded + preview port)
```

## API

All routes under `/api/v1` require the header:

```
Authorization: Bearer <MASTER_TOKEN>
```

Interactive documentation (Swagger UI) is available at `/api/v1/docs` (and `/api/v1/openapi.json`) when the server is running in non-production mode. `GET /health` on port 3000 is unauthenticated for Docker healthchecks.

Main route modules:

- `chat` — `POST /chat` (SSE streaming, accepts `attachmentIds`), `POST /chat/transcribe` (configurable STT), `POST /chat/:sessionId/cancel` (explicit Stop), `POST /chat/:sessionId/notify-on-finish` (_Avísame_ toggle), `GET/POST/DELETE /chat/:sessionId/queue` + `DELETE /chat/:sessionId/queue/:queueId` (FIFO mid-run queue) and `POST /chat/:sessionId/redirect` (priority redirect that aborts and restarts the turn).
- `session` — `/sessions` and `/sessions/:id` session management (enriched with `runState`, `statusMessage`, `pendingApprovalsCount`, `openQuestionsCount`, `unread`, `modelOverride`, tokens), `PATCH /sessions/:id` (`title`/`modelOverride`), `GET /sessions/:id/stream` to reattach, `GET /sessions/events` (global SSE snapshot + `session-status` updates), `POST /sessions/:id/mark-read`, `POST /sessions/:id/rewind` and `GET /sessions/:id/artifacts`.
- `approval` — `GET/POST /chat/approvals` Human-in-the-Loop approvals.
- `for-you` — `GET /for-you` inbox (pending approvals, open questions, unread sessions), `GET /sessions/:id/questions`, `POST /questions/:id/answer`, `POST /questions/:id/dismiss`.
- `search` — `GET /search` global accent-insensitive FTS5 search across sessions and messages.
- `skill` — `GET /skills`, `GET /skills/:slug` and `POST /skills/reload`.
- `schedule` — `GET/POST /schedules`, `GET/PATCH/DELETE /schedules/:id` and `POST /schedules/:id/run-now`.
- `mcp` — `GET /mcp/services`, `GET /mcp/tools`, `PATCH /mcp/tools/:name`.
- `memory` — `GET/POST /memory`, `GET /memory/search`, `POST /memory/reindex`, `DELETE /memory/:id`.
- `files` — `POST /files` for image uploads (multipart `sessionId` + `file`, magic-byte validation PNG/JPEG/GIF/WebP, max 10 MB) and `GET /files/:id` for generated/uploaded files.
- `providers` — `GET /providers/status` for role/provider metadata (including `vision`, `stt` and `ntfy`) and selectable models without secrets.
- `prototypes` — `GET /prototypes`, `POST /prototypes/:slug/preview-token`, `PUT/DELETE /prototypes/:slug/pin`, `GET /prototypes/:slug/download` (ZIP), `POST /prototypes/:slug/promote`, `DELETE /prototypes/:slug`.

### Background runs, images, voice and notifications

- **`SessionRunManager`** keeps each run alive independently of the HTTP connection: disconnecting an SSE subscriber never aborts the run. Snapshots replay accumulated text, tool results, generated files, pending approvals, queued messages and status messages on reattach (`GET /api/v1/sessions/:id/stream`). Starting a second run on the same session returns `409`. Cancellation aborts the run and emits `done` with `reason: "cancelled"`. The global `GET /api/v1/sessions/events` stream sends an initial `snapshot` event (deriving `awaiting-approval` only from pending approvals, never open questions alone) and `session-status` updates (with 15 s keepalives).
- **Mid-run queue and redirect:** additional messages are queued FIFO per active session and drained after the turn finishes; redirect inserts a priority message at the front and aborts the current run to process it immediately.
- **Structured questions:** `ask_user` creates user questions with options, optional recommended option, `requiresTap` (requires at least two options) and `allowFreeText`; the frontend renders them as tap cards and `/for-you` aggregates them with approvals and unread sessions.
- **Compaction and history:** `pruneToolOutput` keeps a head+tail slice of long tool outputs before summarizing, `compaction_checkpoint` persists critical facts for the next compaction, and `history_search` searches the full original history (accent-insensitive FTS5 when available).
- **Search, rewind, schedules and skills:** `GET /search` provides global FTS5 search; `POST /sessions/:id/rewind` branches a new session from a message; `/schedules` stores SQLite tasks with `once`/`daily`/`weekdays`/`weekly`/`monthly` cadences, IANA timezones and DST handling via `SchedulerService` (no incoming webhooks or event hooks); `/skills` loads `SKILL.md` documents from `SKILLS_DIR` with the read-only `load_skill` tool and `/skills/reload`.
- **Token usage:** `POST /chat` streams `usage` events and sessions persist `totalInputTokens`/`totalOutputTokens`; `modelOverride` is validated against `SELECTABLE_MODELS`.
- **Images:** `POST /api/v1/files` validates the actual bytes (PNG/JPEG/GIF/WebP) and rejects anything else with `415`. Uploaded files are stored under `FILES_DIR` and referenced from chat turns via `attachmentIds` (max 5). When a turn includes images, the chat resolves the optional `vision` role; models that do not support images produce a safe Spanish error suggesting `VISION_AI_PROVIDER`/`VISION_AI_MODEL`.
- **STT:** `POST /api/v1/chat/transcribe` delegates to the provider built from `STT_PROVIDER`. Remote providers accept compressed raw audio (WebM/MP4/M4A/OGG/MP3/WAV) directly; local Whisper (`@huggingface/transformers` with `onnxruntime-node`) expects 16 kHz WAV and enforces `MAX_AUDIO_SECONDS`. `STT_PROVIDER=disabled` returns `503`.
- **`ntfy`:** `NTFY_URL` + `NTFY_TOPIC` (optional `NTFY_TOKEN`) enable the `notify_send` tool (`title`, `message`, optional `priority`/`clickUrl`/`tags`) and run-finished notifications. `notify_send` is auto-approved but the prompt restricts it to explicit user requests; the per-run toggle is set via `POST /api/v1/chat/:sessionId/notify-on-finish` and notifications fire only for runs that enabled it.

### Providers and model roles

- Supported providers: **`openai`** (uses the chat completions API and accepts an optional OpenAI-compatible `baseURL` via `AI_PROVIDER_API_URL`), **`anthropic`** (`@ai-sdk/anthropic`), **`opencode`** (with the OpenCode session/client/user-agent headers), and **`google`** (`@ai-sdk/google`; accepts `GOOGLE_GENERATIVE_AI_API_KEY` as fallback key).
- Roles: `assistant` is the required main role; `coder` and `vision` are optional and inherit `assistant` when no `CODER_AI_*` / `VISION_AI_*` variables are set. If `coder`/`vision` use the same provider as `assistant`, their API key and base URL are inherited unless overridden.
- Fallback: optional `FALLBACK_AI_*` endpoint, included in status metadata.
- `GET /api/v1/providers/status` returns:
  `{ assistant: { provider, model, baseUrl }, coder: { provider, model, baseUrl, inherited }, vision: { provider, model, baseUrl, inherited }, fallback: { ... } | null, supportedProviders: ["openai","anthropic","opencode","google"], stt: { provider, enabled, model, acceptsRawAudio }, ntfy: { enabled, url, topic } }`.
- Credentials are never returned; base URLs are stripped of credentials, query strings, and fragments.
- Google provider usage and model roles: configure `GOOGLE_GENERATIVE_AI_API_KEY` and the `VISION_AI_*` variables as shown in `.env.example`.

## MCP and Human-in-the-Loop (HITL)

- MCP servers are declared in `mcp.config.json` and loaded via `mcp-config.ts` → `mcp-tool-service.ts`.
- **HTTP**, **SSE**, and **stdio** transports are supported.
- `mcp.config.json` supports environment variables using `${VAR}` and `${VAR:-default}` syntax.
- **`requiredEnv`**: servers with missing required variables (or unresolved `${VAR}` placeholders) are disabled at startup and logged with the missing variable names.
- **`allowTools`** limits the tools discovered/exposed to an allowlist; **`denyTools`** is a denylist that takes precedence over `allowTools` and also prevents a denied tool from being treated as read-only/auto-approved.
- HITL permission rules support glob patterns on tool names and arguments: `Tool` or `Tool(argPattern)` (`*` and `?` wildcards). `denyTools` always takes precedence.
- Tools listed in `autoApproveTools` (or marked read-only by the server) run without confirmation.
- **All other tools require user approval** before execution.
- Read-only memory, history (`history_search`, `compaction_checkpoint`), skill (`load_skill`), sandbox prototype tools and `ask_user` are exempt from HITL.
- The approval flow is managed in `routes/v1/approval.route.ts` and its associated repositories.

### Default MCP servers

The `mcp.config.json` file includes by default:

- **`deepwiki`** (HTTP, enabled): repository documentation. `read_wiki_structure`, `read_wiki_contents`, and `ask_question` are auto-approved.
- **`exa`** (HTTP, enabled, `requiredEnv: EXA_API_KEY`): web search and page fetching via `web_search_exa`/`web_fetch_exa`, both auto-approved.
- **`arr`** (HTTP, enabled, `requiredEnv: ARR_MCP_TOKEN`): Radarr/Sonarr via `mcp-arr-lite`. `radarr_lookup`, `sonarr_lookup`, and `list_indexers` are auto-approved; add/search/grab require HITL. The `arr-mcp` container needs `RADARR_URL`/`RADARR_API_KEY` and `SONARR_URL`/`SONARR_API_KEY`.
  - **Reaching Radarr/Sonarr**: the `arr-mcp` container joins the external `${DOKPLOY_NETWORK:-dokploy-network}` network in `docker-compose.yml` (plus the stack `default` network) so it can reach Radarr/Sonarr when they run on that network or behind custom domains. If `RADARR_URL`/`SONARR_URL` use a public hostname and the container cannot reach it (hairpin NAT / firewall), use the internal container name (e.g. `http://sonarr:8989`) or a `hosts` entry — see the root [`README.md`](../README.md#network-and-custom-domains).
- **`isopulse`** (HTTP, enabled, `requiredEnv: ISOPULSE_MCP_URL` and `ISOPULSE_MCP_TOKEN`): isoPulse Second Brain at `ISOPULSE_MCP_URL`. Both `ISOPULSE_MCP_URL` and `ISOPULSE_MCP_TOKEN` are required to enable this server; use a **READ-only** token, never an `ADMIN` token. `allowTools` and `autoApproveTools` restrict it to read tools: `kb_index`, `kb_search`, `kb_get_page`, `kb_context_pack`, `kb_graph`, `get_topology`, `get_live_metrics`, `list_sources`, `search_docs`.
- **`dokploy`** (HTTP, enabled, `requiredEnv: DOKPLOY_MCP_URL` and `DOKPLOY_MCP_TOKEN`): optional Dokploy MCP via a sidecar HTTP wrapper (no `npx`; profile `dokploy` in Compose, own image in `DOKPLOY_MCP_IMAGE`, walled off from `docker.sock`, presets such as `minimal`). Auto-approved tools: `project-all`, `project-one`, `application-one`, `server-all`, `server-one`.
- **`portainer`** (HTTP, **disabled**): Portainer is retired; the server is disabled and `PORTAINER_*` variables are no longer used.
- **`fetch`** (stdio, **disabled**): disabled due to the `private-ip` SSRF vulnerability in `mcp-fetch-server`; it can be re-enabled in `mcp.config.json` once patched.

## Prototypes and preview

Multi-file web prototypes live in a disposable sandbox and can be promoted to persistent projects:

- **Storage:** `WORKSPACES_DIR` (default `./data/workspaces`) with:
  - `protos/<slug>/` — disposable prototype directory with `.prototype.json` metadata.
  - `projects/<slug>/` — persistent copy created by promotion.
- **Prototype rules:** slug `^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$` (3–50 chars, no dots); relative POSIX paths only, no traversal, hidden files/dotfiles, symlinks, or absolute paths. Limits: 512 KiB per file, 5 MiB per prototype, 50 files per prototype, 50 prototypes.
- **API routes:** `GET /api/v1/prototypes` (list with freshly signed preview URLs and `protected` flag), `POST /api/v1/prototypes/:slug/preview-token`, `PUT/DELETE /api/v1/prototypes/:slug/pin` (set/clear optional PIN), `GET /api/v1/prototypes/:slug/download` (ZIP archive, `Content-Disposition: attachment`), `POST /api/v1/prototypes/:slug/promote`, `DELETE /api/v1/prototypes/:slug`.
- **Agent tools:**
  - **Auto-approved (sandbox-only):** `prototype_list`, `prototype_read_file`, `prototype_create`, `prototype_write_files`, `prototype_get_preview_url`, `prototype_set_pin`.
  - **HITL approval required:** `prototype_delete`, `prototype_promote`.
- **Optional PIN protection:** PINs are 4–32 non-whitespace characters, stored as a salted `scrypt` hash in `.prototype.json` (`auth.mode = "pin"`), never in plaintext. The preview unlock form (`POST /p/:slug/:token/__auth`) sets a signed `HttpOnly` / `SameSite=Lax` cookie (`navi_pauth_<slug>`, 12 h TTL, `Secure` under HTTPS) bound to the slug and auth hash. Failed attempts are rate-limited per IP+slug to **10 failures / 15 minutes** (HTTP 429), and `POST /p/:slug/:token/__logout` clears the cookie.
- **Generated aesthetic:** the dynamic system prompt instructs the model to default to a precise technical design inspired by Precision CAD / Analogue Blueprint (VaultTrack/isoPulse) with the Navi palette, 2–4 px corners and tabular numerals.
- **Preview server:** separate Hono app served on `PREVIEW_PORT` (default `3002`, disabled with `PREVIEW_ENABLED=false`), with `GET /health` and preview URLs `/p/<slug>/<token>/`:
  - `GET /p/:slug/:token` redirects (302) to `/p/:slug/:token/`; assets are served relative to that prefix.
  - Tokens are HMAC-SHA256 signed payloads (`{ slug, exp }`), verified with `timingSafeEqual`, bound to the slug and validated against `PREVIEW_TOKEN_TTL_SECONDS` (default 86400 s). Signing uses `PREVIEW_SIGNING_SECRET` or a key derived from `MASTER_TOKEN` when no explicit secret is set.
  - Every preview response sets `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Cache-Control: no-store`, plus a CSP controlled by `PREVIEW_ALLOW_CDNS` (default `true`): hybrid CSP `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com; img-src 'self' data: blob: https://cdn.jsdelivr.net https://unpkg.com; font-src 'self' data: https://cdn.jsdelivr.net https://unpkg.com; worker-src 'self' blob:; child-src 'self' blob:; connect-src https://cdn.jsdelivr.net https://unpkg.com https://tessdata.projectnaptha.com data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. LAN, `self`, wildcard and plain HTTP origins are never allowed in `connect-src`. With `PREVIEW_ALLOW_CDNS=false` (or `0`) the strict fallback applies: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
  - `PREVIEW_PUBLIC_URL` should point to a different origin than the main frontend (e.g. `https://preview.example.com`) so untrusted preview HTML/JS cannot read app cookies or tokens.
  - **Inspect mode:** `?inspect=1` injects `/p/<slug>/<token>/__navi_inspect.js` (same-origin static script allowed by the CSP) with a safe DOM overlay that never reads Navi secrets, tokens or `localStorage`; `NAVI_PUBLIC_URL` sets the public link target.
  - The `/chat?draft=&slug=` landing creates a session from a prototype edit draft and prefills the chat composer.

## Persistence

- Schema in `src/db/schema.ts`.
- Drizzle migrations are applied automatically when the server starts.
- Generate new migrations with `pnpm --filter navi-core exec drizzle-kit generate`.
- The `./data/` directory (database + memory) and `WORKSPACES_DIR` are created at runtime.

> **Important:** in production, mount `./data` and `/app/workspaces` on persistent volumes to avoid losing the agent state and prototypes during cluster updates.

## Docker

- `navi-core/Dockerfile` is multi-stage on **`node:24-slim`** (not Alpine), runs as non-root `navi` (UID/GID `1001`), and exposes `3000` (API) and `3002` (previews).
- `DATABASE_URL`, `MEMORY_DIR`, `FILES_DIR`, `STT_CACHE_DIR`, `SKILLS_DIR`, `WORKSPACES_DIR` and `PREVIEW_PORT` have production defaults set in the Dockerfile.
- The container `HEALTHCHECK` calls `GET /health` on port `3000`.
- This service is prepared for Dokploy/Compose deployment; see `docker-compose.yml` and the root [`README.md`](../README.md#docker-deployment).

## Tests

- **Framework**: Vitest with Node environment.
- **Database**: temporary SQLite created with `mkdtempSync` and migrated with Drizzle.
- **Infrastructure**: `src/test/setup.ts` exports `createTestDb()`; factories in `test/factories.ts`; mocks in `test/mocks/`.
- **Current suite**: **69 test files, 618 tests** covering DB schema/repositories, chat/compaction/titles/limits/history/background runs/images/cancel/queue/rewind/user questions, files uploads and magic bytes, STT providers, ntfy tool, schedules, skills, global search, artifacts, MCP config/service (including HITL glob permissions), memory, middleware (including CORS `PUT`), providers and `ModelRouter` (including `vision` and `SELECTABLE_MODELS`), preview tokens/server/PIN/Inspect, prototype manager/tools/routes/ZIP, and API routes.
- **Coverage target**: ≥ 70 % lines in `src/` (excluding `index.ts` and pure types).

Run tests with:

```bash
pnpm --filter navi-core test
```

## Security

- The frontend never stores LLM credentials. All keys live exclusively in this backend's environment variables.
- Every request to `/api/v1/*` must include a valid `MASTER_TOKEN`.
- In production, expose `navi-core` only inside the cluster network or behind a TLS proxy; keep the preview port behind Traefik/the preview domain and never expose it directly to the Internet.
- Image uploads are validated by magic bytes (PNG/JPEG/GIF/WebP only) and capped at 10 MB; preview PINs use salted `scrypt` hashes, signed `HttpOnly` cookies and rate limiting.
- `ntfy` is intended for LAN use and only fires on explicit request or when the _Avísame_ toggle is enabled.
- Configure both `ISOPULSE_MCP_URL` and `ISOPULSE_MCP_TOKEN` to enable `isopulse`, and use a token with **READ** permissions only; never an `ADMIN` token.
- The optional `dokploy-mcp` sidecar runs without `docker.sock`, with `no-new-privileges:true` and least-privilege API keys.

## Important notes

- The project uses ESM (`"type": "module"`). Relative imports must include the `.js` extension (e.g. `./providers/factory-provider.js`), even though source files are `.ts`.
- `tsconfig.json` enables `verbatimModuleSyntax` and `module: NodeNext`; respect it when adding new imports.
- The main API port `3000` is hardcoded; the preview server port is configurable via `PREVIEW_PORT`.
- This service is deployed as a Docker container. See `docker-compose.yml` at the monorepo root and the [main README](../README.md#docker-deployment) for deployment instructions.

## Additional documentation

- [`README.md`](../README.md) — Monorepo overview, deployment and cross-package commands.
- [`AGENTS.md`](../AGENTS.md) — Architecture, commands, conventions, and gotchas.
