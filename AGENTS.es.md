# AGENTS.es.md

> Esta es la versión en español. La documentación principal está en inglés en [`AGENTS.md`](./AGENTS.md).

Guía para sesiones de OpenCode que trabajan en este repositorio. Léelo antes de editar.

## Layout del monorepo

Workspace de pnpm con dos paquetes:

- `navi-core/` — Backend con Hono + Node.js. ESM (`"type": "module"`), punto de entrada `src/index.ts`. Sirve `/api/v1/*` en el puerto **3000** (hardcoded) y previews autenticadas de prototipos en `PREVIEW_PORT` (por defecto **3002**).
- `frontend/` — Nuxt 3 + Tailwind v4 + shadcn-nuxt + Pinia, orientado a Tauri v2. Servidor de desarrollo en el puerto **3001**.

El `package.json` raíz orquesta ambos mediante `concurrently`. Documentos de referencia: `INIT.md` (requisitos/arquitectura en inglés), `INIT.es.md` (requisitos/arquitectura en español), `frontend/DESIGN.md` (sistema de diseño "Analogue Blueprint" en inglés) y `frontend/DESIGN.es.md` (español).

## Comandos

```bash
pnpm install                    # shamefully-hoist=true (.npmrc)
pnpm dev                        # core (:3000) + web (:3001) concurrentemente
pnpm dev:core                   # solo backend (tsx watch src/index.ts)
pnpm dev:web                    # solo frontend (nuxt dev)
pnpm build                      # pnpm -r build (core: tsc -> dist/; web: nuxt build)
pnpm --filter navi-core start   # ejecutar backend compilado (node dist/src/index.js)
pnpm test                       # vitest run para ambos paquetes
pnpm test:coverage              # reporte de cobertura para ambos paquetes
pnpm test:e2e                   # Playwright E2E (frontend, levanta dev server automáticamente)
pnpm --filter navi-core test    # backend vitest (src/**/__tests__/*.test.ts)
pnpm --filter navi-core test:watch
pnpm --filter navi-core test:coverage
pnpm --filter navi-core typecheck            # typecheck backend (tsc --noEmit)
pnpm --filter frontend test     # frontend vitest (nuxt env vía @nuxt/test-utils)
pnpm --filter frontend test:watch
pnpm --filter frontend test:coverage
pnpm --filter frontend test:e2e # Playwright (config en playwright.config.ts)
pnpm --filter frontend typecheck  # vue-tsc --noEmit (el único paquete con script typecheck)
pnpm --filter frontend generate   # nuxt generate (sitio estático)
pnpm --filter frontend preview    # nuxt preview (previsualizar sitio generado)
pnpm --filter navi-core exec drizzle-kit generate   # crear una nueva migración SQLite
pnpm lint                       # oxlint --type-aware
pnpm lint:fix                   # oxlint --type-aware --fix
pnpm format                     # oxfmt --write .
pnpm format:check               # oxfmt --check .
pnpm check:all                  # typecheck + lint + format:check
pnpm knip                       # archivos/exports/dependencias sin usar
pnpm jscpd                      # comprobación de duplicación (umbral 3%)
pnpm test:all                   # test + build + test:e2e
pnpm verify:all                 # check:all + knip + jscpd + test:all
docker compose build            # construir ambas imágenes Docker
docker compose up -d            # levantar servicios en segundo plano
docker compose down             # detener servicios
```

### Gotchas de verificación

