# AGENTS.md

> 🇪🇸 [Versión en español](./AGENTS.es.md)

Guidance for OpenCode sessions working in this repo. Read this before editing.

## Monorepo layout

pnpm workspace with two packages:

- `navi-core/` — Hono + Node.js backend. ESM (`"type": "module"`), entrypoint `src/index.ts`. Serves `/api/v1/*` on port **3000** (hardcoded) and authenticated prototype previews on `PREVIEW_PORT` (default **3002**).
- `frontend/` — Nuxt 3 + Tailwind v4 + shadcn-nuxt + Pinia, targetable via Tauri v2. Dev server on port **3001**.

Root `package.json` orchestrates both via `concurrently`. Reference docs: `INIT.md` (requirements/architecture) and `frontend/DESIGN.md` (design system "Analogue Blueprint"). Spanish versions: `INIT.es.md`, `frontend/DESIGN.es.md`.

## Commands

```bash
pnpm install                    # shamefully-hoist=true (.npmrc)
pnpm dev                        # core (:3000) + web (:3001) concurrently
pnpm dev:core                   # backend only (tsx watch src/index.ts)
pnpm dev:web                    # frontend only (nuxt dev)
pnpm build                      # pnpm -r build (core: tsc -> dist/; web: nuxt build)
pnpm --filter navi-core start   # run compiled backend (node dist/src/index.js)
pnpm test                       # vitest run for both packages
pnpm test:coverage              # coverage report for both packages
pnpm test:e2e                   # Playwright E2E (frontend, starts dev server automatically)
pnpm --filter navi-core test    # backend vitest (src/**/__tests__/*.test.ts)
pnpm --filter navi-core test:watch
pnpm --filter navi-core test:coverage
pnpm --filter navi-core typecheck            # typecheck backend (tsc --noEmit)
pnpm --filter frontend test     # frontend vitest (nuxt env via @nuxt/test-utils)
pnpm --filter frontend test:watch
pnpm --filter frontend test:coverage
pnpm --filter frontend test:e2e # Playwright (config in playwright.config.ts)
pnpm --filter frontend typecheck  # vue-tsc --noEmit (the only package with a typecheck script)
pnpm --filter frontend generate   # nuxt generate (static site)
pnpm --filter frontend preview    # nuxt preview (preview generated site)
pnpm --filter navi-core exec drizzle-kit generate   # create a new SQLite migration
pnpm lint                       # oxlint --type-aware
pnpm lint:fix                   # oxlint --type-aware --fix
pnpm format                     # oxfmt --write .
pnpm format:check               # oxfmt --check .
pnpm check:all                  # typecheck + lint + format:check
pnpm knip                       # unused files/exports/dependencies
pnpm jscpd                      # duplication check (threshold 3%)
pnpm test:all                   # test + build + test:e2e
pnpm verify:all                 # check:all + knip + jscpd + test:all
docker compose build            # build both Docker images
docker compose up -d            # start services in background
docker compose down             # stop services
```

### Verification gotchas

