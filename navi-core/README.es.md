# navi-core

> Esta es la versión en español. La documentación principal está en inglés en [`README.md`](./README.md).

Backend central de **Navi**, el agente de IA privado para Homelab.

Esta carpeta contiene la **Capa de Orquestación y Lógica** del sistema. Es un servidor Node.js construido con [Hono](https://hono.dev/) y diseñado para actuar como puente seguro entre los clientes (frontend/móvil/escritorio) y los distintos servicios del clúster, incluyendo los servidores MCP (Model Context Protocol).

## Objetivo

`navi-core` es el cerebro orquestador que:

- Expone una API HTTP segura para el chat y la gestión del agente.
- Valida el **Token Maestro** en todas las peticiones entrantes.
- Custodia de forma segura la **API Key del LLM** y otras credenciales sensibles (solo en variables de entorno del backend).
- Enruta modelos por rol (`assistant`, `coder`, `vision` opcional) y `fallback` opcional mediante `ModelRouter`.
- Gestiona el historial de conversaciones en una base de datos **SQLite** centralizada mediante Drizzle ORM.
- Construye un **System Prompt dinámico** (fecha, hora e información básica de red) para cada petición al LLM.
- Implementa la estrategia híbrida de contexto: **ventana deslizante + resúmenes** con poda head+tail de salidas de herramientas (`pruneToolOutput`), `compaction_checkpoint` y `history_search`.
- Transmite las respuestas del LLM en **streaming (SSE)** y emite eventos de estado de las herramientas (Tool Calling) en tiempo real, manteniendo las ejecuciones en segundo plano (`SessionRunManager`) con reenganche SSE, cancelación explícita, cola FIFO mid-run + redirección y un stream global de eventos de sesiones.
- Acepta subidas seguras de imágenes (PNG/JPEG/GIF/WebP validadas por magic bytes) y enruta los turnos con imágenes por el rol opcional `vision`.
- Transcribe voz mediante un proveedor STT configurable (`auto`, `groq`, `openai-compatible`, `local` o `disabled`), con sugerencias opcionales de vocabulario (`STT_VOCABULARY`).
- Registra override de modelo por sesión (`modelOverride`, `SELECTABLE_MODELS`) y métricas de tokens (`totalInputTokens`/`totalOutputTokens`, SSE `usage`).
- Envía notificaciones push `ntfy` solo bajo petición explícita o al activar el toggle _Avísame_ en una ejecución en curso.
- Actúa como **cliente MCP principal**, conectándose a servidores MCP del entorno.
- Implementa el flujo **Human-in-the-Loop (HITL)**: pausa la ejecución de cualquier herramienta que modifique el estado del clúster hasta recibir una aprobación explícita del usuario, con permisos glob (`Tool` / `Tool(argPattern)`).
- Ofrece preguntas estructuradas (`ask_user`) y la bandeja unificada Para ti (`/for-you`).
- Ejecuta tareas programadas en SQLite (`once`, `daily`, `weekdays`, `weekly`, `monthly`) con zonas IANA/DST y sin webhooks ni event hooks entrantes.
- Ofrece búsqueda global FTS5 insensible a acentos (`GET /search`), rewind/bifurcación de conversaciones (`POST /sessions/:id/rewind`), artifacts por sesión (`GET /sessions/:id/artifacts`) y skills dinámicas (`SKILL.md` en `SKILLS_DIR`).
- Gestiona prototipos multi-fichero desechables y sirve previews autenticadas en un puerto/origen separado, con PIN opcional, modo Inspect seguro y descarga ZIP.

## Tecnologías

- [Hono](https://hono.dev/) — framework web ligero y basado en Web Standards.
- [@hono/zod-openapi](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) — generación de OpenAPI/Swagger.
- [Vercel AI SDK](https://sdk.vercel.ai/) — integración y streaming con modelos de lenguaje (`@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/mcp`).
- [Drizzle ORM](https://orm.drizzle.team/) — ORM tipo-seguro para SQLite.
- [SQLite](https://www.sqlite.org/) + `better-sqlite3` — base de datos local embebida con WAL.
- [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) + `onnxruntime-node` — fallback local de Whisper para transcripción de voz.
- [tsx](https://github.com/privatenumber/tsx) — ejecución de TypeScript en desarrollo.

## Scripts

```bash
# Instalar dependencias (desde la raíz del monorepo)
pnpm install

# Desarrollo con hot reload en http://localhost:3000
pnpm dev:core

# Compilar TypeScript a dist/
pnpm --filter navi-core build

# Ejecutar la versión compilada
pnpm --filter navi-core start

# Typecheck sin emitir
pnpm --filter navi-core typecheck

# Tests
pnpm --filter navi-core test
pnpm --filter navi-core test:watch
pnpm --filter navi-core test:coverage

# Generar una nueva migración de Drizzle
pnpm --filter navi-core exec drizzle-kit generate
```

Desde la raíz del monorepo también puedes ejecutar el pipeline de calidad compartido: `pnpm lint`, `pnpm lint:fix`, `pnpm format`, `pnpm format:check`, `pnpm check:all`, `pnpm knip`, `pnpm jscpd`, `pnpm test:all` y `pnpm verify:all`.

## Entorno

Copia `.env.example` a `.env` y configura al menos las variables obligatorias:

```bash
cp .env.example .env
```

### Proveedores y roles de modelo

| Variable                                     | Requerida | Descripción                                                                                                                                                                                                                                                                        | Por defecto                                 |
| -------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `AI_MODEL`                                   | Sí        | Identificador del modelo de lenguaje para el rol `assistant` (ejemplo/valor por defecto en Compose: `deepseek-v4.1-flash`).                                                                                                                                                        | — (`deepseek-v4.1-flash` en `.env.example`) |
| `AI_PROVIDER`                                | Sí        | Proveedor de IA para el rol `assistant`: `openai`, `anthropic`, `opencode` o `google`.                                                                                                                                                                                             | `opencode` (ejemplo)                        |
| `AI_PROVIDER_API_KEY`                        | Sí\*      | API key del proveedor. \*Para `google` puede usarse `GOOGLE_GENERATIVE_AI_API_KEY` en su lugar.                                                                                                                                                                                    | —                                           |
| `AI_PROVIDER_API_URL`                        | No        | URL base del proveedor. Para `openai` permite endpoints compatibles OpenAI (OpenRouter, Ollama, vLLM, etc.).                                                                                                                                                                       | —                                           |
| `GOOGLE_GENERATIVE_AI_API_KEY`               | No        | Clave alternativa de Google Generative AI usada cuando `AI_PROVIDER=google` y no hay `AI_PROVIDER_API_KEY`.                                                                                                                                                                        | —                                           |
| `CODER_AI_PROVIDER` / `CODER_AI_MODEL`       | No        | Proveedor/modelo opcionales del rol `coder`; si se omiten hereda `AI_PROVIDER`/`AI_MODEL`.                                                                                                                                                                                         | Heredado de `assistant`                     |
| `CODER_AI_PROVIDER_API_KEY`                  | No        | API key de `coder` cuando usa otro proveedor; si es el mismo proveedor se reutiliza `AI_PROVIDER_API_KEY`.                                                                                                                                                                         | Heredado si es el mismo                     |
| `CODER_AI_PROVIDER_API_URL`                  | No        | URL base de `coder` cuando usa otro proveedor; si es el mismo proveedor se reutiliza `AI_PROVIDER_API_URL`.                                                                                                                                                                        | Heredado si es el mismo                     |
| `FALLBACK_AI_PROVIDER` / `FALLBACK_AI_MODEL` | No        | Endpoint de fallback opcional. Ambas variables deben definirse juntas.                                                                                                                                                                                                             | —                                           |
| `FALLBACK_AI_PROVIDER_API_KEY`               | No        | API key del endpoint de fallback (obligatoria si se configura el fallback).                                                                                                                                                                                                        | —                                           |
| `FALLBACK_AI_PROVIDER_API_URL`               | No        | URL base del endpoint de fallback.                                                                                                                                                                                                                                                 | —                                           |
| `VISION_AI_PROVIDER` / `VISION_AI_MODEL`     | No        | Rol `vision` opcional para entradas multimodales con imágenes; si ambos se omiten hereda `assistant`.                                                                                                                                                                              | Heredado de `assistant`                     |
| `VISION_AI_PROVIDER_API_KEY`                 | No        | API key del rol `vision` cuando cambia de proveedor (para `google` se acepta `GOOGLE_GENERATIVE_AI_API_KEY`).                                                                                                                                                                      | Heredado si es el mismo                     |
| `VISION_AI_PROVIDER_API_URL`                 | No        | URL base del rol `vision`; hereda `AI_PROVIDER_API_URL` si usa el mismo proveedor.                                                                                                                                                                                                 | Heredado si es el mismo                     |
| `OPENCODE_SESSION_ID`                        | No        | ID de sesión de reserva enviado en el header `x-opencode-session` al usar `opencode`. Las peticiones ligadas a una conversación lo sobrescriben con el id de la conversación para mantener la afinidad de routing/caching por sesión. UUID aleatorio por arranque si no se define. | UUID aleatorio                              |
| `OPENCODE_USER_AGENT`                        | No        | `User-Agent` usado para identificar a Navi ante OpenCode Go (no debe ser un nombre genérico de SDK).                                                                                                                                                                               | `navi-core/0.1.0`                           |
| `OPENCODE_CLIENT`                            | No        | Nombre del cliente enviado en el header `x-opencode-client` al usar `opencode`.                                                                                                                                                                                                    | `navi-core`                                 |
| `SELECTABLE_MODELS`                          | No        | Lista separada por comas de modelos seleccionables por sesión (`modelOverride`); acepta prefijos opcionales `provider:model`.                                                                                                                                                      | —                                           |

`GET /api/v1/providers/status` expone los metadatos resueltos de los roles (`assistant`, `coder` con `inherited`, `vision` con `inherited`, `fallback` opcional, `supportedProviders` y los estados opcionales `stt` y `ntfy`) con URLs base saneadas y **nunca** API keys. Hay ejemplos de configuración de proveedores en `.env.example`.

### Núcleo, persistencia, seguridad, voz y notificaciones

| Variable                                  | Requerida | Descripción                                                                                                                                                                                                               | Por defecto           |
| ----------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `MASTER_TOKEN`                            | Sí        | Token de autenticación Bearer para todas las rutas `/api/v1/*`. Generar con `openssl rand -hex 32`.                                                                                                                       | —                     |
| `CORS_ORIGINS`                            | Sí        | Orígenes permitidos (lista separada por comas). El servidor no arranca si falta.                                                                                                                                          | —                     |
| `DATABASE_URL`                            | No        | Ruta del archivo SQLite. No está en `.env.example` pero se usa en `drizzle.config.ts` y `src/index.ts`.                                                                                                                   | `./data/navi.db`      |
| `MEMORY_DIR`                              | No        | Directorio de memoria persistente.                                                                                                                                                                                        | `./data/memory`       |
| `FILES_DIR`                               | No        | Directorio donde se guardan los archivos de imagen generados.                                                                                                                                                             | `./data/files`        |
| `SKILLS_DIR`                              | No        | Directorio con skills dinámicas (`SKILL.md` por skill); se carga al arrancar y se puede recargar.                                                                                                                         | `./data/skills`       |
| `NAVI_PUBLIC_URL`                         | No        | URL pública de Navi usada para los enlaces que inyecta el modo Inspect de previews (p. ej. `https://navi.example.com`).                                                                                                   | `""`                  |
| `COMPACTION_THRESHOLD`                    | No        | Umbral de compactación de mensajes.                                                                                                                                                                                       | `30`                  |
| `MAX_TOOL_STEPS`                          | No        | Máximo de pasos de herramientas por turno (1–50).                                                                                                                                                                         | `12`                  |
| `STREAM_INACTIVITY_MS`                    | No        | Timeout de inactividad del stream SSE en milisegundos (10000–600000). Valores inválidos o fuera de rango vuelven a `120000`.                                                                                              | `120000`              |
| `TITLE_MODEL`                             | No        | Modelo usado para generar automáticamente los títulos de sesión tras el primer mensaje.                                                                                                                                   | `AI_MODEL`            |
| `TITLE_MAX_WORDS`                         | No        | Máximo de palabras para los títulos de sesión generados automáticamente.                                                                                                                                                  | `6`                   |
| `AI_SYSTEM_PROMPT`                        | No        | Fragmento adicional del system prompt.                                                                                                                                                                                    | `""`                  |
| `LOG_LEVEL`                               | No        | Nivel de log de Pino (`debug`, `info`, `warn`, `error`, ...).                                                                                                                                                             | `info`                |
| `NODE_ENV`                                | No        | Entorno de Node (`development`, `production`); `production` desactiva Swagger docs.                                                                                                                                       | `development`         |
| `MAX_BODY_SIZE`                           | No        | Tamaño máximo del cuerpo de petición en bytes.                                                                                                                                                                            | `10485760` (10 MB)    |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | No        | Límite de peticiones por ventana (`100` en producción, `1000` en desarrollo) y ventana en ms.                                                                                                                             | `100`/`1000`; `60000` |
| `STT_PROVIDER`                            | No        | Backend de transcripción: `auto`, `groq`, `openai-compatible`, `local` o `disabled`. Con `auto` usa Groq si hay `GROQ_API_KEY`, un endpoint OpenAI-compatible si hay `STT_API_URL`/`STT_API_KEY` y, si no, Whisper local. | `auto`                |
| `GROQ_API_KEY`                            | No        | API key de Groq; basta rellenarla para usar `whisper-large-v3-turbo` gratis con audio raw desde iOS/móvil.                                                                                                                | —                     |
| `STT_API_URL` / `STT_API_KEY`             | No        | Endpoint de transcripción OpenAI-compatible y su clave (para `openai-compatible`, o para `auto` cuando están definidas).                                                                                                  | —                     |
| `STT_MODEL`                               | No        | Id del modelo: por defecto `whisper-large-v3-turbo` (`groq`), `whisper-1` (`openai-compatible`) o `Xenova/whisper-base` (`local`).                                                                                        | Según proveedor       |
| `STT_LANGUAGE`                            | No        | Idioma pasado al transcriptor (remoto y local).                                                                                                                                                                           | `es`                  |
| `STT_CACHE_DIR`                           | No        | Directorio donde se descarga el modelo Whisper local en el primer uso.                                                                                                                                                    | `./data/transformers` |
| `MAX_AUDIO_SECONDS`                       | No        | Duración máxima de audio (segundos) permitida por transcripción local con Whisper.                                                                                                                                        | `120`                 |
| `STT_VOCABULARY`                          | No        | Términos separados por comas como sugerencias para proveedores STT OpenAI-compatible y Groq (máx. 100 términos / 800 caracteres).                                                                                         | —                     |
| `NTFY_URL`                                | No        | URL base del servidor `ntfy` (p. ej. `https://ntfy.example.com`, solo LAN si es autoalojado). Con `NTFY_TOPIC` activa `notify_send`.                                                                                      | —                     |
| `NTFY_TOPIC`                              | No        | Topic de `ntfy` para las notificaciones.                                                                                                                                                                                  | —                     |
| `NTFY_TOKEN`                              | No        | Token bearer opcional si el topic de `ntfy` requiere autenticación.                                                                                                                                                       | —                     |
| `EXA_API_KEY`                             | No        | API key de [Exa](https://exa.ai/) para búsquedas web vía MCP. Activa el servidor `exa`.                                                                                                                                   | —                     |

### Servidores MCP

| Variable                                  | Requerida | Descripción                                                                                                                                                         | Por defecto                   |
| ----------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `ISOPULSE_MCP_URL` / `ISOPULSE_MCP_TOKEN` | No        | URL MCP del Second Brain de isoPulse y token **READ-only** (nunca `ADMIN`). Ambas son obligatorias para activar el servidor `isopulse`; si faltan, se omite.        | —                             |
| `DOKPLOY_MCP_URL` / `DOKPLOY_MCP_TOKEN`   | No        | Endpoint MCP HTTP y token bearer opcionales de Dokploy. Ambos son necesarios para conectar el servidor `dokploy`.                                                   | —                             |
| `ARR_MCP_URL` / `ARR_MCP_TOKEN`           | No        | URL y token bearer del MCP server de Arr (usado por el servidor `arr`).                                                                                             | `http://arr-mcp:3000/mcp` / — |
| `RADARR_URL` / `RADARR_API_KEY`           | No        | URL y API key de Radarr consumidas por el contenedor `arr-mcp` (Compose).                                                                                           | `http://radarr:7878` / —      |
| `SONARR_URL` / `SONARR_API_KEY`           | No        | URL y API key de Sonarr consumidas por el contenedor `arr-mcp` (Compose).                                                                                           | `http://sonarr:8989` / —      |
| `DOKPLOY_MCP_IMAGE`                       | No        | Solo Compose: imagen wrapper HTTP propia para el sidecar opcional `dokploy-mcp` (perfil `dokploy`). No existe una imagen HTTP oficial confirmada de `@dokploy/mcp`. | —                             |
| `DOKPLOY_URL` / `DOKPLOY_API_KEY`         | No        | Solo Compose: URL de la instancia Dokploy y API key con privilegios mínimos pasada al wrapper `dokploy-mcp`.                                                        | —                             |
| `DOKPLOY_TOOL_PRESET`                     | No        | Solo Compose: preset de herramientas del wrapper; se recomienda `minimal`.                                                                                          | `minimal`                     |

### Prototipos, previews y workspaces

| Variable                    | Requerida | Descripción                                                                                                                                                                                                                                                                 | Por defecto                |
| --------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `WORKSPACES_DIR`            | No        | Directorio de trabajo persistente (`/app/workspaces` en Docker) que contiene `protos/` y `projects/`.                                                                                                                                                                       | `./data/workspaces`        |
| `PREVIEW_ENABLED`           | No        | Arranca el servidor de previews autenticadas en `PREVIEW_PORT` salvo que sea `false`.                                                                                                                                                                                       | `true`                     |
| `PREVIEW_PORT`              | No        | Puerto del servidor de previews separado (no es el puerto de la API 3000).                                                                                                                                                                                                  | `3002`                     |
| `PREVIEW_PUBLIC_URL`        | No        | Origen público usado para construir los enlaces de preview (debe diferir del origen de la app principal).                                                                                                                                                                   | `http://localhost:3002`    |
| `PREVIEW_SIGNING_SECRET`    | No        | Secreto aleatorio largo para firmar tokens de preview. Si se omite, se deriva una clave de `MASTER_TOKEN`. Generar con `openssl rand -hex 32`.                                                                                                                              | Derivado de `MASTER_TOKEN` |
| `PREVIEW_TOKEN_TTL_SECONDS` | No        | Validez del token de preview en segundos.                                                                                                                                                                                                                                   | `86400` (24 h)             |
| `PREVIEW_ALLOW_CDNS`        | No        | CSP híbrida controlada: con `true` (o sin definir) permite solo CDNs públicos concretos (`cdn.jsdelivr.net`, `unpkg.com`, `tessdata.projectnaptha.com`) manteniendo LAN/`self` bloqueados en `connect-src`. Con `false`/`0` restaura el modo estricto `connect-src 'none'`. | `true`                     |

### Referencia Docker Compose / Dokploy (no las lee directamente navi-core)

| Variable               | Requerida | Descripción                                                                    | Por defecto                    |
| ---------------------- | --------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `NAVI_NETWORK`         | No        | Nombre de la red por defecto del stack Compose.                                | `navi_default`                 |
| `DOKPLOY_NETWORK`      | No        | Red externa Dokploy/Traefik a la que se une el stack. Debe existir en el host. | `dokploy-network`              |
| `GITHUB_USER`          | No        | Usuario de GitHub para el namespace de imágenes Docker al usar docker-compose. | `cuti27`                       |
| `NUXT_PUBLIC_API_BASE` | No        | URL base de la API inyectada en el contenedor frontend.                        | `http://navi-core:3000/api/v1` |

> `AI_MODEL`, `AI_PROVIDER` y una API key son obligatorios: el servidor falla al arrancar si faltan.
> `MASTER_TOKEN` no tiene valor por defecto; sin él todas las peticiones devolverán `401`.
> `CORS_ORIGINS` es obligatorio: el servidor falla al arrancar si falta.

## Arquitectura dentro del monorepo

```
┌─────────────────┐
│   Frontend(s)   │  ← Vue/Nuxt + Tauri (web/escritorio/móvil)
└────────┬────────┘
         │ Token Maestro + SSE
         ▼
┌─────────────────┐         ┌──────────────────────────┐
│   navi-core     │ ──────▶ │ Servidor de preview :3002│
│  (Node + Hono)  │         │ /p/<slug>/<token>/       │
└────────┬────────┘         └──────────────────────────┘
         │
    ┌────┴────┐
    ▼         ▼
┌───────┐  ┌─────────────┐
│ SQLite│  │ Servidores  │
│  DB   │  │    MCP      │
└───────┘  └─────────────┘
```

## Estructura de `src/`

```
src/
├── chat/              # Lógica de chat, streaming, títulos, transcripción y compactación
├── config/            # Límites y constantes de proveedores/roles
├── db/                # Cliente SQLite, schema, repositorios y migraciones
├── files/             # Almacén de archivos generados
├── logger/            # Configuración del logger Pino
├── memory/            # Memoria interna del agente (store, repo, herramientas)
├── mcp/               # Configuración y servicio de herramientas MCP
├── notifications/     # Servicio ntfy y herramienta notify_send bajo demanda
├── middleware/        # Middlewares de Hono (CORS, security headers, límites, logging, masterAuth)
├── preview/           # Tokens HMAC de preview y servidor estático de previews
├── prompts/           # Construcción del system prompt dinámico
├── prototypes/        # Gestor de prototipos multi-fichero y herramientas del agente
├── providers/         # Fábrica de proveedores, implementaciones y ModelRouter
├── routes/v1/         # Rutas HTTP de la API v1
├── schedules/         # Tareas programadas en SQLite (calculadora, SchedulerService, tools)
├── skills/            # Store de skills dinámicas (SKILL.md), tools y rutas
├── test/              # Utilidades, factories y mocks de tests
└── index.ts           # Punto de entrada (puerto 3000 hardcoded + puerto de preview)
```

## API

Todas las rutas bajo `/api/v1` requieren el header:

```
Authorization: Bearer <MASTER_TOKEN>
```

La documentación interactiva (Swagger UI) está disponible en `/api/v1/docs` (y `/api/v1/openapi.json`) cuando el servidor está en ejecución en modo no producción. `GET /health` en el puerto 3000 es una ruta sin autenticación para healthchecks de Docker.

Módulos de ruta principales:

- `chat` — `POST /chat` (streaming SSE, acepta `attachmentIds`), `POST /chat/transcribe` (STT configurable), `POST /chat/:sessionId/cancel` (Stop explícito), `POST /chat/:sessionId/notify-on-finish` (toggle _Avísame_), `GET/POST/DELETE /chat/:sessionId/queue` + `DELETE /chat/:sessionId/queue/:queueId` (cola FIFO mid-run) y `POST /chat/:sessionId/redirect` (redirección prioritaria que aborta y reinicia el turno).
- `session` — gestión de sesiones en `/sessions` y `/sessions/:id` (enriquecidas con `runState`, `statusMessage`, `pendingApprovalsCount`, `openQuestionsCount`, `unread`, `modelOverride`, tokens), `PATCH /sessions/:id` (`title`/`modelOverride`), `GET /sessions/:id/stream` para reengancharse, `GET /sessions/events` (SSE global con `snapshot` y actualizaciones `session-status`), `POST /sessions/:id/mark-read`, `POST /sessions/:id/rewind` y `GET /sessions/:id/artifacts`.
- `approval` — aprobaciones Human-in-the-Loop en `GET/POST /chat/approvals`.
- `for-you` — bandeja `GET /for-you` (aprobaciones pendientes, preguntas abiertas, sesiones sin leer), `GET /sessions/:id/questions`, `POST /questions/:id/answer`, `POST /questions/:id/dismiss`.
- `search` — `GET /search` búsqueda global FTS5 insensible a acentos en sesiones y mensajes.
- `skill` — `GET /skills`, `GET /skills/:slug` y `POST /skills/reload`.
- `schedule` — `GET/POST /schedules`, `GET/PATCH/DELETE /schedules/:id` y `POST /schedules/:id/run-now`.
- `mcp` — `GET /mcp/services`, `GET /mcp/tools`, `PATCH /mcp/tools/:name`.
- `memory` — `GET/POST /memory`, `GET /memory/search`, `POST /memory/reindex`, `DELETE /memory/:id`.
- `files` — `POST /files` para subida de imágenes (multipart `sessionId` + `file`, validación por magic bytes PNG/JPEG/GIF/WebP, máximo 10 MB) y `GET /files/:id` para archivos generados/subidos.
- `providers` — `GET /providers/status` con metadatos de roles/proveedores (incluidos `vision`, `stt` y `ntfy`) y modelos seleccionables sin secretos.
- `prototypes` — `GET /prototypes`, `POST /prototypes/:slug/preview-token`, `PUT/DELETE /prototypes/:slug/pin`, `GET /prototypes/:slug/download` (ZIP), `POST /prototypes/:slug/promote`, `DELETE /prototypes/:slug`.

### Ejecución en segundo plano, imágenes, voz y notificaciones

- **`SessionRunManager`** mantiene cada ejecución viva con independencia de la conexión HTTP: desconectar un suscriptor SSE nunca aborta la ejecución. Al reengancharse (`GET /api/v1/sessions/:id/stream`) se reproducen el texto acumulado, resultados de herramientas, archivos generados, aprobaciones pendientes, mensajes en cola y mensajes de estado. Lanzar una segunda ejecución en la misma sesión devuelve `409`. La cancelación aborta y emite `done` con `reason: "cancelled"`. El stream global `GET /api/v1/sessions/events` envía un evento inicial `snapshot` (derivando `awaiting-approval` solo de aprobaciones pendientes, nunca de preguntas abiertas) y actualizaciones `session-status` (con keepalive cada 15 s).
- **Cola mid-run y redirección:** los mensajes adicionales se encolan FIFO por sesión activa y se consumen al terminar el turno; redirigir inserta un mensaje prioritario al frente y aborta la ejecución actual para procesarlo de inmediato.
- **Preguntas estructuradas:** `ask_user` crea preguntas con opciones, opción recomendada opcional, `requiresTap` (requiere al menos dos opciones) y `allowFreeText`; el frontend las renderiza como tarjetas táctiles y `/for-you` las agrupa con aprobaciones y sesiones sin leer.
- **Compactación e historial:** `pruneToolOutput` conserva un fragmento head+tail de salidas largas antes de resumir, `compaction_checkpoint` persiste hechos críticos para la siguiente compactación y `history_search` busca en todo el historial original (FTS5 insensible a acentos cuando está disponible).
- **Búsqueda, rewind, tareas y skills:** `GET /search` ofrece búsqueda global FTS5; `POST /sessions/:id/rewind` bifurca una sesión nueva desde un mensaje; `/schedules` guarda tareas SQLite con cadencias `once`/`daily`/`weekdays`/`weekly`/`monthly`, zonas IANA y DST mediante `SchedulerService` (sin webhooks ni event hooks entrantes); `/skills` carga documentos `SKILL.md` desde `SKILLS_DIR` con la herramienta de solo lectura `load_skill` y `/skills/reload`.
- **Uso de tokens:** `POST /chat` emite eventos `usage` y las sesiones persisten `totalInputTokens`/`totalOutputTokens`; `modelOverride` se valida contra `SELECTABLE_MODELS`.
- **Imágenes:** `POST /api/v1/files` valida los bytes reales (PNG/JPEG/GIF/WebP) y rechaza el resto con `415`. Los archivos subidos se guardan en `FILES_DIR` y se referencian en los turnos de chat mediante `attachmentIds` (máximo 5). Cuando un turno incluye imágenes, el chat resuelve el rol opcional `vision`; los modelos sin soporte de imágenes devuelven un error seguro en español que sugiere configurar `VISION_AI_PROVIDER`/`VISION_AI_MODEL`.
- **STT:** `POST /api/v1/chat/transcribe` delega en el proveedor construido según `STT_PROVIDER`. Los proveedores remotos aceptan audio comprimido raw (WebM/MP4/M4A/OGG/MP3/WAV) directamente; Whisper local (`@huggingface/transformers` con `onnxruntime-node`) espera WAV de 16 kHz y aplica `MAX_AUDIO_SECONDS`. `STT_PROVIDER=disabled` devuelve `503`.
- **`ntfy`:** `NTFY_URL` + `NTFY_TOPIC` (y `NTFY_TOKEN` opcional) activan la herramienta `notify_send` (`title`, `message`, `priority`/`clickUrl`/`tags` opcionales) y las notificaciones al terminar una ejecución. `notify_send` está auto-aprobada, pero el prompt la restringe a peticiones explícitas del usuario; el toggle por ejecución se activa con `POST /api/v1/chat/:sessionId/notify-on-finish` y solo notifica las ejecuciones que lo activaron.

### Proveedores y roles de modelo

- Proveedores soportados: **`openai`** (usa la API de chat completions y acepta una `baseURL` compatible OpenAI opcional vía `AI_PROVIDER_API_URL`), **`anthropic`** (`@ai-sdk/anthropic`), **`opencode`** (con las cabeceras de sesión/cliente/user-agent de OpenCode) y **`google`** (`@ai-sdk/google`; acepta `GOOGLE_GENERATIVE_AI_API_KEY` como clave de respaldo).
- Roles: `assistant` es el rol principal obligatorio; `coder` y `vision` son opcionales y heredan `assistant` cuando no se define ninguna variable `CODER_AI_*` / `VISION_AI_*`. Si `coder`/`vision` usan el mismo proveedor que `assistant`, heredan su API key y URL base salvo override.
- Fallback: endpoint opcional `FALLBACK_AI_*`, incluido en los metadatos de estado.
- `GET /api/v1/providers/status` devuelve:
  `{ assistant: { provider, model, baseUrl }, coder: { provider, model, baseUrl, inherited }, vision: { provider, model, baseUrl, inherited }, fallback: { ... } | null, supportedProviders: ["openai","anthropic","opencode","google"], stt: { provider, enabled, model, acceptsRawAudio }, ntfy: { enabled, url, topic } }`.
- Las credenciales nunca se devuelven; las URLs base se sanean eliminando credenciales, query strings y fragmentos.
- Uso del proveedor Google y roles de modelo: configura `GOOGLE_GENERATIVE_AI_API_KEY` y las variables `VISION_AI_*` como se muestra en `.env.example`.

## MCP y Human-in-the-Loop (HITL)

- Los servidores MCP se declaran en `mcp.config.json` y se cargan mediante `mcp-config.ts` → `mcp-tool-service.ts`.
- Se soportan transportes **HTTP**, **SSE** y **stdio**.
- `mcp.config.json` admite variables de entorno con la sintaxis `${VAR}` y `${VAR:-default}`.
- **`requiredEnv`**: los servidores con variables requeridas ausentes (o placeholders `${VAR}` sin resolver) se deshabilitan al arrancar y se registran los nombres faltantes.
- **`allowTools`** limita las herramientas descubiertas/expuestas a una allowlist; **`denyTools`** es una denylist que tiene prioridad sobre `allowTools` y también impide que una herramienta denegada se trate como solo lectura/auto-aprobada.
- Las reglas de permisos HITL admiten patrones glob sobre nombre y argumentos: `Tool` o `Tool(argPattern)` (comodines `*` y `?`). `denyTools` siempre tiene precedencia.
- Las herramientas listadas en `autoApproveTools` (o marcadas como solo lectura por el servidor) se ejecutan sin confirmación.
- **Todas las demás herramientas requieren aprobación del usuario** antes de ejecutarse.
- Las herramientas de solo lectura de memoria, historial (`history_search`, `compaction_checkpoint`), skills (`load_skill`), sandbox de prototipos y `ask_user` están exentas de HITL.
- El flujo de aprobaciones se gestiona en `routes/v1/approval.route.ts` y sus repositorios asociados.

### Servidores MCP por defecto

El archivo `mcp.config.json` incluye de serie:

- **`deepwiki`** (HTTP, habilitado): documentación de repositorios. `read_wiki_structure`, `read_wiki_contents` y `ask_question` están auto-aprobadas.
- **`exa`** (HTTP, habilitado, `requiredEnv: EXA_API_KEY`): búsqueda web y fetch de páginas mediante `web_search_exa`/`web_fetch_exa`, ambas auto-aprobadas.
- **`arr`** (HTTP, habilitado, `requiredEnv: ARR_MCP_TOKEN`): Radarr/Sonarr vía `mcp-arr-lite`. `radarr_lookup`, `sonarr_lookup` y `list_indexers` están auto-aprobadas; add/search/grab requieren HITL. El contenedor `arr-mcp` necesita `RADARR_URL`/`RADARR_API_KEY` y `SONARR_URL`/`SONARR_API_KEY`.
  - **Alcanzar Radarr/Sonarr**: el contenedor `arr-mcp` se une a la red externa `${DOKPLOY_NETWORK:-dokploy-network}` en `docker-compose.yml` (además de la red `default` del stack) para poder llegar a Radarr/Sonarr cuando corren en esa red o detrás de dominios personalizados. Si `RADARR_URL`/`SONARR_URL` usan un hostname público y el contenedor no puede alcanzarlo (NAT hairpin / firewall), usa el nombre interno del contenedor (p. ej. `http://sonarr:8989`) o una entrada `hosts` — ver el [`README.md`](../README.es.md#red-y-dominios-personalizados) raíz.
- **`isopulse`** (HTTP, habilitado, `requiredEnv: ISOPULSE_MCP_URL` y `ISOPULSE_MCP_TOKEN`): Second Brain de isoPulse en `ISOPULSE_MCP_URL`. Tanto `ISOPULSE_MCP_URL` como `ISOPULSE_MCP_TOKEN` son obligatorias para activar este servidor; usa un token **READ-only**, nunca un token `ADMIN`. `allowTools` y `autoApproveTools` lo restringen a herramientas de lectura: `kb_index`, `kb_search`, `kb_get_page`, `kb_context_pack`, `kb_graph`, `get_topology`, `get_live_metrics`, `list_sources`, `search_docs`.
- **`dokploy`** (HTTP, habilitado, `requiredEnv: DOKPLOY_MCP_URL` y `DOKPLOY_MCP_TOKEN`): MCP opcional de Dokploy mediante un sidecar HTTP wrapper (sin `npx`; perfil `dokploy` en Compose, imagen propia en `DOKPLOY_MCP_IMAGE`, sin `docker.sock`, presets como `minimal`). Herramientas auto-aprobadas: `project-all`, `project-one`, `application-one`, `server-all`, `server-one`.
- **`portainer`** (HTTP, **deshabilitado**): Portainer está retirado; el servidor está deshabilitado y las variables `PORTAINER_*` ya no se usan.
- **`fetch`** (stdio, **deshabilitado**): deshabilitado por la vulnerabilidad SSRF `private-ip` en `mcp-fetch-server`; podrá reactivarse en `mcp.config.json` cuando esté parcheado.

## Prototipos y preview

Los prototipos web multi-fichero viven en un sandbox desechable y pueden promocionarse a proyectos persistentes:

- **Almacenamiento:** `WORKSPACES_DIR` (por defecto `./data/workspaces`) con:
  - `protos/<slug>/` — directorio de prototipo desechable con metadatos en `.prototype.json`.
  - `projects/<slug>/` — copia persistente creada al promocionar.
- **Reglas de prototipos:** slug `^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$` (3–50 caracteres, sin puntos); solo rutas relativas POSIX, sin traversal, archivos ocultos/dotfiles, symlinks ni rutas absolutas. Límites: 512 KiB por archivo, 5 MiB por prototipo, 50 archivos por prototipo, 50 prototipos.
- **Rutas API:** `GET /api/v1/prototypes` (listado con URLs de preview firmadas al vuelo y flag `protected`), `POST /api/v1/prototypes/:slug/preview-token`, `PUT/DELETE /api/v1/prototypes/:slug/pin` (activar/quitar PIN opcional), `GET /api/v1/prototypes/:slug/download` (archivo ZIP, `Content-Disposition: attachment`), `POST /api/v1/prototypes/:slug/promote`, `DELETE /api/v1/prototypes/:slug`.
- **Herramientas del agente:**
  - **Auto-aprobadas (solo sandbox):** `prototype_list`, `prototype_read_file`, `prototype_create`, `prototype_write_files`, `prototype_get_preview_url`, `prototype_set_pin`.
  - **Requieren aprobación HITL:** `prototype_delete`, `prototype_promote`.
- **Protección por PIN opcional:** los PIN tienen 4–32 caracteres sin espacios y se guardan como hash `scrypt` con sal en `.prototype.json` (`auth.mode = "pin"`), nunca en claro. El formulario de desbloqueo (`POST /p/:slug/:token/__auth`) emite una cookie firmada `HttpOnly` / `SameSite=Lax` (`navi_pauth_<slug>`, TTL 12 h, `Secure` bajo HTTPS) ligada al slug y al hash del PIN. Los intentos fallidos se limitan por IP+slug a **10 fallos / 15 minutos** (HTTP 429) y `POST /p/:slug/:token/__logout` limpia la cookie.
- **Estética generada:** el system prompt dinámico pide por defecto un diseño técnico preciso inspirado en Precision CAD / Analogue Blueprint (VaultTrack/isoPulse) con la paleta Navi, esquinas de 2–4 px y cifras `tabular-nums`.
- **Servidor de preview:** app Hono separada servida en `PREVIEW_PORT` (por defecto `3002`, desactivable con `PREVIEW_ENABLED=false`), con `GET /health` y URLs de preview `/p/<slug>/<token>/`:
  - `GET /p/:slug/:token` redirige (302) a `/p/:slug/:token/`; los assets se sirven relativos a ese prefijo.
  - Los tokens son payloads firmados con HMAC-SHA256 (`{ slug, exp }`), verificados con `timingSafeEqual`, ligados al slug y validados contra `PREVIEW_TOKEN_TTL_SECONDS` (por defecto 86400 s). La firma usa `PREVIEW_SIGNING_SECRET` o una clave derivada de `MASTER_TOKEN` si no hay secreto explícito.
  - Cada respuesta de preview aplica `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` y `Cache-Control: no-store`, además de una CSP controlada por `PREVIEW_ALLOW_CDNS` (por defecto `true`): CSP híbrida `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com; img-src 'self' data: blob: https://cdn.jsdelivr.net https://unpkg.com; font-src 'self' data: https://cdn.jsdelivr.net https://unpkg.com; worker-src 'self' blob:; child-src 'self' blob:; connect-src https://cdn.jsdelivr.net https://unpkg.com https://tessdata.projectnaptha.com data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. La LAN, `self`, comodines y orígenes HTTP planos nunca se permiten en `connect-src`. Con `PREVIEW_ALLOW_CDNS=false` (o `0`) se aplica el fallback estricto: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
  - `PREVIEW_PUBLIC_URL` debe apuntar a un origen distinto del frontend principal (p. ej. `https://preview.example.com`) para que el HTML/JS no confiable de las previews no pueda leer cookies ni tokens de la app.
  - **Modo Inspect:** `?inspect=1` inyecta `/p/<slug>/<token>/__navi_inspect.js` (script estático del mismo origen permitido por la CSP) con un overlay DOM seguro que nunca lee secretos de Navi, tokens ni `localStorage`; `NAVI_PUBLIC_URL` define la URL pública de destino.
  - La landing `/chat?draft=&slug=` crea una sesión desde un borrador de edición de prototipo y prerrellena el compositor del chat.

## Persistencia

- Esquema en `src/db/schema.ts`.
- Las migraciones de Drizzle se aplican automáticamente al arrancar el servidor.
- Genera nuevas migraciones con `pnpm --filter navi-core exec drizzle-kit generate`.
- El directorio `./data/` (base de datos + memoria) y `WORKSPACES_DIR` se crean en tiempo de ejecución.

> **Importante:** en producción, monta `./data` y `/app/workspaces` sobre volúmenes persistentes para evitar perder el estado del agente y los prototipos durante actualizaciones del clúster.

## Docker

- `navi-core/Dockerfile` es multi-stage sobre **`node:24-slim`** (no Alpine), corre como usuario no root `navi` (UID/GID `1001`) y expone `3000` (API) y `3002` (previews).
- `DATABASE_URL`, `MEMORY_DIR`, `FILES_DIR`, `STT_CACHE_DIR`, `SKILLS_DIR`, `WORKSPACES_DIR` y `PREVIEW_PORT` tienen valores por defecto de producción en el Dockerfile.
- El `HEALTHCHECK` del contenedor llama a `GET /health` en el puerto `3000`.
- Este servicio está preparado para despliegue con Dokploy/Compose; consulta `docker-compose.yml` y el [`README.es.md`](../README.es.md#despliegue-con-docker) raíz.

## Tests

- **Framework**: Vitest con entorno Node.
- **Base de datos**: SQLite temporal creada con `mkdtempSync` y migrada con Drizzle.
- **Infraestructura**: `src/test/setup.ts` exporta `createTestDb()`; factories en `test/factories.ts`; mocks en `test/mocks/`.
- **Suite actual**: **69 archivos de test, 618 tests** que cubren esquema/repositorios DB, chat/compactación/títulos/límites/historial/ejecuciones en segundo plano/imágenes/cancelación/cola/rewind/preguntas de usuario, subidas de archivos y magic bytes, proveedores STT, herramienta ntfy, tareas programadas, skills, búsqueda global, artifacts, config/servicio MCP (incluidos permisos glob HITL), memoria, middleware (incluido CORS `PUT`), proveedores y `ModelRouter` (incluidos `vision` y `SELECTABLE_MODELS`), tokens/servidor/PIN/Inspect de preview, gestor/herramientas/rutas/ZIP de prototipos y rutas de la API.
- **Cobertura objetivo**: ≥ 70 % de líneas en `src/` (excluyendo `index.ts` y tipos puros).

Ejecuta los tests con:

```bash
pnpm --filter navi-core test
```

## Seguridad

- El frontend nunca almacena credenciales del LLM. Todas las claves residen exclusivamente en las variables de entorno de este backend.
- Cada petición a `/api/v1/*` debe incluir el `MASTER_TOKEN` válido.
- En producción, expón `navi-core` solo dentro de la red del clúster o detrás de un proxy con TLS; mantén el puerto de previews detrás de Traefik/dominio de previews y nunca lo expongas directamente a Internet.
- Las subidas de imágenes se validan por magic bytes (solo PNG/JPEG/GIF/WebP) y se limitan a 10 MB; los PIN de preview usan hashes `scrypt` con sal, cookies `HttpOnly` firmadas y rate limiting.
- `ntfy` está pensado para uso en LAN y solo se dispara bajo petición explícita o al activar el toggle _Avísame_.
- Configura tanto `ISOPULSE_MCP_URL` como `ISOPULSE_MCP_TOKEN` para activar `isopulse`, y usa un token con permisos **READ** únicamente; nunca un token `ADMIN`.
- El sidecar opcional `dokploy-mcp` corre sin `docker.sock`, con `no-new-privileges:true` y API keys de privilegios mínimos.

## Notas importantes

- El proyecto usa ESM (`"type": "module"`). Los imports relativos deben incluir extensión `.js` (p. ej. `./providers/factory-provider.js`), aunque los ficheros fuente sean `.ts`.
- `tsconfig.json` activa `verbatimModuleSyntax` y `module: NodeNext`; respétalo al añadir nuevos imports.
- El puerto principal de la API `3000` está hardcoded; el puerto del servidor de previews es configurable vía `PREVIEW_PORT`.
- Este servicio se despliega como contenedor Docker. Consulta el `docker-compose.yml` en la raíz del monorepo y el [README principal](../README.es.md#despliegue-con-docker) para las instrucciones de despliegue.

## Documentación adicional

- [`README.es.md`](../README.es.md) — Descripción general del monorepo, despliegue y comandos entre paquetes.
- [`AGENTS.es.md`](../AGENTS.es.md) — Arquitectura, comandos, convenciones y gotchas.