- **Tanto `navi-core` como `frontend` tienen script `typecheck`.** `pnpm typecheck` en raíz funciona para ambos paquetes (`pnpm -r typecheck`). Para hacer typecheck de un solo paquete: `pnpm --filter navi-core typecheck` o `pnpm --filter frontend typecheck`.
- **Ambos paquetes tienen vitest con tests reales.** Patrón de tests: `__tests__/*.test.ts` o `__tests__/*.spec.ts` co-ubicados. Suite actual: **navi-core 69 archivos / 618 tests** y **frontend 35 archivos / 324 tests**, más **5 specs Playwright / 30 tests**.
- **Vitest `globals: false`** en ambas configs — importa `describe`/`it`/`expect` explícitamente de `vitest`.
- **Gate de calidad:** `pnpm verify:all` encadena `check:all` (typecheck + lint + format:check), `knip`, `jscpd` y `test:all` (test + build + test:e2e). Configs: `.oxlintrc.json`, `.oxfmtrc.json`, `knip.json`, `.jscpd.json`.
- **Pipeline CI** — `.github/workflows/docker-publish.yml` construye y publica imágenes Docker en GHCR al hacer push a `main`.
- **Dockerfiles** — `navi-core/Dockerfile` (multi-stage, **`node:24-slim`**, no Alpine, usuario no root `navi` UID/GID 1001) y `frontend/Dockerfile` (multi-stage, **`node:24-alpine`**). `docker-compose.yml` en raíz está preparado para Dokploy/Compose.
- **Redes Docker** — `docker-compose.yml` define una red `default` del stack y una red externa `${DOKPLOY_NETWORK:-dokploy-network}` a la que se unen `navi-core`, `frontend`, `arr-mcp` y el sidecar opcional `dokploy-mcp`. La red externa debe existir ya en el host (`docker network create dokploy-network` si falta; Dokploy la crea normalmente). La antigua red `jellyfin_default` y el servicio `portainer-mcp` están retirados.
- **MCP opcional de Dokploy** — tras `docker compose --profile dokploy`, requiere `DOKPLOY_MCP_IMAGE` (wrapper HTTP propio; no hay imagen HTTP oficial confirmada de `@dokploy/mcp`), corre sin `npx` ni `docker.sock`, con `no-new-privileges:true`, `pids_limit: 64` y `DOKPLOY_TOOL_PRESET=minimal`.
- `pnpm-workspace.yaml` `onlyBuiltDependencies` permite `better-sqlite3`, `esbuild`, `@parcel/watcher`, `onnxruntime-node`, `vue-demi`. `allowBuilds` habilita además `msw`, `protobufjs`, `sharp` (y los cinco anteriores).

## Especificidades de navi-core

### Rutas de import ESM (alta señal)

`tsconfig.json` establece `"verbatimModuleSyntax": true` + `"module": "NodeNext"`. **Los imports relativos deben usar extensión `.js`** (p. ej. `./providers/factory-provider.js`), aunque los fuentes sean `.ts`. Tanto `tsx` (dev) como `tsc` lo esperan. Los nuevos archivos deben seguir la misma convención.

### Entorno

Copia `navi-core/.env.example` a `navi-core/.env`. `src/index.ts` carga `dotenv/config` al arrancar. Variables requeridas/importantes (consulta los `.env.example` para la lista completa):