- **Only `navi-core` and `frontend` have `typecheck` scripts.** `pnpm typecheck` at root works for both packages (`pnpm -r typecheck`). To typecheck a single package: `pnpm --filter navi-core typecheck` or `pnpm --filter frontend typecheck`.
- **Both packages have vitest with actual tests.** Test pattern: co-located `__tests__/*.test.ts` or `__tests__/*.spec.ts`. Current suite: **navi-core 69 files / 618 tests** and **frontend 35 files / 324 tests**, plus **5 Playwright specs / 30 tests**.
- **Vitest `globals: false`** in both configs — import `describe`/`it`/`expect` explicitly from `vitest`.
- **Quality gate:** `pnpm verify:all` requires `check:all` (typecheck + lint + format:check), `knip`, `jscpd` and `test:all` (test + build + test:e2e). Configs: `.oxlintrc.json`, `.oxfmtrc.json`, `knip.json`, `.jscpd.json`.
- **CI pipeline** — `.github/workflows/docker-publish.yml` builds and pushes Docker images to GHCR on push to `main`.
- **Dockerfiles** — `navi-core/Dockerfile` (multi-stage, **`node:24-slim`**, not Alpine, non-root `navi` UID/GID 1001) and `frontend/Dockerfile` (multi-stage, **`node:24-alpine`**). `docker-compose.yml` at repo root is prepared for Dokploy/Compose.
- **Docker networks** — `docker-compose.yml` defines a `default` stack network and an external network named `${DOKPLOY_NETWORK:-dokploy-network}` joined by `navi-core`, `frontend`, `arr-mcp`, and the optional `dokploy-mcp` sidecar. The external network must already exist on the host (`docker network create dokploy-network` if missing; Dokploy creates it normally). The legacy `jellyfin_default` network and `portainer-mcp` service are retired.
- **Optional Dokploy MCP** — behind `docker compose --profile dokploy`, requires `DOKPLOY_MCP_IMAGE` (own HTTP wrapper; no confirmed official `@dokploy/mcp` HTTP image), runs without `npx` or `docker.sock`, with `no-new-privileges:true`, `pids_limit: 64`, `DOKPLOY_TOOL_PRESET=minimal`.
- `pnpm-workspace.yaml` `onlyBuiltDependencies` allows `better-sqlite3`, `esbuild`, `@parcel/watcher`, `onnxruntime-node`, `vue-demi`. `allowBuilds` also enables `msw`, `protobufjs`, `sharp` (and the five above).

## navi-core specifics

### ESM import paths (high-signal)

`tsconfig.json` sets `"verbatimModuleSyntax": true` + `"module": "NodeNext"`. **Relative imports must use `.js` extensions** (e.g. `./providers/factory-provider.js`), even though sources are `.ts`. `tsx` (dev) and `tsc` both expect this. New files must follow the same convention.

### Environment

Copy `navi-core/.env.example` to `navi-core/.env`. `src/index.ts` loads `dotenv/config` at startup. Required/important vars (see the `.env.example` files for the full list):

