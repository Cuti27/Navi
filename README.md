# Navi

Private AI Agent for Homelab.

Navi is a self-contained artificial intelligence assistant designed to run inside your home cluster. It consists of an orchestration backend (`navi-core`) and a web interface (`frontend`) that communicate securely using a master token.

## Monorepo structure

This repository is a pnpm workspace with two main packages:

| Package                               | Description                                                                                           | Technologies                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [`navi-core/`](./navi-core/README.md) | Orchestration backend, AI, memory, and MCP tools.                                                     | Hono, Node.js, Vercel AI SDK, Drizzle ORM, SQLite       |
| [`frontend/`](./frontend/README.md)   | Web UI and installable PWA on iOS, Android, and desktop; also ready to target Tauri v2 in the future. | Nuxt 3, Tailwind v4, shadcn-nuxt, Pinia, @vite-pwa/nuxt |

> 🇪🇸 [Versión en español](./README.es.md)

## Prerequisites

- [Node.js](https://nodejs.org/) (LTS version recommended)
- [pnpm](https://pnpm.io/) (`shamefully-hoist=true` is already configured in `.npmrc`)

## Quick start

```bash
# Install all workspace dependencies
pnpm install

# Configure the backend
cp navi-core/.env.example navi-core/.env
# Edit navi-core/.env with your credentials (AI_MODEL, MASTER_TOKEN, etc.)
```

## Main commands

All commands are run from the monorepo root:

```bash
# Start backend (:3000) and frontend (:3001) in parallel
pnpm dev

# Backend only
pnpm dev:core

# Frontend only
pnpm dev:web

# Build both packages
pnpm build

# Run all tests (Vitest for both packages)
pnpm test

# Run tests with coverage
pnpm test:coverage

# E2E tests (Playwright, dev server starts automatically)
pnpm test:e2e

# Code quality and formatting
pnpm lint
pnpm lint:fix
pnpm format
pnpm format:check
pnpm check:all
pnpm knip
pnpm jscpd

# Full quality + tests pipeline used by the project gate
pnpm test:all
pnpm verify:all
```

Quality tooling is configured in `.oxlintrc.json` (oxlint), `.oxfmtrc.json` (oxfmt), `knip.json` (unused code/dependencies) and `.jscpd.json` (duplication threshold 3 %). `pnpm verify:all` chains `check:all` (`typecheck` + `lint` + `format:check`), `knip`, `jscpd`, and `test:all` (`test` + `build` + `test:e2e`).

See [`AGENTS.md`](./AGENTS.md) for the full command list and project conventions.

## AI providers and model roles

`navi-core` routes models through `ModelRouter` and supports four providers: `openai` (including OpenAI-compatible `baseURL` endpoints), `anthropic`, `opencode`, and `google` (`@ai-sdk/google`). Configuration is split by role:

- **`assistant`** — required main role (`AI_PROVIDER`, `AI_MODEL`, `AI_PROVIDER_API_KEY`, optional `AI_PROVIDER_API_URL`).
- **`coder`** — optional (`CODER_AI_*`); it inherits the `assistant` provider/model when omitted and reuses the assistant API key/base URL when it points to the same provider.
- **`vision`** — optional (`VISION_AI_*`) for multimodal image inputs; it inherits `assistant` when omitted (for `google`, `GOOGLE_GENERATIVE_AI_API_KEY` is accepted as a fallback key).
- **Fallback** — optional (`FALLBACK_AI_*`) secondary endpoint.

`GET /api/v1/providers/status` (protected by `MASTER_TOKEN`) returns the configured providers, models, sanitized base URLs, the `inherited` flag for `coder`/`vision`, `supportedProviders`, STT and `ntfy` status, never API keys. Configuration examples are available in `.env.example`.

## Chat capabilities

- **Background runs and reattach:** `SessionRunManager` decouples each run from the HTTP connection; closing the tab only detaches the local SSE reader. Reattach with `GET /api/v1/sessions/:id/stream`, cancel explicitly with `POST /api/v1/chat/:sessionId/cancel` (Stop button), and follow all sessions through the global SSE endpoint `GET /api/v1/sessions/events`. Home shows live `TRABAJANDO` / `APROBACIÓN` / `ERROR` badges per session.
- **Images and optional vision role:** upload images with `POST /api/v1/files` (`multipart/form-data` with `sessionId` and `file`, up to 10 MB). The backend validates PNG/JPEG/GIF/WebP by magic bytes (never trusting the declared MIME type). The frontend compresses images to at most 1600 px before uploading and sends `attachmentIds` in `POST /api/v1/chat`; when images are present the backend resolves the optional `vision` role.
- **Configurable speech-to-text:** `POST /api/v1/chat/transcribe` uses `STT_PROVIDER` (`auto` | `groq` | `openai-compatible` | `local` | `disabled`). With `auto`, setting only `GROQ_API_KEY` enables Groq `whisper-large-v3-turbo` on its free tier with **raw audio** (WebM/MP4/M4A/OGG/MP3/WAV) from iOS/mobile; otherwise it falls back to an OpenAI-compatible endpoint (`STT_API_URL`/`STT_API_KEY`) or local Whisper (`@huggingface/transformers` on `onnxruntime-node`). The `/status` page shows the active provider, model and raw-audio support.
- **`ntfy` notifications on demand:** configure `NTFY_URL`, `NTFY_TOPIC` and optional `NTFY_TOKEN` (for example `https://ntfy.example.com`, LAN only when self-hosted). Navi only notifies through the `notify_send` tool when explicitly asked, or when the _Avísame_ toggle is enabled for an active run (`POST /api/v1/chat/:sessionId/notify-on-finish`).
- **For You inbox and structured questions:** `/for-you` groups pending approvals, open user questions and unread sessions (`GET /api/v1/for-you`, `POST /api/v1/sessions/:id/mark-read`). The `ask_user` tool records structured questions with options, recommended choice, `requiresTap` (at least two options) and `!allowFreeText` for tap-only replies.
- **Mid-run queue and redirect:** while a run is active, additional messages can be queued FIFO (`GET/POST/DELETE /api/v1/chat/:sessionId/queue`, `DELETE /api/v1/chat/:sessionId/queue/:queueId`). The _Redirigir_ button inserts a priority message and aborts the current turn to start the new one immediately (`POST /api/v1/chat/:sessionId/redirect`).
- **Per-session model and token usage:** `PATCH /api/v1/sessions/:id` accepts `modelOverride` validated against `SELECTABLE_MODELS`; sessions persist `totalInputTokens`/`totalOutputTokens` and the SSE stream emits `usage` events.
- **Smart compaction and history tools:** long tool outputs are pruned head+tail (`pruneToolOutput`) before summarization, `compaction_checkpoint` preserves critical facts across compactions, and `history_search` searches the full original conversation history.
- **Global search and rewind:** `GET /api/v1/search` provides accent-insensitive FTS5 search across sessions and messages (frontend `⌘K`/`Ctrl+K`); `POST /api/v1/sessions/:id/rewind` branches a new session from a chosen message and copies the prior context.
- **Dynamic skills:** `SKILL.md` files under `SKILLS_DIR` are loaded as skills (`load_skill` tool, `GET /api/v1/skills`, `POST /api/v1/skills/reload`, `/skills` UI and `/comando` autocomplete).
- **Schedules:** SQLite-backed scheduled tasks at `/schedules` (`once`, `daily`, `weekdays`, `weekly`, `monthly`) with IANA timezones and DST handling via `SchedulerService`. There are no incoming webhooks or event hooks.
- **Artifacts and unread state:** the per-session artifacts drawer (`GET /api/v1/sessions/:id/artifacts`) lists files and `sessionId`-linked prototypes; sessions track a `mark-read` state for the unread indicator.
- **Status view:** `/status` displays AI providers (`assistant`, `coder`, `vision`, `fallback`), STT, `ntfy`, loaded skills, MCP servers and per-tool enable/disable toggles (`PATCH /api/v1/mcp/tools/:name`).
- **CORS:** `API_CORS_ALLOW_METHODS` in `navi-core/src/middleware/cors.ts` includes `PUT` (used by prototype PIN management) alongside `GET`, `POST`, `PATCH`, `DELETE` and `OPTIONS`.

## PWA

The frontend is distributed as a Progressive Web App. It can be installed directly from the browser without an App Store or Developer Program. See [`frontend/README.md`](./frontend/README.md#pwa-progressive-web-app) for platform-specific installation instructions.

## Prototypes and authenticated previews

Navi can create multi-file web prototypes in a disposable sandbox and optionally promote them to persistent projects.

- **Storage:** `WORKSPACES_DIR` (default `./data/workspaces`, `/app/workspaces` in Docker) with `protos/` for disposable prototypes and `projects/` for promoted copies.
- **Preview server:** served by `navi-core` on `PREVIEW_PORT=3002` at `/p/<slug>/<token>/`, with HMAC-signed tokens (`PREVIEW_SIGNING_SECRET` or derived from `MASTER_TOKEN`, `PREVIEW_TOKEN_TTL_SECONDS`), a dedicated public URL (`PREVIEW_PUBLIC_URL`) and a controlled hybrid CSP (`PREVIEW_ALLOW_CDNS=true` by default) that allows only specific public CDNs (`https://cdn.jsdelivr.net`, `https://unpkg.com`, and `https://tessdata.projectnaptha.com` in `connect-src`) while keeping LAN/`self` blocked in `connect-src`. Set `PREVIEW_ALLOW_CDNS=false` for the strict fallback with `connect-src 'none'`. Expose it on a separate origin from the main app.
- **Inspect mode:** appending `?inspect=1` injects the safe `/__navi_inspect.js` overlay (same origin, allowed under the CSP) that lets you point at elements and send feedback to Navi without reading secrets; `NAVI_PUBLIC_URL` supplies its public link target.
- **Optional PIN protection:** `PUT/DELETE /api/v1/prototypes/:slug/pin` stores a salted `scrypt` hash (4–32 characters without spaces) in `.prototype.json`. Unlocking issues an `HttpOnly`, `SameSite=Lax` signed cookie (12 h, `Secure` under HTTPS) bound to the slug and auth hash; failed attempts are rate-limited to 10 failures / 15 min per IP+slug.
- **API:** `GET /api/v1/prototypes`, `POST /api/v1/prototypes/:slug/preview-token`, `PUT/DELETE /api/v1/prototypes/:slug/pin`, `GET /api/v1/prototypes/:slug/download` (ZIP), `POST /api/v1/prototypes/:slug/promote`, `DELETE /api/v1/prototypes/:slug`.
- **Agent tools:** `prototype_list`, `prototype_read_file`, `prototype_create`, `prototype_write_files`, `prototype_get_preview_url` and `prototype_set_pin` are auto-approved; `prototype_delete` and `prototype_promote` require HITL approval.
- **UI:** the mobile-friendly `/prototypes` page lists prototypes, downloads them as ZIP, edits them with Navi (`Editar con Navi` opens `/chat?draft=&slug=` to create a new session), manages the optional PIN inline, promotes/deletes them and opens previews in a new tab with `target="_blank"` (with a direct link fallback for iOS Safari/PWA popup blocking).
- **Generated aesthetic:** the system prompt defaults to a precise technical look inspired by Precision CAD / VaultTrack (isoPulse) using the Navi palette (`#fff8f6`, `#ffffff`, `#221a17`, `#55433d`, borders `#dbc1b9`, terracotta accent `#d97757`, slate `#526077`, 2–4 px corners, tabular numerals).

See [`navi-core/README.md`](./navi-core/README.md#prototypes-and-preview) for the full contract and [`frontend/README.md`](./frontend/README.md) for the UI.

## Docker deployment

The project includes multi-stage Dockerfiles (`navi-core/Dockerfile` on `node:24-slim`, `frontend/Dockerfile` on `node:24-alpine`) and a `docker-compose.yml` prepared for Dokploy/Compose.

### Local deployment

```bash
# Build images
docker compose build

# Start services
docker compose up -d
```

### Dokploy deployment

The stack is prepared for Dokploy/Compose deployment.

1. Create/update the Compose stack in Dokploy pointing to this repository and `docker-compose.yml`.
2. Ensure the external network exists on the host: `docker network create dokploy-network` if needed. Compose uses `${DOKPLOY_NETWORK:-dokploy-network}`; the legacy `jellyfin_default` network and `portainer-mcp` service are retired.
3. Define at least the required environment variables in Dokploy's Environment panel:

| Variable              | Required | Example                                                                     |
| --------------------- | -------- | --------------------------------------------------------------------------- |
| `AI_PROVIDER`         | Yes      | `opencode`                                                                  |
| `AI_MODEL`            | Yes      | `deepseek-v4.1-flash`                                                       |
| `AI_PROVIDER_API_KEY` | Yes      | `skey...`                                                                   |
| `MASTER_TOKEN`        | Yes      | `REPLACE_WITH_A_STRONG_RANDOM_TOKEN` (generate with `openssl rand -hex 32`) |
| `CORS_ORIGINS`        | Yes      | `https://navi.example.com`                                                  |
| `ARR_MCP_TOKEN`       | Yes\*    | Bearer token for `arr-mcp`                                                  |
| `RADARR_API_KEY`      | Yes\*    | Radarr API key                                                              |
| `SONARR_API_KEY`      | Yes\*    | Sonarr API key                                                              |

\* Required by `docker-compose.yml` interpolation when using the bundled `arr-mcp` service. Optional variables in `.env.example` cover additional providers/roles (including `VISION_AI_*`), per-session model selection (`SELECTABLE_MODELS`), skills (`SKILLS_DIR`), the public Navi URL (`NAVI_PUBLIC_URL`), streaming (`STREAM_INACTIVITY_MS`, default `0` (disabled), optional range `10000..900000`), speech-to-text (`STT_PROVIDER`, `GROQ_API_KEY`, `STT_API_URL`, `STT_API_KEY`, `STT_MODEL`, `STT_LANGUAGE`, `STT_VOCABULARY`), `ntfy` notifications (`NTFY_URL`, `NTFY_TOPIC`, `NTFY_TOKEN`), isoPulse (`ISOPULSE_MCP_URL`/`ISOPULSE_MCP_TOKEN`, both required; READ token only), workspaces/previews (`WORKSPACES_DIR`, `PREVIEW_PORT=3002`, `PREVIEW_SIGNING_SECRET`, `PREVIEW_PUBLIC_URL`, `PREVIEW_TOKEN_TTL_SECONDS`, `PREVIEW_ALLOW_CDNS=true` for the hybrid CSP or `false` for strict `connect-src 'none'`), and the optional Dokploy MCP wrapper.

4. The optional Dokploy MCP is behind `docker compose --profile dokploy`; set `DOKPLOY_MCP_IMAGE` to your own HTTP wrapper image (there is no confirmed official HTTP image for `@dokploy/mcp`), and it runs without `npx` or `docker.sock`.
5. Deploy from Dokploy and validate the deployment.

### GitHub Actions + GHCR

The `.github/workflows/docker-publish.yml` workflow builds images and pushes them to GitHub Container Registry on push to `main`. To use it:

1. Set `GITHUB_USER` when running docker-compose (defaults to `cuti27`). You can override it: `GITHUB_USER=youruser docker compose up -d`.
2. In Dokploy, define the `GITHUB_USER` environment variable in the stack or switch the images from `build:` to `image:` to pull from GHCR directly.
3. The CI workflow uses `${{ github.repository_owner }}` automatically, so no additional configuration is needed in GitHub Actions.

## Development

1. Copy and configure `navi-core/.env` (see [navi-core/README.md](./navi-core/README.md#environment)).
2. Run `pnpm dev` to start both services.
3. Open the app at `http://localhost:3001`.
4. The Swagger-documented API is available at `http://localhost:3000/api/v1/docs`.
5. Authenticated previews for prototypes are served at `PREVIEW_PUBLIC_URL` (default `http://localhost:3002`).

## Tests

Both packages use **Vitest**:

```bash
pnpm test                      # All tests (942 Vitest tests in 104 files)
pnpm --filter navi-core test   # Backend only (69 files, 618 tests)
pnpm --filter frontend test    # Frontend only (35 files, 324 tests)
```

The frontend also includes E2E tests with Playwright (5 spec files, 30 tests):

```bash
pnpm --filter frontend test:e2e
```

Run the full gate (lint, format, typecheck, knip, jscpd, tests, build and E2E) with `pnpm verify:all`.

## MCP and Human-in-the-Loop (HITL)

`navi-core` ships with MCP servers declared in `navi-core/mcp.config.json`:

- `deepwiki` (HTTP docs) and `exa` (HTTP web search, requires `EXA_API_KEY`).
- `arr` (`mcp-arr-lite` for Radarr/Sonarr; requires `ARR_MCP_TOKEN`, plus `RADARR_URL`/`RADARR_API_KEY` and `SONARR_URL`/`SONARR_API_KEY` in the compose `.env`).
- `isopulse` (isoPulse Second Brain; requires both `ISOPULSE_MCP_URL` and `ISOPULSE_MCP_TOKEN` and uses **READ-only** tools; never use an `ADMIN` token).
- `dokploy` (optional HTTP sidecar wrapper; requires `DOKPLOY_MCP_URL` and `DOKPLOY_MCP_TOKEN`, preset `minimal`).
- `portainer` is **disabled** (retired) and `fetch` remains **disabled** due to the `private-ip` SSRF vulnerability in `mcp-fetch-server`.

Servers with missing `requiredEnv` are skipped at startup, and `allowTools`/`denyTools` constrain which remote tools are exposed to the model (`denyTools` takes precedence). HITL permissions support `Tool` and `Tool(argPattern)` glob rules; `denyTools` always wins. Tools not listed under `autoApproveTools` require HITL approval unless they are read-only memory/prototype/history/skill tools or the explicit `notify_send` `ntfy` tool (which is only used on demand). See [`navi-core/README.md`](./navi-core/README.md#mcp-and-human-in-the-loop-hitl) for details.

## Media (Radarr / Sonarr)

Navi can fetch and download movies and series via the **`arr`** MCP server (`mcp-arr-lite`). The `arr` service is defined in `docker-compose.yml`; it needs `ARR_MCP_TOKEN`, plus `RADARR_URL`/`RADARR_API_KEY` and `SONARR_URL`/`SONARR_API_KEY` in the compose `.env`. See [`navi-core/README.md`](./navi-core/README.md#default-mcp-servers) for details.

### Network and custom domains

`arr-mcp` must be able to reach Radarr and Sonarr. The compose connects `arr-mcp` to **two networks**:

- `default` — the stack's own network, so `navi-core` can reach `arr-mcp` at `http://arr-mcp:3000/mcp`.
- `dokploy_network` — the external `${DOKPLOY_NETWORK:-dokploy-network}` network shared with Dokploy/Traefik and the rest of the stack. The `arr` service joins it so it can reach Radarr/Sonarr when they run behind custom domains or on that network.

The external network must already exist on the Docker host before deploying (`docker network create dokploy-network` if it doesn't; Dokploy normally creates it). It is configurable via `DOKPLOY_NETWORK` (default `dokploy-network`).

**Custom-domain workarounds.** If `RADARR_URL`/`SONARR_URL` point to a public hostname (e.g. `https://sonarr.example.com`) instead of a container name:

- **DNS split-horizon**: ensure the hostname resolves inside Docker. If it points to your public IP, the container may not be able to reach it (hairpin NAT / firewall). A common fix is adding a `hosts` entry mapping the hostname to the container's IP, or using the internal container name (`http://sonarr:8989`) when both are on `dokploy_network`.
- **Reverse proxy path**: if Sonarr/Radarr are behind a reverse proxy that requires a `Host` header, configure the proxy accordingly; `arr-mcp` does not add custom headers per tool.
- **TLS**: the Arr apps and `arr-mcp` use their own API keys; `arr-mcp` does not terminate TLS. Terminate TLS at the reverse proxy and use `http://` between containers when possible.
- **Debugging**: from inside the container, run `docker exec navi_arr-mcp sh -c 'wget -qO- --header="X-Api-Key: $SONARR_API_KEY" "https://sonarr.example.com/api/v3/series/lookup?term=test"'` and check the HTTP code. A `401`/`403` is an API-key/URL issue; a hang or timeout means a connectivity/routing problem (not a code bug in `arr-mcp`).

## Security

- All API routes (`/api/v1/*`) are protected by a **Master Token** (`MASTER_TOKEN`).
- The frontend never stores LLM credentials; these live only in `navi-core` environment variables.
- Prototype previews use HMAC-signed, time-limited URLs on a separate origin and a controlled hybrid CSP (public CDNs allowed; LAN/`self` blocked in `connect-src`; strict `connect-src 'none'` with `PREVIEW_ALLOW_CDNS=false`); optional PINs are stored as salted `scrypt` hashes and unlock via a signed `HttpOnly` cookie with rate limiting (10 failures / 15 min). Keep `:3002` behind Traefik/preview domain and never expose it directly to the Internet.
- Uploaded images are validated by magic bytes (PNG/JPEG/GIF/WebP only) and capped at 10 MB; `ntfy` notifications are LAN-only and sent only on explicit request or with the _Avísame_ toggle.
- The `isopulse` MCP must use a **READ-only** token; the optional `dokploy-mcp` sidecar runs without `docker.sock` and with `no-new-privileges:true`.

## Additional documentation

- [`AGENTS.md`](./AGENTS.md) — Guide for coding agents: architecture, commands, conventions, and gotchas.
- [`INIT.md`](./INIT.md) — Initial project requirements and architecture (English).
- [`INIT.es.md`](./INIT.es.md) — Requisitos y arquitectura iniciales del proyecto (español).
- [`frontend/DESIGN.md`](./frontend/DESIGN.md) — "Analogue Blueprint" design system.
- [`navi-core/README.md`](./navi-core/README.md) — Backend-specific documentation.
- [`frontend/README.md`](./frontend/README.md) — Frontend-specific documentation.

## Conventions

- Commit messages use conventional prefixes in Spanish: `feat:`, `fix:`, etc.
- The API is path-versioned: `/api/v1`.
- Version tags are namespaced, e.g. `navi-core/vX.Y.Z`.

> **Note:** if you modify any project `README.md`, update the affected documentation to keep the root, `frontend/`, and `navi-core/` files consistent with each other and with `AGENTS.md`.