- `AI_PROVIDER` — requerido: `openai` (chat completions compatible OpenAI, `baseURL` opcional vía `AI_PROVIDER_API_URL`), `anthropic`, `opencode` o `google`.
- `AI_MODEL` — **requerido**, lanza error al arrancar si falta. `.env.example` y `docker-compose.yml` usan `deepseek-v4.1-flash` por defecto.
- `AI_PROVIDER_API_KEY` — **requerida** (para `google` se acepta `GOOGLE_GENERATIVE_AI_API_KEY` como alternativa).
- `MASTER_TOKEN` — protege todas las rutas `/api/v1/*` vía auth `Bearer`. Sin valor por defecto; si no está configurado, todas las peticiones devuelven 401.
- `CORS_ORIGINS` — **requerido**, orígenes separados por comas; lanza error al arrancar si falta.
- **Roles y fallback:** `CODER_AI_PROVIDER`/`CODER_AI_MODEL`/`CODER_AI_PROVIDER_API_URL`/`CODER_AI_PROVIDER_API_KEY` opcionales (el rol coder hereda assistant si se omite; mismo proveedor reutiliza key/base URL); `VISION_AI_PROVIDER`/`VISION_AI_MODEL`/`VISION_AI_PROVIDER_API_URL`/`VISION_AI_PROVIDER_API_KEY` opcionales para turnos con imágenes (vision hereda assistant si se omiten proveedor y modelo; para `google` se acepta `GOOGLE_GENERATIVE_AI_API_KEY` como respaldo); `FALLBACK_AI_PROVIDER`/`FALLBACK_AI_MODEL`/`FALLBACK_AI_PROVIDER_API_URL`/`FALLBACK_AI_PROVIDER_API_KEY` opcionales. `GET /api/v1/providers/status` devuelve metadatos de roles (incluidos `vision`, `stt`, `ntfy`) sin secretos.
- Con `AI_PROVIDER=opencode`, las peticiones identifican el cliente vía `OPENCODE_USER_AGENT` (por defecto `navi-core/0.1.0`), `OPENCODE_CLIENT` (por defecto `navi-core`, enviado como `x-opencode-client`) y un `OPENCODE_SESSION_ID` estable (`x-opencode-session`, fallback). `AIProvider.getConversationHeaders(sessionId)` sobrescribe `x-opencode-session`/`x-opencode-session-id` por conversación; `chat-service`, `title-generator` y `compaction-service` lo pasan a `streamText`/`generateText` mediante `headers`. OpenCode Go exige el `User-Agent` no genérico y el header de sesión.
- Por defecto: `DATABASE_URL`=`./data/navi.db`, `MEMORY_DIR`=`./data/memory`, `FILES_DIR`=`./data/files`, `SKILLS_DIR`=`./data/skills` (`/app/data/skills` en Docker), `COMPACTION_THRESHOLD`=`30`, `MAX_TOOL_STEPS`=`12`, `STREAM_INACTIVITY_MS`=`0` (desactivado; rango opcional `10000..900000`; valores inválidos o fuera de rango vuelven a `0`), `AI_SYSTEM_PROMPT`=``, `LOG_LEVEL`=`info`, `MAX_BODY_SIZE`=10 MB, límites de rate (`RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW_MS`).
- `TITLE_MODEL`, `TITLE_MAX_WORDS` — opcionales: modelo para títulos automáticos (cae a `AI_MODEL`) y máximo de palabras (por defecto `6`).
- Selección de modelo/previews: `SELECTABLE_MODELS` (modelos separados por comas permitidos para `modelOverride` por sesión, con prefijos opcionales `provider:model`) y `NAVI_PUBLIC_URL` (URL pública de Navi para enlaces del modo Inspect de previews, p. ej. `https://navi.example.com`).
- Voz/STT: `STT_PROVIDER` (`auto` | `groq` | `openai-compatible` | `local` | `disabled`, por defecto `auto`), `GROQ_API_KEY` (rellenar solo esta clave activa Groq `whisper-large-v3-turbo` gratis con audio raw desde iOS/móvil), `STT_API_URL`/`STT_API_KEY`, `STT_MODEL` (por defecto según proveedor: `whisper-large-v3-turbo` para Groq, `whisper-1` para OpenAI-compatible, `Xenova/whisper-base` para local), `STT_LANGUAGE` (`es`), `STT_CACHE_DIR` (`./data/transformers`), `MAX_AUDIO_SECONDS` (`120`, solo local), `STT_VOCABULARY` (sugerencias separadas por comas para OpenAI-compatible/Groq, máx. 100 términos / 800 caracteres). Whisper local usa `@huggingface/transformers` sobre `onnxruntime-node`.
- Notificaciones: `NTFY_URL` (p. ej. `https://ntfy.example.com`, solo LAN si es autoalojado), `NTFY_TOPIC`, `NTFY_TOKEN` opcional. Activa `notify_send` (auto-aprobada, pero el prompt la restringe a peticiones explícitas del usuario) y el toggle _Avísame_ por ejecución (`POST /api/v1/chat/:sessionId/notify-on-finish`).
- MCP: `EXA_API_KEY` activa `exa`; `ISOPULSE_MCP_URL` e `ISOPULSE_MCP_TOKEN` (ambas obligatorias; token READ-only, nunca ADMIN) activan `isopulse`; `DOKPLOY_MCP_URL`/`DOKPLOY_MCP_TOKEN` activan `dokploy`; `ARR_MCP_URL`/`ARR_MCP_TOKEN` activan `arr`; solo Compose `RADARR_URL`/`RADARR_API_KEY`, `SONARR_URL`/`SONARR_API_KEY`, `DOKPLOY_MCP_IMAGE`, `DOKPLOY_URL`, `DOKPLOY_API_KEY`, `DOKPLOY_TOOL_PRESET`.
- Prototipos/previews: `WORKSPACES_DIR` (`./data/workspaces`), `PREVIEW_ENABLED` (`true`), `PREVIEW_PORT` (`3002`), `PREVIEW_PUBLIC_URL`, `PREVIEW_SIGNING_SECRET` (o derivado de `MASTER_TOKEN`), `PREVIEW_TOKEN_TTL_SECONDS` (`86400`), `PREVIEW_ALLOW_CDNS` (`true`). La CSP híbrida por defecto permite solo CDNs públicos concretos (`https://cdn.jsdelivr.net`, `https://unpkg.com` y `https://tessdata.projectnaptha.com` en `connect-src`) además de workers/WASM, manteniendo LAN/`self` bloqueados en `connect-src`; con `PREVIEW_ALLOW_CDNS=false` (o `0`) vuelve a la política estricta `connect-src 'none'`. Los PIN opcionales de prototipos usan hashes `scrypt` con sal (4–32 caracteres sin espacios), cookies `HttpOnly` firmadas (12 h) y rate limit (10 fallos / 15 min por IP+slug).
- `DATABASE_URL` NO está en `.env.example` pero se usa en `drizzle.config.ts` y `src/index.ts`.
- Referencia Docker/Compose: `DOKPLOY_NETWORK` (`dokploy-network`), `NAVI_NETWORK` (`navi_default`), `GITHUB_USER` (`cuti27`), `NUXT_PUBLIC_API_BASE`.