- `AI_PROVIDER` — required: `openai` (OpenAI-compatible chat completions, optional `baseURL` via `AI_PROVIDER_API_URL`), `anthropic`, `opencode`, or `google`.
- `AI_MODEL` — **required**, throws on startup if missing. `.env.example` and `docker-compose.yml` default to `deepseek-v4.1-flash`.
- `AI_PROVIDER_API_KEY` — **required** (for `google`, `GOOGLE_GENERATIVE_AI_API_KEY` is accepted as an alternative).
- `MASTER_TOKEN` — protects all `/api/v1/*` routes via `Bearer` auth. No default; unset means every request 401s.
- `CORS_ORIGINS` — **required**, comma-separated origins; throws on startup if missing.
- **Roles and fallback:** optional `CODER_AI_PROVIDER`/`CODER_AI_MODEL`/`CODER_AI_PROVIDER_API_URL`/`CODER_AI_PROVIDER_API_KEY` (coder inherits assistant when omitted; same provider reuses key/base URL); optional `VISION_AI_PROVIDER`/`VISION_AI_MODEL`/`VISION_AI_PROVIDER_API_URL`/`VISION_AI_PROVIDER_API_KEY` for image turns (vision inherits assistant when both provider and model are omitted; for `google`, `GOOGLE_GENERATIVE_AI_API_KEY` is an accepted fallback key); optional `FALLBACK_AI_PROVIDER`/`FALLBACK_AI_MODEL`/`FALLBACK_AI_PROVIDER_API_URL`/`FALLBACK_AI_PROVIDER_API_KEY`. `GET /api/v1/providers/status` returns role metadata (including `vision`, `stt`, `ntfy`) without secrets.
- With `AI_PROVIDER=opencode`, requests identify the client via `OPENCODE_USER_AGENT` (default `navi-core/0.1.0`), `OPENCODE_CLIENT` (default `navi-core`, sent as `x-opencode-client`) and a stable `OPENCODE_SESSION_ID` (`x-opencode-session`, fallback). `AIProvider.getConversationHeaders(sessionId)` overrides `x-opencode-session`/`x-opencode-session-id` per conversation; `chat-service`, `title-generator` and `compaction-service` pass it to `streamText`/`generateText` via `headers`. OpenCode Go requires the non-generic `User-Agent` and the session header.
- Defaults: `DATABASE_URL`=`./data/navi.db`, `MEMORY_DIR`=`./data/memory`, `FILES_DIR`=`./data/files`, `SKILLS_DIR`=`./data/skills` (`/app/data/skills` in Docker), `COMPACTION_THRESHOLD`=`30`, `MAX_TOOL_STEPS`=`12`, `STREAM_INACTIVITY_MS`=`0` (disabled; optional range `10000..900000`; invalid/out-of-range falls back to `0`), `AI_SYSTEM_PROMPT`=``, `LOG_LEVEL`=`info`, `MAX_BODY_SIZE`=10 MB, rate limits (`RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW_MS`).
- `TITLE_MODEL`, `TITLE_MAX_WORDS` — optional: model for auto-generated session titles (falls back to `AI_MODEL`) and max words (default `6`).
- Model selection/previews: `SELECTABLE_MODELS` (comma-separated models allowed for per-session `modelOverride`, optional `provider:model` prefixes) and `NAVI_PUBLIC_URL` (public Navi URL for preview Inspect links, e.g. `https://navi.example.com`).
- Voice/STT: `STT_PROVIDER` (`auto` | `groq` | `openai-compatible` | `local` | `disabled`, default `auto`), `GROQ_API_KEY` (setting only this key enables free Groq `whisper-large-v3-turbo` with raw audio from iOS/mobile), `STT_API_URL`/`STT_API_KEY`, `STT_MODEL` (per-provider default: `whisper-large-v3-turbo` for Groq, `whisper-1` for OpenAI-compatible, `Xenova/whisper-base` for local), `STT_LANGUAGE` (`es`), `STT_CACHE_DIR` (`./data/transformers`), `MAX_AUDIO_SECONDS` (`120`, local only), `STT_VOCABULARY` (comma-separated hints for OpenAI-compatible/Groq, max 100 terms / 800 chars). Local Whisper uses `@huggingface/transformers` on `onnxruntime-node`.
- Notifications: `NTFY_URL` (e.g. `https://ntfy.example.com`, LAN only when self-hosted), `NTFY_TOPIC`, optional `NTFY_TOKEN`. Enables auto-approved `notify_send`, which the prompt restricts to explicit user requests, and the per-run _Avísame_ toggle (`POST /api/v1/chat/:sessionId/notify-on-finish`).
- MCP: `EXA_API_KEY` enables `exa`; `ISOPULSE_MCP_URL` and `ISOPULSE_MCP_TOKEN` (both required; READ-only token, never ADMIN) enable `isopulse`; `DOKPLOY_MCP_URL`/`DOKPLOY_MCP_TOKEN` enable `dokploy`; `ARR_MCP_URL`/`ARR_MCP_TOKEN` enable `arr`; Compose-only `RADARR_URL`/`RADARR_API_KEY`, `SONARR_URL`/`SONARR_API_KEY`, `DOKPLOY_MCP_IMAGE`, `DOKPLOY_URL`, `DOKPLOY_API_KEY`, `DOKPLOY_TOOL_PRESET`.
- Prototypes/previews: `WORKSPACES_DIR` (`./data/workspaces`), `PREVIEW_ENABLED` (`true`), `PREVIEW_PORT` (`3002`), `PREVIEW_PUBLIC_URL`, `PREVIEW_SIGNING_SECRET` (or derived from `MASTER_TOKEN`), `PREVIEW_TOKEN_TTL_SECONDS` (`86400`), `PREVIEW_ALLOW_CDNS` (`true`). The default hybrid CSP allows only specific public CDNs (`https://cdn.jsdelivr.net`, `https://unpkg.com`, and `https://tessdata.projectnaptha.com` in `connect-src`) plus workers/WASM while LAN/`self` stay blocked in `connect-src`; `PREVIEW_ALLOW_CDNS=false` (or `0`) restores the strict `connect-src 'none'` policy. Optional prototype PINs use salted `scrypt` hashes (4–32 non-whitespace chars), signed `HttpOnly` cookies (12 h) and rate limiting (10 failures / 15 min per IP+slug).
- `DATABASE_URL` is NOT in `.env.example` but used by `drizzle.config.ts` and `src/index.ts`.
- Docker/Compose reference: `DOKPLOY_NETWORK` (`dokploy-network`), `NAVI_NETWORK` (`navi_default`), `GITHUB_USER` (`cuti27`), `NUXT_PUBLIC_API_BASE`.