### Testing

Objetivo de cobertura en core: **≥ 70 %** líneas en `src/` (excl. `index.ts`, tipos puros). Frontend: **≥ 60 %** líneas en `composables/`, `stores/`, `lib/`.

#### navi-core (backend)

**Stack**: Vitest (node), cobertura v8, SQLite temp DB vía `mkdtempSync` + `drizzle migrate()`.

**Infra**: `src/test/setup.ts` exporta `createTestDb()` → retorna `{ db, destroy }`. Factories en `test/factories.ts`. Mocks en `test/mocks/` (provider, MCP service, memory store). `.env.test` provee valores seguros (`AI_MODEL=test-model`, `MASTER_TOKEN=test-token`, `AI_PROVIDER=openai`, `LOG_LEVEL=silent`). `vitest.config.ts` con `globals: false`.

**Qué se testea (69 archivos, 618 tests)**:

| Capa               | Archivos                                                      | Enfoque                                                                                                                            |
| ------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Esquema DB         | `db/__tests__/schema.test.ts`                                 | Aserciones de columna/tipo/enum                                                                                                    |
| Repositorios       | `db/repositories/__tests__/*.test.ts`                         | SQLite real por test, CRUD + casos límite                                                                                          |
| Chat/servicios     | `chat/__tests__/*.test.ts`                                    | Compactación/checkpoints, títulos, stream/archivos, historial, pasos, runs/cancel, cola/redirect, rewind, preguntas, imágenes, STT |
| Archivos           | `files/__tests__/file-store.test.ts`                          | Almacén de archivos y edge cases de traversal (más `routes/v1/file.route.test.ts`)                                                 |
| Notificaciones     | `notifications/__tests__/ntfy-service.test.ts`                | Peticiones/errores de ntfy, saneado, estado (más cobertura de ruta/herramienta)                                                    |
| Prompts            | `prompts/__tests__/dynamic-system-prompt.test.ts`             | Unidad pura, mockea `node:os`, directiva Precision CAD/VaultTrack y guía de PIN                                                    |
| Memoria            | `memory/__tests__/*.test.ts`                                  | Store real (dir temp) + DB real + búsqueda FTS5                                                                                    |
| MCP                | `mcp/__tests__/*.test.ts`                                     | Mockea `@ai-sdk/mcp` y `@ai-sdk/mcp/mcp-stdio`, config real, permisos glob HITL, executor falso                                    |
| Middleware         | `middleware/__tests__/*.test.ts`                              | App Hono con env mockeado (incluido CORS `PUT`)                                                                                    |
| Proveedores/router | `providers/__tests__/*.test.ts`                               | Fábrica/proveedores, ModelRouter (incluidos `vision`/`SELECTABLE_MODELS`), status; integración OpenCode                            |
| Preview            | `preview/__tests__/*.test.ts`                                 | Tokens HMAC, servidor de preview/CSP, path traversal, cookie PIN, rate limit y script Inspect                                      |
| Prototipos         | `prototypes/__tests__/*.test.ts`                              | Gestor multi-fichero, límites, promoción, PIN, ZIP, herramientas del agente                                                        |
| Tareas/skills      | `schedules/__tests__/*.test.ts`, `skills/__tests__/*.test.ts` | Calculadora de cadencias (IANA/DST), SchedulerService, tools y stores de tareas/skills                                             |
| Rutas              | `routes/v1/__tests__/*.test.ts`                               | `app.request()` de Hono con deps mockeadas (incl. providers/session/prototypes/for-you/search/rewind/skills/schedules/artifacts)   |
| Orquestación E2E   | `chat/__tests__/e2e-orchestration.test.ts`                    | `createV1Routes` con `ChatService` real + `streamText` mockeado                                                                    |

**Patrones clave**:

- `vi.mock("ai")` para `streamText`/`generateText` (usados por `chat-service.ts` y `compaction-service.ts`)
- `createTestDb()` + `testDb.destroy()` en `beforeEach`/`afterEach` para aislamiento de DB
- Cliente de test de Hono: `app.request('/path', { method, headers, body })` — no se necesita servidor
- La interfaz `TestDb` retorna `{ db, destroy }` — no más condiciones de carrera con estado a nivel de módulo

#### frontend (Nuxt)

**Stack**: Vitest (`environment: 'nuxt'` vía `@nuxt/test-utils`), `@vue/test-utils` (`mountSuspended`), `msw/node` para mockeo HTTP, Playwright para E2E.

**Infra**: `test/setup.ts` carga el servidor MSW. `test/mock-server/handlers.ts` tiene handlers MSW reutilizables. `test/factories.ts` tiene factories + helper `createSseResponse()`. `vitest.config.ts` con `environment: 'nuxt'`.

**Qué se testea (35 archivos, 324 vitest + 5 specs Playwright / 30 tests)**:

| Capa             | Archivos                                                                                                                  | Enfoque                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Stores           | `stores/__tests__/auth.test.ts`, `agent.test.ts`                                                                          | Pinia vía `setActivePinia`, no se necesita mount                             |
| Composables      | `composables/__tests__/*.test.ts` (`useNaviApi`, `useSseChat`, `useVoiceInput`, `useMouseTracking`, `useRandomAnimation`) | Mock `$fetch`, `fetch` nativo, SSE, reenganche, cola, timers                 |
| Componentes      | `components/__tests__/PwaInstallPrompt.test.ts`, `components/{chat,search,session,navi}/__tests__/*.test.ts`              | `mountSuspended` de `@nuxt/test-utils/runtime`                               |
| Páginas          | `pages/__tests__/{index,login,chat,chat-index,for-you,schedules,prototypes,status}.test.ts`                               | Smoke/mount, badges en vivo, flujos de bandeja/tareas/chat/prototipos/estado |
| Lib              | `lib/__tests__/{audio,image,idbStorage,secureStorage,utils}.test.ts`                                                      | Tests unitarios de audio, compresión de imagen, storage, `cn()`              |
| E2E (Playwright) | `test/e2e/*.spec.ts` (`login`, `chat`, `playground`, `prototypes` y bandeja/tareas/búsqueda)                              | `page.route()` para mock de API, desktop y móvil                             |

**Patrones clave**:

- Componentes que usan auto-imports de Nuxt → usar `mountSuspended` en lugar de `mount`
- Stores → usar `setActivePinia(createPinia())` en `beforeEach`
- Mockeo de `$fetch` → `vi.stubGlobal('$fetch', mockFn)` para useNaviApi
- Mockeo de `fetch` raw → `vi.stubGlobal('fetch', mockFn)` para streams SSE de useSseChat
- `test/e2e/` se excluye de vitest config (`exclude: ['test/e2e/**']`) — usan el runner de Playwright
- Login E2E `page.route` + cookie pre-auth para tests de chat/playground
- Algunos composables dependientes del ciclo de vida (`useMouseTracking`/`useRandomAnimation`) se testean fuera del contexto de mount; tests de timers requieren `vi.useFakeTimers` + mount de componente

### Drizzle / SQLite

- Esquema: `src/db/schema.ts`. DB es `better-sqlite3` con WAL (`src/db/client.ts`).
- **Las migraciones se ejecutan automáticamente al arrancar** (`migrate(db, { migrationsFolder: "./drizzle" })` en `index.ts`). Archivos de migración generados en `navi-core/drizzle/`.
- Generar una nueva migración: `pnpm --filter navi-core exec drizzle-kit generate`. Config en `drizzle.config.ts`.
- `./data/` (DB + memoria) y `WORKSPACES_DIR` se crean en runtime (`mkdirSync`).

### MCP + HITL