### Testing

Core coverage target: **≥ 70 %** lines in `src/` (excl. `index.ts`, pure types). Frontend target: **≥ 60 %** lines in `composables/`, `stores/`, `lib/`.

#### navi-core (backend)

**Stack**: Vitest (node), v8 coverage, SQLite temp DB via `mkdtempSync` + `drizzle migrate()`.

**Infra**: `src/test/setup.ts` exports `createTestDb()` → returns `{ db, destroy }`. Factories in `test/factories.ts`. Mocks in `test/mocks/` (provider, MCP service, memory store). `.env.test` provides safe values (`AI_MODEL=test-model`, `MASTER_TOKEN=test-token`, `AI_PROVIDER=openai`, `LOG_LEVEL=silent`). `vitest.config.ts` with `globals: false`.

**What's tested (69 files, 618 tests)**:

| Layer             | Files                                                         | Approach                                                                                                                            |
| ----------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| DB schema         | `db/__tests__/schema.test.ts`                                 | Column/type/enum assertions                                                                                                         |
| Repositories      | `db/repositories/__tests__/*.test.ts`                         | Real SQLite per test, CRUD + edge cases                                                                                             |
| Chat/services     | `chat/__tests__/*.test.ts`                                    | Compaction/checkpoints, titles, stream/files, history, tool steps, runs/cancel, queue/redirect, rewind, user questions, images, STT |
| Files             | `files/__tests__/file-store.test.ts`                          | File storage/traversal edge cases (plus `routes/v1/file.route.test.ts` magic bytes/uploads)                                         |
| Notifications     | `notifications/__tests__/ntfy-service.test.ts`                | ntfy request/error handling, sanitization, status (plus route/tool coverage)                                                        |
| Prompts           | `prompts/__tests__/dynamic-system-prompt.test.ts`             | Pure unit, mock `node:os`, Precision CAD/VaultTrack directive and PIN guidance                                                      |
| Memory            | `memory/__tests__/*.test.ts`                                  | Real store (temp dir) + real DB + FTS5 search                                                                                       |
| MCP               | `mcp/__tests__/*.test.ts`                                     | Mock `@ai-sdk/mcp` and `@ai-sdk/mcp/mcp-stdio`, real config, HITL glob permissions, fake executor                                   |
| Middleware        | `middleware/__tests__/*.test.ts`                              | Hono app with mocked env (including CORS `PUT`)                                                                                     |
| Providers/router  | `providers/__tests__/*.test.ts`                               | Provider factory/implementations, ModelRouter (including `vision`/`SELECTABLE_MODELS`), status; OpenCode integration                |
| Preview           | `preview/__tests__/*.test.ts`                                 | HMAC tokens and preview server/CSP/path traversal/PIN cookie/rate limit/Inspect script                                              |
| Prototypes        | `prototypes/__tests__/*.test.ts`                              | Multi-file manager, limits, promotion, PIN, ZIP, agent tools                                                                        |
| Schedules/skills  | `schedules/__tests__/*.test.ts`, `skills/__tests__/*.test.ts` | Cadence calculator (IANA/DST), SchedulerService, schedule/skill tools and stores                                                    |
| Routes            | `routes/v1/__tests__/*.test.ts`                               | Hono `app.request()` with mocked deps (incl. providers/session/prototypes/for-you/search/rewind/skills/schedules/artifacts)         |
| E2E orchestration | `chat/__tests__/e2e-orchestration.test.ts`                    | `createV1Routes` with real `ChatService` + mocked `streamText`                                                                      |

**Key patterns**:

- `vi.mock("ai")` for `streamText`/`generateText` (used by `chat-service.ts` and `compaction-service.ts`)
- `createTestDb()` + `testDb.destroy()` in `beforeEach`/`afterEach` for DB isolation
- Hono test client: `app.request('/path', { method, headers, body })` — no server needed
- `TestDb` interface returns `{ db, destroy }` — no more module-level state race conditions

#### frontend (Nuxt)

**Stack**: Vitest (`environment: 'nuxt'` via `@nuxt/test-utils`), `@vue/test-utils` (`mountSuspended`), `msw/node` for HTTP mocking, Playwright for E2E.

**Infra**: `test/setup.ts` loads MSW server. `test/mock-server/handlers.ts` has reusable MSW handlers. `test/factories.ts` has factories + `createSseResponse()` helper. `vitest.config.ts` with `environment: 'nuxt'`.

**What's tested (35 files, 324 vitest + 5 Playwright specs / 30 tests)**:

| Layer            | Files                                                                                                                     | Approach                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Stores           | `stores/__tests__/auth.test.ts`, `agent.test.ts`                                                                          | Pinia via `setActivePinia`, no mounting needed                               |
| Composables      | `composables/__tests__/*.test.ts` (`useNaviApi`, `useSseChat`, `useVoiceInput`, `useMouseTracking`, `useRandomAnimation`) | Mock `$fetch`, native `fetch`, SSE streams, reattach, queue, timers          |
| Components       | `components/__tests__/PwaInstallPrompt.test.ts`, `components/{chat,search,session,navi}/__tests__/*.test.ts`              | `mountSuspended` from `@nuxt/test-utils/runtime`                             |
| Pages            | `pages/__tests__/{index,login,chat,chat-index,for-you,schedules,prototypes,status}.test.ts`                               | Mount/smoke tests, live badges, inbox/schedules/chat/prototypes/status flows |
| Lib              | `lib/__tests__/{audio,image,idbStorage,secureStorage,utils}.test.ts`                                                      | Pure/unit tests for audio, image compression, storage, `cn()`                |
| E2E (Playwright) | `test/e2e/*.spec.ts` (`login`, `chat`, `playground`, `prototypes` and inbox/schedules/search flows)                       | `page.route()` API mocks, desktop + mobile viewports                         |

**Key patterns**:

- Components using Nuxt auto-imports → use `mountSuspended` instead of `mount`
- Stores → use `setActivePinia(createPinia())` in `beforeEach`
- `$fetch` mocking → `vi.stubGlobal('$fetch', mockFn)` for useNaviApi
- raw `fetch` mocking → `vi.stubGlobal('fetch', mockFn)` for useSseChat SSE streams
- `test/e2e/` is excluded from vitest config (`exclude: ['test/e2e/**']`) — they use Playwright runner
- Login E2E `page.route` + cookie pre-auth for chat/playground tests
- Some lifecycle-dependent composables (`useMouseTracking`/`useRandomAnimation`) are tested outside mount context; timer tests require `vi.useFakeTimers` + component mount

### Drizzle / SQLite

- Schema: `src/db/schema.ts`. DB is `better-sqlite3` with WAL (`src/db/client.ts`).
- **Migrations run automatically on startup** (`migrate(db, { migrationsFolder: "./drizzle" })` in `index.ts`). Generated migration files in `navi-core/drizzle/`.
- Generate a new migration: `pnpm --filter navi-core exec drizzle-kit generate`. Config in `drizzle.config.ts`.
- `./data/` (DB + memory) and `WORKSPACES_DIR` are created at runtime (`mkdirSync`).

### MCP + HITL