- Servidores MCP declarados en `navi-core/mcp.config.json`; `mcp-config.ts` → `mcp-tool-service.ts`. Soporta transportes **HTTP**, **SSE** y **stdio**. Los valores de config pueden incluir variables de entorno con sintaxis `${VAR}` y `${VAR:-default}`.
- Campos de config: `requiredEnv` (variables ausentes deshabilitan el servidor al arrancar y registran los nombres faltantes), `allowTools` (allowlist), `denyTools` (denylist, siempre tiene prioridad y bloquea la auto-aprobación de solo lectura), `autoApproveTools`, además de transporte/env/headers. Las reglas HITL admiten patrones glob `Tool` / `Tool(argPattern)` (`*` y `?`).
- Servidores por defecto: `deepwiki` (docs HTTP), `exa` (búsqueda web HTTP, requiere `EXA_API_KEY`), `arr` (HTTP, `mcp-arr-lite` para Radarr/Sonarr — requiere `ARR_MCP_TOKEN`, además de `RADARR_URL`/`RADARR_API_KEY` y `SONARR_URL`/`SONARR_API_KEY`), `isopulse` (HTTP, solo herramientas READ, requiere `ISOPULSE_MCP_TOKEN`; `allowTools`/`autoApproveTools` listan solo herramientas de lectura como `kb_index`, `kb_search`, `kb_get_page`, `kb_context_pack`, `kb_graph`, `get_topology`, `get_live_metrics`, `list_sources`, `search_docs`), y `dokploy` (HTTP opcional sidecar; requiere `DOKPLOY_MCP_URL` y `DOKPLOY_MCP_TOKEN`; preset `minimal`, sin `npx`, sin `docker.sock`). `portainer` está deshabilitado (Portainer retirado; sin variables `PORTAINER_*`) y `fetch` stdio sigue deshabilitado por la vulnerabilidad SSRF `private-ip` en `mcp-fetch-server`.
- Las herramientas listadas en `autoApproveTools` (o marcadas como solo lectura por el servidor) se ejecutan sin confirmación; **todas las demás herramientas requieren aprobación Human-in-the-Loop** (flujo de aprobación en `routes/v1/approval.route.ts`, repos en `src/db/repositories/`). Para `arr`, los lookups y `list_indexers` están auto-aprobados; add/search/grab requieren aprobación. Para `isopulse`, solo se exponen y auto-aprueban las herramientas de lectura permitidas. Para `dokploy`, `project-all`, `project-one`, `application-one`, `server-all`, `server-one` están auto-aprobadas.
- `src/memory/` implementa memoria interna del repo (store + repositorio + herramientas + constructor de contexto) y se reindexa al arrancar (`memoryRepository.reindexAll()`). Los nombres de herramientas de memoria de solo lectura están exentos de HITL.
- Las herramientas del sandbox de prototipos `prototype_list`, `prototype_read_file`, `prototype_create`, `prototype_write_files`, `prototype_get_preview_url`, `prototype_set_pin` están auto-aprobadas; `prototype_delete` y `prototype_promote` requieren HITL.
- `src/notifications/` implementa `NtfyService` + `notify_send` (auto-aprobada pero el prompt la restringe a peticiones explícitas); las notificaciones solo se envían bajo petición explícita o si la ejecución tiene activado _Avísame_.
- Imágenes: `POST /api/v1/files` valida magic bytes (PNG/JPEG/GIF/WebP), máximo 10 MB, guarda en `FILES_DIR`; los turnos de chat referencian `attachmentIds` (máx. 5) y usan el rol `vision` si hay imágenes. El frontend comprime a máx. 1600 px en `lib/image.ts`.
- Ejecuciones en segundo plano: `src/chat/session-run-manager.ts` mantiene las ejecuciones vivas aunque se desconecte el SSE; los snapshots reproducen resultados de tools, archivos, aprobaciones, mensajes en cola y texto en `GET /api/v1/sessions/:id/stream`. El SSE global `GET /api/v1/sessions/events` emite `snapshot` + `session-status` (el snapshot deriva `awaiting-approval` solo de aprobaciones pendientes, no de preguntas abiertas); cancelación explícita con `POST /api/v1/chat/:sessionId/cancel`; `POST /api/v1/chat/:sessionId/notify-on-finish` activa _Avísame_; cola FIFO mid-run (`/chat/:sessionId/queue`) y redirección prioritaria (`/chat/:sessionId/redirect`).
- Capacidades recientes: bandeja `/for-you` + `ask_user` estructurada (`requiresTap`, `allowFreeText`), `modelOverride`/`SELECTABLE_MODELS` por sesión, métricas de tokens (`totalInputTokens`/`totalOutputTokens`, SSE `usage`), compactación (`pruneToolOutput` head+tail, `compaction_checkpoint`, `history_search`), búsqueda FTS5 insensible a acentos (`GET /search`), rewind (`POST /sessions/:id/rewind`), skills dinámicas (`SKILL.md` en `SKILLS_DIR`, `load_skill`, `/skills`, `/skills/reload`), tareas programadas en SQLite (`/schedules`, `once`/`daily`/`weekdays`/`weekly`/`monthly`, IANA/DST, `SchedulerService`; sin webhooks ni event hooks entrantes), artifacts por sesión (`GET /sessions/:id/artifacts`) y `mark-read`.
- CORS: `API_CORS_ALLOW_METHODS` en `src/middleware/cors.ts` incluye `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`.

### Routing

- Todas las rutas `/api/v1/*` tienen middleware `cors` (incluido `PUT`) + security headers + rate limit + body limit + `requestLogger` + `masterAuth` aplicado en `index.ts`; `GET /health` en el puerto 3000 no requiere autenticación.
- Rutas construidas con `@hono/zod-openapi` (OpenAPI), swagger UI en `/api/v1/docs` (no producción). Módulos de ruta en `src/routes/v1/`: `chat` (+ `transcribe`, `cancel`, `notify-on-finish`, `queue`, `redirect`), `session` (+ `events`, `:id/stream`, `:id/rewind`, `:id/artifacts`), `approval`, `for-you` (+ preguntas, answer/dismiss, `mark-read`), `search`, `skill`, `schedule`, `mcp`, `memory`, `file`, `provider`, `prototype` (registrados vía `routes/v1/index.ts`).
- `GET /api/v1/providers/status` expone metadatos saneados de `assistant`/`coder`/`vision`/`fallback`, `supportedProviders` y estados de STT y `ntfy` (nunca API keys ni tokens).
- Rutas de prototipos: `GET /api/v1/prototypes`, `POST /api/v1/prototypes/:slug/preview-token`, `PUT/DELETE /api/v1/prototypes/:slug/pin`, `GET /api/v1/prototypes/:slug/download` (ZIP), `POST /api/v1/prototypes/:slug/promote`, `DELETE /api/v1/prototypes/:slug`. El servidor de previews corre en `PREVIEW_PORT=3002` (salvo desactivación) en `/p/<slug>/<token>/` con tokens HMAC, PIN opcional (`scrypt` + cookie `HttpOnly` firmada, rate limit 10 fallos / 15 min), modo Inspect seguro (`?inspect=1` + `/__navi_inspect.js` bajo CSP, enlaces con `NAVI_PUBLIC_URL`) y CSP híbrida controlada por defecto (CDNs públicos permitidos; LAN/`self` bloqueados en `connect-src`; `connect-src 'none'` estricto con `PREVIEW_ALLOW_CDNS=false`). La landing `/chat?draft=&slug=` del frontend sirve para editar prototipos.
- Base de API del frontend: variable env `NUXT_PUBLIC_API_BASE` (por defecto `http://localhost:3000/api/v1`).

### Prototipos y previews

- Los prototipos viven en `WORKSPACES_DIR/protos/<slug>/` (desechables, `.prototype.json`) y se promocionan a `WORKSPACES_DIR/projects/<slug>/`. Límites: 512 KiB/archivo, 5 MiB/prototipo, 50 archivos, 50 prototipos; slugs `^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$`.
- Los PIN opcionales (4–32 caracteres sin espacios) se guardan como hashes `scrypt` con sal en `.prototype.json`; el desbloqueo crea una cookie firmada `HttpOnly`/`SameSite=Lax` (`navi_pauth_<slug>`, 12 h, `Secure` bajo HTTPS) con rate limit de 10 fallos / 15 min por IP+slug. `GET /api/v1/prototypes/:slug/download` sirve un ZIP.
- El servidor de previews usa `PREVIEW_SIGNING_SECRET` (o clave derivada de `MASTER_TOKEN`), `PREVIEW_TOKEN_TTL_SECONDS`, `PREVIEW_PUBLIC_URL` en origen separado; cabeceras con CSP híbrida controlada (`PREVIEW_ALLOW_CDNS=true`, o `connect-src 'none'` estricto con `PREVIEW_ALLOW_CDNS=false`), `X-Frame-Options: DENY`, `no-store`.
- El system prompt por defecto usa la estética Precision CAD / VaultTrack (isoPulse) con la paleta Navi (`#fff8f6`, `#ffffff`, `#221a17`, `#55433d`, `#dbc1b9`, `#d97757`, `#526077`, esquinas 2–4 px, `tabular-nums`).

## Especificidades del frontend