- MCP servers declared in `navi-core/mcp.config.json`; `mcp-config.ts` → `mcp-tool-service.ts`. Supports **HTTP**, **SSE**, and **stdio** transports. Config values can include `${VAR}` and `${VAR:-default}` syntax.
- Config fields: `requiredEnv` (missing vars disable the server at startup and log the missing names), `allowTools` (allowlist), `denyTools` (denylist, always takes precedence and blocks read-only auto-approval), `autoApproveTools`, plus transport/env/headers. HITL rules support glob patterns `Tool` / `Tool(argPattern)` (`*` and `?`).
- Default servers: `deepwiki` (HTTP docs), `exa` (HTTP web search, requires `EXA_API_KEY`), `arr` (HTTP, `mcp-arr-lite` for Radarr/Sonarr — requires `ARR_MCP_TOKEN`, plus `RADARR_URL`/`RADARR_API_KEY` and `SONARR_URL`/`SONARR_API_KEY`), `isopulse` (HTTP, READ-only tools only, requires `ISOPULSE_MCP_TOKEN`; `allowTools`/`autoApproveTools` list only read tools such as `kb_index`, `kb_search`, `kb_get_page`, `kb_context_pack`, `kb_graph`, `get_topology`, `get_live_metrics`, `list_sources`, `search_docs`), and `dokploy` (HTTP optional sidecar; requires `DOKPLOY_MCP_URL` and `DOKPLOY_MCP_TOKEN`; preset `minimal`, no `npx`, no `docker.sock`). `portainer` is disabled (Portainer retired; no `PORTAINER_*` vars) and `fetch` stdio remains disabled due to the `private-ip` SSRF vulnerability in `mcp-fetch-server`.
- Tools listed under `autoApproveTools` (or marked read-only by the server) run without confirmation; **all other tools require Human-in-the-Loop approval** (approval flow in `routes/v1/approval.route.ts`, repos in `src/db/repositories/`). For `arr`, lookups and `list_indexers` are auto-approved; add/search/grab require approval. For `isopulse`, only the allowlisted read tools are exposed and auto-approved. For `dokploy`, `project-all`, `project-one`, `application-one`, `server-all`, `server-one` are auto-approved.
- `src/memory/` implements in-repo memory (store + repository + tools + context builder) and is reindexed on boot (`memoryRepository.reindexAll()`). Read-only memory tool names are exempted from HITL.
- Prototype sandbox tools `prototype_list`, `prototype_read_file`, `prototype_create`, `prototype_write_files`, `prototype_get_preview_url`, `prototype_set_pin` are auto-approved; `prototype_delete` and `prototype_promote` require HITL.
- `src/notifications/` implements `NtfyService` + `notify_send` (auto-approved but prompt-restricted to explicit requests); notifications only fire on explicit request or when the run has _Avísame_ enabled.
- Images: `POST /api/v1/files` validates magic bytes (PNG/JPEG/GIF/WebP), max 10 MB, stores under `FILES_DIR`; chat turns reference `attachmentIds` (max 5) and switch to the `vision` role when present. Frontend compresses to max 1600 px in `lib/image.ts`.
- Background runs: `src/chat/session-run-manager.ts` keeps runs alive across SSE disconnects; snapshots replay tool results, files, approvals, queued messages and text on `GET /api/v1/sessions/:id/stream`. Global `GET /api/v1/sessions/events` streams `snapshot` + `session-status` (snapshot derives `awaiting-approval` only from pending approvals, not open questions); explicit cancel via `POST /api/v1/chat/:sessionId/cancel`; `POST /api/v1/chat/:sessionId/notify-on-finish` toggles _Avísame_; FIFO mid-run queue (`/chat/:sessionId/queue`) and priority redirect (`/chat/:sessionId/redirect`).
- Newer capabilities: `/for-you` inbox + structured `ask_user` (`requiresTap`, `allowFreeText`), per-session `modelOverride`/`SELECTABLE_MODELS`, token metrics (`totalInputTokens`/`totalOutputTokens`, SSE `usage`), compaction (`pruneToolOutput` head+tail, `compaction_checkpoint`, `history_search`), accent-insensitive FTS5 search (`GET /search`), rewind (`POST /sessions/:id/rewind`), dynamic skills (`SKILL.md` in `SKILLS_DIR`, `load_skill`, `/skills`, `/skills/reload`), SQLite schedules (`/schedules`, `once`/`daily`/`weekdays`/`weekly`/`monthly`, IANA/DST, `SchedulerService`; no webhooks or incoming event hooks), per-session artifacts (`GET /sessions/:id/artifacts`) and `mark-read`.
- CORS: `API_CORS_ALLOW_METHODS` in `src/middleware/cors.ts` includes `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`.

### Routing