- **Flujo de auth**: El middleware global (`middleware/auth.global.ts`) redirige a usuarios no autenticados a `/login`. El store de auth (`stores/auth.ts`) persiste el token vía `secureStorage` (wrapper consciente de Tauri en `lib/secureStorage.ts`). Página de login en `pages/login.vue`.
- **Tailwind v4** vía plugin `@tailwindcss/vite` (sin config PostCSS). `tailwind.config.ts` es un stub mínimo para la CLI de shadcn; la config real está en `assets/css/tailwind.css` usando directivas `@theme`.
- **shadcn-nuxt**, estilo `new-york`, baseColor `stone`, `cssVariables: true` (`components.json`). Componentes UI en `components/ui/`; aliases `@/components`, `@/lib/utils`, etc.
- **Páginas**: `pages/index.vue` (lista de sesiones + badges en vivo `TRABAJANDO`/`APROBACIÓN`/`ERROR` vía `/sessions/events` + NaviFaceV3 + enlaces Para ti/Prototipos/Tareas/Estado), `pages/for-you.vue` (bandeja: aprobaciones, preguntas, sin leer), `pages/schedules.vue` (tareas programadas), `pages/login.vue`, `pages/playground.vue`, `pages/chat/index.vue` (landing `/chat?draft=&slug=` para crear sesión), `pages/chat/[id].vue` (chat con reenganche, Stop, cola/redirect, selector de modelo, métricas de tokens, cajón de artifacts, búsqueda global/rewind, autocompletado de skills, imágenes, voz y toggle _Avísame_), `pages/prototypes.vue` (lista/acciones/PIN/ZIP/Inspect/Editar con Navi/enlaces de preview, móvil), `pages/status.vue` (proveedores, STT, ntfy, skills, servidores MCP y toggles de herramientas).
- **UI de prototipos**: `/prototypes` llama a `/api/v1/prototypes*` vía `useNaviApi`, abre previews en pestaña nueva con `window.open(..., '_blank')` y asigna `opener = null`, ofrece enlace directo de respaldo con `target="_blank"` (bloqueo de popups en iOS Safari/PWA), descarga ZIPs, abre `Editar con Navi` con `?draft=`, gestiona PINs en línea (4–32 caracteres, sin espacios) y protege promote/delete con diálogos de confirmación.
- **Layouts**: `layouts/default.vue`, `layouts/auth.vue`.
- **Stores**: `stores/auth.ts`, `stores/agent.ts`.
- **Composables**: `useNaviApi`, `useSseChat` (ejecuciones en segundo plano, reenganche, Stop, toggle de aviso, cola/redirect, eventos `usage`), `useVoiceInput` (audio raw si el STT lo soporta; si no, WAV), `usePwaFeedback`, `useMouseTracking`, `useRandomAnimation`.
- **Lib**: `lib/image.ts` compresión de imagen en cliente (máx. 1600 px JPEG, preservando GIF), `lib/audio.ts` conversión a WAV 16 kHz, storage y helpers de tipos.
- **Fuentes**: Inter (sans) + JetBrains Mono (monospace) vía `@nuxtjs/google-fonts`.
- `tsconfig.json` solo extiende `.nuxt/tsconfig.json` — no editar a mano; confiar en `nuxt prepare` (se ejecuta en `postinstall`).
- Tests E2E con Playwright en `test/e2e/*.spec.ts` (`login`, `chat`, `playground`, `prototypes` y bandeja/tareas/búsqueda). La config levanta automáticamente el dev server (`playwright.config.ts`).

## Convenciones

- Los commits usan prefijos conventional-commit en español (`feat:`, `fix:`, `docs:`).
- La API está versionada en path (`/api/v1`). Tags SemVer con namespace (p. ej. `navi-core/v0.1.0`).
- El frontend nunca almacena credenciales del LLM — todos los secretos permanecen en el env del backend.
- Las tareas solo de documentación deben modificar únicamente Markdown; no tocar código/config salvo que la tarea lo permita.

## Documentación (READMEs)

El repositorio tiene archivos README en tres niveles, cada uno con inglés por defecto y traducción al español:

- `README.md` (raíz) — visión general del proyecto, quick start y comandos cross-package (inglés).
- `README.es.md` (raíz) — versión en español.
- `frontend/README.md` — setup específico del frontend, stack, scripts y estructura (inglés).
- `frontend/README.es.md` — versión en español.
- `navi-core/README.md` — documentación específica del backend: entorno, arquitectura y API (inglés).
- `navi-core/README.es.md` — versión en español.

Documentos de referencia adicionales:

- `INIT.md` — requisitos y arquitectura iniciales del proyecto (inglés).
- `INIT.es.md` — versión en español.
- `frontend/DESIGN.md` — sistema de diseño "Analogue Blueprint" (inglés).
- `frontend/DESIGN.es.md` — versión en español.

**Mantén los READMEs sincronizados:** si un cambio afecta funcionalidad, comandos, variables de entorno, arquitectura o convenciones documentadas en cualquier README, actualiza los archivos README relevantes antes de terminar la tarea. Cuando un cambio abarque varios paquetes, asegúrate de que los READMEs raíz, `frontend/` y `navi-core/` permanezcan consistentes entre sí y con `AGENTS.md`.