- All `/api/v1/*` routes have `cors` (including `PUT`) + security headers + rate limit + body limit + `requestLogger` + `masterAuth` middleware applied in `index.ts`; `GET /health` on port 3000 is unauthenticated.
- Routes built with `@hono/zod-openapi` (OpenAPI), swagger UI at `/api/v1/docs` (non-production). Route modules in `src/routes/v1/`: `chat` (+ `transcribe`, `cancel`, `notify-on-finish`, `queue`, `redirect`), `session` (+ `events`, `:id/stream`, `:id/rewind`, `:id/artifacts`), `approval`, `for-you` (+ questions, answer/dismiss, `mark-read`), `search`, `skill`, `schedule`, `mcp`, `memory`, `file`, `provider`, `prototype` (registered via `routes/v1/index.ts`).
- `GET /api/v1/providers/status` exposes sanitized `assistant`/`coder`/`vision`/`fallback` metadata, `supportedProviders`, STT and `ntfy` status (never API keys or tokens).
- Prototype routes: `GET /api/v1/prototypes`, `POST /api/v1/prototypes/:slug/preview-token`, `PUT/DELETE /api/v1/prototypes/:slug/pin`, `GET /api/v1/prototypes/:slug/download` (ZIP), `POST /api/v1/prototypes/:slug/promote`, `DELETE /api/v1/prototypes/:slug`. Preview server runs on `PREVIEW_PORT=3002` (unless disabled) at `/p/<slug>/<token>/` with HMAC tokens, optional PIN (`scrypt` + signed `HttpOnly` cookie, 10 failures / 15 min rate limit), safe Inspect mode (`?inspect=1` + `/__navi_inspect.js` under CSP, links use `NAVI_PUBLIC_URL`) and a controlled hybrid CSP by default (public CDNs allowed; LAN/`self` blocked in `connect-src`; strict `connect-src 'none'` when `PREVIEW_ALLOW_CDNS=false`). Frontend `/chat?draft=&slug=` is the prototype-edit landing.
- Frontend API base: `NUXT_PUBLIC_API_BASE` env (defaults `http://localhost:3000/api/v1`).

### Prototypes and previews

- Prototypes live under `WORKSPACES_DIR/protos/<slug>/` (disposable, `.prototype.json`) and promote to `WORKSPACES_DIR/projects/<slug>/`. Limits: 512 KiB/file, 5 MiB/prototype, 50 files, 50 prototypes; slugs `^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$`.
- Optional PINs (4–32 non-whitespace chars) are stored as salted `scrypt` hashes in `.prototype.json`; unlocking creates a signed `HttpOnly`/`SameSite=Lax` cookie (`navi_pauth_<slug>`, 12 h, `Secure` under HTTPS) with a 10 failures / 15 min per IP+slug rate limit. `GET /api/v1/prototypes/:slug/download` streams a ZIP archive.
- Preview server uses `PREVIEW_SIGNING_SECRET` (or a key derived from `MASTER_TOKEN`), `PREVIEW_TOKEN_TTL_SECONDS`, `PREVIEW_PUBLIC_URL` on a separate origin; headers include the hybrid/controlled CSP (`PREVIEW_ALLOW_CDNS=true`, or strict `connect-src 'none'` with `PREVIEW_ALLOW_CDNS=false`), `X-Frame-Options: DENY`, `no-store`.
- System prompt defaults generated prototypes to the Precision CAD / VaultTrack (isoPulse) aesthetic with the Navi palette (`#fff8f6`, `#ffffff`, `#221a17`, `#55433d`, `#dbc1b9`, `#d97757`, `#526077`, 2–4 px corners, tabular numerals).

## frontend specifics

- **Auth flow**: Global middleware (`middleware/auth.global.ts`) redirects unauthenticated users to `/login`. Auth store (`stores/auth.ts`) persists token via `secureStorage` (Tauri-aware wrapper in `lib/secureStorage.ts`). Login page at `pages/login.vue`.
- **Tailwind v4** via `@tailwindcss/vite` plugin (no PostCSS config). `tailwind.config.ts` is a minimal stub for shadcn CLI; actual config is in `assets/css/tailwind.css` using `@theme` directives.
- **shadcn-nuxt**, style `new-york`, baseColor `stone`, `cssVariables: true` (`components.json`). UI components live in `components/ui/`; aliases `@/components`, `@/lib/utils`, etc.
- **Pages**: `pages/index.vue` (session list + live `TRABAJANDO`/`APROBACIÓN`/`ERROR` badges via `/sessions/events` + NaviFaceV3 + Para ti/Prototipos/Tareas/Estado links), `pages/for-you.vue` (inbox: approvals, questions, unread), `pages/schedules.vue` (scheduled tasks), `pages/login.vue`, `pages/playground.vue`, `pages/chat/index.vue` (`/chat?draft=&slug=` session creation landing), `pages/chat/[id].vue` (chat view with reattach, Stop, queue/redirect, model selector, token metrics, artifacts drawer, global search/rewind, skills autocomplete, images, voice and _Avísame_ toggle), `pages/prototypes.vue` (mobile-friendly prototypes list/actions/PIN/ZIP/Inspect/Editar con Navi/preview links), `pages/status.vue` (providers, STT, ntfy, skills, MCP servers and tool toggles).
- **Prototypes UI**: `/prototypes` calls `/api/v1/prototypes*` via `useNaviApi`, opens previews in a new tab with `window.open(..., '_blank')` and sets `opener = null`, provides a fallback direct link with `target="_blank"` (iOS Safari/PWA popup blocking), downloads ZIPs, opens `Editar con Navi` with `?draft=`, manages PINs inline (4–32 chars, no spaces) and guards promote/delete with confirm dialogs.
- **Layouts**: `layouts/default.vue`, `layouts/auth.vue`.
- **Stores**: `stores/auth.ts`, `stores/agent.ts`.
- **Composables**: `useNaviApi`, `useSseChat` (background runs, reattach, Stop, notify toggle, queue/redirect, usage events), `useVoiceInput` (raw audio when STT supports it, otherwise WAV), `usePwaFeedback`, `useMouseTracking`, `useRandomAnimation`.
- **Lib**: `lib/image.ts` client-side image compression (max 1600 px JPEG, preserving GIFs), `lib/audio.ts` WAV 16 kHz conversion, storage and type helpers.
- **Fonts**: Inter (sans) + JetBrains Mono (monospace) via `@nuxtjs/google-fonts`.
- `tsconfig.json` just extends `.nuxt/tsconfig.json` — do not hand-edit; rely on `nuxt prepare` (runs on `postinstall`).
- Playwright E2E tests in `test/e2e/*.spec.ts` (`login`, `chat`, `playground`, `prototypes` and inbox/schedules/search flows). Config starts a dev server automatically (`playwright.config.ts`).

## Conventions

- Commits use Spanish conventional-commit prefixes (`feat:`, `fix:`, `docs:`).
- API is versioned in path (`/api/v1`). SemVer tags namespaced (e.g. `navi-core/v0.1.0`).
- Frontend never stores LLM credentials — all secrets stay in backend env.
- Documentation-only tasks should only modify Markdown files; don't modify source/config unless the task allows it.

## Documentation (READMEs)

The repository has README files at three levels, each with an English default and a Spanish translation:

- `README.md` (root) — high-level project overview, quick start, and cross-package commands.
- `README.es.md` (root) — versión en español.
- `frontend/README.md` — frontend-specific setup, stack, scripts, and structure.
- `frontend/README.es.md` — versión en español.
- `navi-core/README.md` — backend-specific setup, environment, architecture, and API details.
- `navi-core/README.es.md` — versión en español.

Additional reference docs:

- `INIT.md` — initial project requirements and architecture (English).
- `INIT.es.md` — requisitos y arquitectura iniciales (español).
- `frontend/DESIGN.md` — "Analogue Blueprint" design system (English).
- `frontend/DESIGN.es.md` — sistema de diseño "Analogue Blueprint" (español).

**Keep READMEs in sync:** if a change affects functionality, commands, environment variables, architecture, or conventions that are documented in any README, update the relevant README file(s) before finishing the task. When a change spans multiple packages, ensure the root, `frontend/`, and `navi-core/` READMEs remain consistent with each other and with `AGENTS.md`.
