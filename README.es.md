# Navi

> Esta es la versión en español. La documentación principal está en inglés en [`README.md`](./README.md).

Agente de IA privado para Homelab.

Navi es un asistente de inteligencia artificial autocontenido diseñado para ejecutarse dentro de tu clúster doméstico. Está compuesto por un backend de orquestación (`navi-core`) y una interfaz web (`frontend`) que se comunican de forma segura mediante un token maestro.

## Estructura del monorepo

Este repositorio es un workspace de pnpm con dos paquetes principales:

| Paquete                                  | Descripción                                                                                             | Tecnologías                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [`navi-core/`](./navi-core/README.es.md) | Backend de orquestación, IA, memoria y herramientas MCP.                                                | Hono, Node.js, Vercel AI SDK, Drizzle ORM, SQLite       |
| [`frontend/`](./frontend/README.es.md)   | Interfaz de usuario web y PWA instalable en iOS, Android y escritorio; preparada también para Tauri v2. | Nuxt 3, Tailwind v4, shadcn-nuxt, Pinia, @vite-pwa/nuxt |

## Requisitos previos

- [Node.js](https://nodejs.org/) (versión LTS recomendada)
- [pnpm](https://pnpm.io/) (`shamefully-hoist=true` ya está configurado en `.npmrc`)

## Instalación rápida

```bash
# Instalar todas las dependencias del workspace
pnpm install

# Configurar el backend
cp navi-core/.env.example navi-core/.env
# Edita navi-core/.env con tus credenciales (AI_MODEL, MASTER_TOKEN, etc.)
```

## Comandos principales

Todos los comandos se ejecutan desde la raíz del monorepo:

```bash
# Levantar backend (:3000) y frontend (:3001) en paralelo
pnpm dev

# Solo backend
pnpm dev:core

# Solo frontend
pnpm dev:web

# Compilar ambos paquetes
pnpm build

# Ejecutar todos los tests (Vitest en ambos paquetes)
pnpm test

# Ejecutar tests con cobertura
pnpm test:coverage

# Tests E2E (Playwright, levanta el servidor de desarrollo automáticamente)
pnpm test:e2e

# Calidad de código y formato
pnpm lint
pnpm lint:fix
pnpm format
pnpm format:check
pnpm check:all
pnpm knip
pnpm jscpd

# Pipeline completo de calidad + tests usado en el gate del proyecto
pnpm test:all
pnpm verify:all
```

El utillaje de calidad se configura en `.oxlintrc.json` (oxlint), `.oxfmtrc.json` (oxfmt), `knip.json` (código/dependencias sin usar) y `.jscpd.json` (umbral de duplicación 3 %). `pnpm verify:all` encadena `check:all` (`typecheck` + `lint` + `format:check`), `knip`, `jscpd` y `test:all` (`test` + `build` + `test:e2e`).

Consulta [`AGENTS.es.md`](./AGENTS.es.md) para la lista completa de comandos y convenciones del proyecto.

## Proveedores de IA y roles de modelo

`navi-core` enruta los modelos con `ModelRouter` y soporta cuatro proveedores: `openai` (incluidos endpoints compatibles OpenAI mediante `baseURL`), `anthropic`, `opencode` y `google` (`@ai-sdk/google`). La configuración se separa por rol:

- **`assistant`** — rol principal obligatorio (`AI_PROVIDER`, `AI_MODEL`, `AI_PROVIDER_API_KEY`, opcional `AI_PROVIDER_API_URL`).
- **`coder`** — opcional (`CODER_AI_*`); si se omite hereda proveedor/modelo de `assistant` y reutiliza su API key/base URL cuando apunta al mismo proveedor.
- **`vision`** — rol opcional (`VISION_AI_*`) para entradas multimodales con imágenes; si se omite hereda `assistant` (para `google` se acepta `GOOGLE_GENERATIVE_AI_API_KEY` como clave de respaldo).
- **Fallback** — endpoint secundario opcional (`FALLBACK_AI_*`).

`GET /api/v1/providers/status` (protegido por `MASTER_TOKEN`) devuelve los proveedores, modelos, URLs base saneadas, el flag `inherited` de `coder`/`vision`, `supportedProviders`, el estado de STT y `ntfy`, sin incluir nunca API keys. Hay ejemplos de configuración en `.env.example`.

## Capacidades del chat

- **Ejecución en segundo plano y reenganche:** `SessionRunManager` desacopla cada ejecución de la conexión HTTP; cerrar la pestaña solo desconecta el lector SSE local. Reengancha con `GET /api/v1/sessions/:id/stream`, cancela explícitamente con `POST /api/v1/chat/:sessionId/cancel` (botón Stop) y sigue todas las sesiones con el SSE global `GET /api/v1/sessions/events`. Home muestra indicadores en vivo `TRABAJANDO` / `APROBACIÓN` / `ERROR` por sesión.
- **Imágenes y rol `vision` opcional:** sube imágenes con `POST /api/v1/files` (`multipart/form-data` con `sessionId` y `file`, hasta 10 MB). El backend valida PNG/JPEG/GIF/WebP por magic bytes (nunca confía en el MIME declarado). El frontend comprime las imágenes a un máximo de 1600 px antes de subirlas y envía `attachmentIds` en `POST /api/v1/chat`; cuando hay imágenes el backend resuelve el rol opcional `vision`.
- **Voz configurable (STT):** `POST /api/v1/chat/transcribe` usa `STT_PROVIDER` (`auto` | `groq` | `openai-compatible` | `local` | `disabled`). Con `auto`, rellenar solo `GROQ_API_KEY` activa Groq `whisper-large-v3-turbo` en su tier gratuito con **audio raw** (WebM/MP4/M4A/OGG/MP3/WAV) desde iOS/móvil; si no, cae a un endpoint OpenAI-compatible (`STT_API_URL`/`STT_API_KEY`) o a Whisper local (`@huggingface/transformers` sobre `onnxruntime-node`). La página `/status` muestra proveedor, modelo y si acepta audio raw.
- **Notificaciones `ntfy` bajo demanda:** configura `NTFY_URL`, `NTFY_TOPIC` y opcionalmente `NTFY_TOKEN` (por ejemplo `https://ntfy.example.com`, solo LAN si es autoalojado). Navi solo notifica mediante la herramienta `notify_send` cuando se lo piden explícitamente o al activar el toggle _Avísame_ en una ejecución en curso (`POST /api/v1/chat/:sessionId/notify-on-finish`).
- **Bandeja Para ti y preguntas estructuradas:** `/for-you` agrupa aprobaciones pendientes, preguntas abiertas y sesiones sin leer (`GET /api/v1/for-you`, `POST /api/v1/sessions/:id/mark-read`). La herramienta `ask_user` registra preguntas estructuradas con opciones, opción recomendada, `requiresTap` (al menos dos opciones) y `!allowFreeText` para respuestas solo táctiles.
- **Cola mid-run y Redirigir:** con una ejecución activa, los mensajes adicionales se encolan en FIFO (`GET/POST/DELETE /api/v1/chat/:sessionId/queue`, `DELETE /api/v1/chat/:sessionId/queue/:queueId`). El botón _Redirigir_ inserta un mensaje prioritario y aborta el turno actual para arrancar el nuevo de inmediato (`POST /api/v1/chat/:sessionId/redirect`).
- **Modelo por sesión y métricas de tokens:** `PATCH /api/v1/sessions/:id` acepta `modelOverride` validado contra `SELECTABLE_MODELS`; las sesiones persisten `totalInputTokens`/`totalOutputTokens` y el stream SSE emite eventos `usage`.
- **Compactación inteligente y herramientas de historial:** las salidas largas de herramientas se podan head+tail (`pruneToolOutput`) antes de resumir, `compaction_checkpoint` conserva hechos críticos entre compactaciones y `history_search` busca en todo el historial original.
- **Búsqueda global y rewind:** `GET /api/v1/search` ofrece búsqueda FTS5 insensible a acentos en sesiones y mensajes (frontend `⌘K`/`Ctrl+K`); `POST /api/v1/sessions/:id/rewind` bifurca una nueva sesión desde un mensaje elegido copiando el contexto previo.
- **Skills dinámicas:** los archivos `SKILL.md` bajo `SKILLS_DIR` se cargan como skills (herramienta `load_skill`, `GET /api/v1/skills`, `POST /api/v1/skills/reload`, UI `/skills` y autocompletado `/comando`).
- **Tareas programadas:** tareas en SQLite en `/schedules` (`once`, `daily`, `weekdays`, `weekly`, `monthly`) con zonas horarias IANA y DST mediante `SchedulerService`. No hay webhooks ni event hooks entrantes.
- **Artifacts y estado sin leer:** el cajón de artifacts por sesión (`GET /api/v1/sessions/:id/artifacts`) lista archivos y prototipos ligados por `sessionId`; las sesiones gestionan `mark-read` para el indicador de no leído.
- **Vista de estado:** `/status` muestra proveedores de IA (`assistant`, `coder`, `vision`, `fallback`), STT, `ntfy`, skills cargadas, servidores MCP y toggles de activación de herramientas (`PATCH /api/v1/mcp/tools/:name`).
- **CORS:** `API_CORS_ALLOW_METHODS` en `navi-core/src/middleware/cors.ts` incluye `PUT` (usado por la gestión del PIN de prototipos) junto a `GET`, `POST`, `PATCH`, `DELETE` y `OPTIONS`.

## PWA

El frontend se distribuye como Progressive Web App. Se instala directamente desde el navegador sin necesidad de App Store ni Developer Program. Consulta [`frontend/README.es.md`](./frontend/README.es.md#pwa-progressive-web-app) para las instrucciones de instalación en cada plataforma.

## Prototipos y previews autenticadas

Navi puede crear prototipos web multi-fichero en un sandbox desechable y promocionarlos opcionalmente a proyectos persistentes.

- **Almacenamiento:** `WORKSPACES_DIR` (por defecto `./data/workspaces`, `/app/workspaces` en Docker) con `protos/` para prototipos desechables y `projects/` para copias promovidas.
- **Servidor de preview:** lo sirve `navi-core` en `PREVIEW_PORT=3002` bajo `/p/<slug>/<token>/`, con tokens firmados HMAC (`PREVIEW_SIGNING_SECRET` o derivado de `MASTER_TOKEN`, `PREVIEW_TOKEN_TTL_SECONDS`), URL pública dedicada (`PREVIEW_PUBLIC_URL`) y una CSP híbrida controlada (`PREVIEW_ALLOW_CDNS=true` por defecto) que permite solo CDNs públicos concretos (`https://cdn.jsdelivr.net`, `https://unpkg.com` y `https://tessdata.projectnaptha.com` en `connect-src`) manteniendo la LAN/`self` bloqueados en `connect-src`. Con `PREVIEW_ALLOW_CDNS=false` vuelve al modo estricto con `connect-src 'none'`. Expónlo en un origen distinto al de la app principal.
- **Modo Inspect:** añadir `?inspect=1` inyecta el overlay seguro `/__navi_inspect.js` (mismo origen, permitido por la CSP) para señalar elementos y enviar feedback a Navi sin leer secretos; `NAVI_PUBLIC_URL` aporta la URL pública de destino.
- **Protección por PIN opcional:** `PUT/DELETE /api/v1/prototypes/:slug/pin` guarda un hash `scrypt` con sal (4–32 caracteres sin espacios) en `.prototype.json`. Al desbloquear se emite una cookie `HttpOnly`, `SameSite=Lax` firmada (12 h, `Secure` bajo HTTPS) ligada al slug y al hash; los fallos se limitan a 10 intentos / 15 min por IP+slug.
- **API:** `GET /api/v1/prototypes`, `POST /api/v1/prototypes/:slug/preview-token`, `PUT/DELETE /api/v1/prototypes/:slug/pin`, `GET /api/v1/prototypes/:slug/download` (ZIP), `POST /api/v1/prototypes/:slug/promote`, `DELETE /api/v1/prototypes/:slug`.
- **Herramientas del agente:** `prototype_list`, `prototype_read_file`, `prototype_create`, `prototype_write_files`, `prototype_get_preview_url` y `prototype_set_pin` están auto-aprobadas; `prototype_delete` y `prototype_promote` requieren aprobación HITL.
- **UI:** la página móvil `/prototypes` lista los prototipos, permite descargarlos en ZIP, editarlos con Navi (`Editar con Navi` abre `/chat?draft=&slug=` para crear una sesión nueva), gestionar el PIN opcional en línea, promocionarlos/borrarlos y abre las previews en una pestaña nueva con `target="_blank"` (con enlace directo de respaldo si iOS Safari/PWA bloquea el popup).
- **Estética generada:** el system prompt usa por defecto un aspecto técnico preciso inspirado en Precision CAD / VaultTrack (isoPulse) con la paleta Navi (`#fff8f6`, `#ffffff`, `#221a17`, `#55433d`, bordes `#dbc1b9`, acento terracota `#d97757`, pizarra `#526077`, esquinas de 2–4 px, cifras `tabular-nums`).

Consulta [`navi-core/README.es.md`](./navi-core/README.es.md#prototipos-y-preview) para el contrato completo y [`frontend/README.es.md`](./frontend/README.es.md) para la UI.

## Despliegue con Docker

El proyecto incluye Dockerfiles multi-stage (`navi-core/Dockerfile` sobre `node:24-slim`, `frontend/Dockerfile` sobre `node:24-alpine`) y un `docker-compose.yml` preparado para Dokploy/Compose.

### Despliegue local

```bash
# Construir imágenes
docker compose build

# Levantar servicios
docker compose up -d
```

### Despliegue con Dokploy

El stack está preparado para despliegue con Dokploy/Compose.

1. Crea/actualiza el stack Compose en Dokploy apuntando a este repositorio y `docker-compose.yml`.
2. Asegúrate de que la red externa existe en el host: `docker network create dokploy-network` si hace falta. Compose usa `${DOKPLOY_NETWORK:-dokploy-network}`; la antigua red `jellyfin_default` y el servicio `portainer-mcp` están retirados.
3. Define al menos las variables de entorno obligatorias en el panel Environment de Dokploy:

| Variable              | Obligatoria | Ejemplo                                                                   |
| --------------------- | ----------- | ------------------------------------------------------------------------- |
| `AI_PROVIDER`         | Sí          | `opencode`                                                                |
| `AI_MODEL`            | Sí          | `deepseek-v4.1-flash`                                                     |
| `AI_PROVIDER_API_KEY` | Sí          | `skey...`                                                                 |
| `MASTER_TOKEN`        | Sí          | `REPLACE_WITH_A_STRONG_RANDOM_TOKEN` (generar con `openssl rand -hex 32`) |
| `CORS_ORIGINS`        | Sí          | `https://navi.example.com`                                                |
| `ARR_MCP_TOKEN`       | Sí\*        | Token bearer para `arr-mcp`                                               |
| `RADARR_API_KEY`      | Sí\*        | API key de Radarr                                                         |
| `SONARR_API_KEY`      | Sí\*        | API key de Sonarr                                                         |

\* Obligatorias para la interpolación de `docker-compose.yml` cuando se usa el servicio `arr-mcp` incluido. Las variables opcionales de `.env.example` cubren proveedores/roles adicionales (incluido `VISION_AI_*`), selector de modelo por sesión (`SELECTABLE_MODELS`), skills (`SKILLS_DIR`), la URL pública de Navi (`NAVI_PUBLIC_URL`), streaming (`STREAM_INACTIVITY_MS`, por defecto `0` (desactivado), rango opcional `10000..900000`), transcripción de voz (`STT_PROVIDER`, `GROQ_API_KEY`, `STT_API_URL`, `STT_API_KEY`, `STT_MODEL`, `STT_LANGUAGE`, `STT_VOCABULARY`), notificaciones `ntfy` (`NTFY_URL`, `NTFY_TOPIC`, `NTFY_TOKEN`), isoPulse (`ISOPULSE_MCP_URL`/`ISOPULSE_MCP_TOKEN`, ambas obligatorias; solo token READ), workspaces/previews (`WORKSPACES_DIR`, `PREVIEW_PORT=3002`, `PREVIEW_SIGNING_SECRET`, `PREVIEW_PUBLIC_URL`, `PREVIEW_TOKEN_TTL_SECONDS`, `PREVIEW_ALLOW_CDNS=true` para CSP híbrida o `false` para `connect-src 'none'` estricto) y el wrapper MCP opcional de Dokploy.

4. El MCP opcional de Dokploy está tras `docker compose --profile dokploy`; define `DOKPLOY_MCP_IMAGE` con tu propia imagen wrapper HTTP (no hay imagen HTTP oficial confirmada de `@dokploy/mcp`) y se ejecuta sin `npx` ni `docker.sock`.
5. Despliega desde Dokploy y valida el despliegue.

### GitHub Actions + GHCR

El workflow `.github/workflows/docker-publish.yml` construye las imágenes y las publica en GitHub Container Registry al hacer push a `main`. Para usarlo:

1. Define `GITHUB_USER` al ejecutar docker-compose (por defecto `cuti27`). Puedes sobrescribirlo: `GITHUB_USER=tuusuario docker compose up -d`.
2. En Dokploy, define la variable de entorno `GITHUB_USER` en el stack o cambia las imágenes de `build:` a `image:` para usar GHCR directamente.
3. El workflow de CI usa `${{ github.repository_owner }}` automáticamente, por lo que no necesita configuración adicional en GitHub Actions.

## Desarrollo

1. Copia y configura `navi-core/.env` (ver [`navi-core/README.es.md`](./navi-core/README.es.md#entorno)).
2. Ejecuta `pnpm dev` para levantar ambos servicios.
3. Accede a la aplicación en `http://localhost:3001`.
4. La API documentada con Swagger está disponible en `http://localhost:3000/api/v1/docs`.
5. Las previews autenticadas de prototipos se sirven en `PREVIEW_PUBLIC_URL` (por defecto `http://localhost:3002`).

## Tests

Ambos paquetes usan **Vitest**:

```bash
pnpm test                      # Todos los tests (942 tests Vitest en 104 archivos)
pnpm --filter navi-core test   # Solo backend (69 archivos, 618 tests)
pnpm --filter frontend test    # Solo frontend (35 archivos, 324 tests)
```

El frontend también incluye tests E2E con Playwright (5 archivos de spec, 30 tests):

```bash
pnpm --filter frontend test:e2e
```

Ejecuta el gate completo (lint, formato, typecheck, knip, jscpd, tests, build y E2E) con `pnpm verify:all`.

## MCP y Human-in-the-Loop (HITL)

`navi-core` incluye servidores MCP declarados en `navi-core/mcp.config.json`:

- `deepwiki` (documentación HTTP) y `exa` (búsqueda web HTTP, requiere `EXA_API_KEY`).
- `arr` (`mcp-arr-lite` para Radarr/Sonarr; requiere `ARR_MCP_TOKEN`, además de `RADARR_URL`/`RADARR_API_KEY` y `SONARR_URL`/`SONARR_API_KEY` en el `.env` del compose).
- `isopulse` (Second Brain de isoPulse; requiere tanto `ISOPULSE_MCP_URL` como `ISOPULSE_MCP_TOKEN` y usa herramientas de **solo lectura READ**; nunca uses un token `ADMIN`).
- `dokploy` (sidecar HTTP opcional; requiere `DOKPLOY_MCP_URL` y `DOKPLOY_MCP_TOKEN`, preset `minimal`).
- `portainer` está **deshabilitado** (retirado) y `fetch` sigue **deshabilitado** por la vulnerabilidad SSRF `private-ip` de `mcp-fetch-server`.

Los servidores con `requiredEnv` sin definir se omiten al arrancar, y `allowTools`/`denyTools` limitan qué herramientas remotas se exponen al modelo (`denyTools` tiene prioridad). Los permisos HITL admiten reglas glob `Tool` y `Tool(argPattern)`; `denyTools` siempre gana. Las herramientas que no están en `autoApproveTools` requieren aprobación HITL salvo las herramientas de solo lectura de memoria/prototipos/historial/skills o la herramienta `notify_send` de `ntfy` (que solo se usa bajo demanda). Consulta [`navi-core/README.es.md`](./navi-core/README.es.md#mcp-y-human-in-the-loop-hitl) para más detalles.

## Media (Radarr / Sonarr)

Navi puede buscar y descargar películas y series mediante el MCP server **`arr`** (`mcp-arr-lite`). El servicio `arr` está definido en `docker-compose.yml`; necesita `ARR_MCP_TOKEN`, además de `RADARR_URL`/`RADARR_API_KEY` y `SONARR_URL`/`SONARR_API_KEY` en el `.env` del compose. Consulta [`navi-core/README.es.md`](./navi-core/README.es.md#servidores-mcp-por-defecto) para más detalles.

### Red y dominios personalizados

`arr-mcp` debe poder alcanzar Radarr y Sonarr. El compose conecta `arr-mcp` a **dos redes**:

- `default` — la red propia del stack, para que `navi-core` alcance a `arr-mcp` en `http://arr-mcp:3000/mcp`.
- `dokploy_network` — la red externa `${DOKPLOY_NETWORK:-dokploy-network}` compartida con Dokploy/Traefik y el resto del stack. El servicio `arr` se une a ella para poder llegar a Radarr/Sonarr cuando corren detrás de dominios personalizados o en esa red.

La red externa debe existir en el host Docker antes de desplegar (`docker network create dokploy-network` si no existe; Dokploy normalmente la crea). Es configurable mediante `DOKPLOY_NETWORK` (por defecto `dokploy-network`).

**Workarounds con dominios personalizados.** Si `RADARR_URL`/`SONARR_URL` apuntan a un hostname público (p. ej. `https://sonarr.ejemplo.com`) en vez de al nombre del contenedor:

- **DNS split-horizon**: asegúrate de que el hostname se resuelva dentro de Docker. Si apunta a tu IP pública, el contenedor puede no ser capaz de alcanzarla (NAT hairpin / firewall). Un arreglo habitual es añadir una entrada `hosts` que mapee el hostname a la IP del contenedor, o usar el nombre interno (`http://sonarr:8989`) cuando ambos están en `dokploy_network`.
- **Proxy inverso con `Host`**: si Sonarr/Radarr están detrás de un proxy inverso que exige la cabecera `Host`, configúralo acorde; `arr-mcp` no añade cabeceras personalizadas por tool.
- **TLS**: las apps Arr y `arr-mcp` usan sus propias API keys; `arr-mcp` no termina TLS. Termina TLS en el proxy inverso y usa `http://` entre contenedores cuando sea posible.
- **Depuración**: desde el contenedor, ejecuta `docker exec navi_arr-mcp sh -c 'wget -qO- --header="X-Api-Key: $SONARR_API_KEY" "https://sonarr.ejemplo.com/api/v3/series/lookup?term=test"'` y comprueba el código HTTP. Un `401`/`403` es problema de API key/URL; un cuelgue o timeout indica un problema de conectividad/routing (no un bug de `arr-mcp`).

## Seguridad

- Todas las rutas de la API (`/api/v1/*`) están protegidas por un **Token Maestro** (`MASTER_TOKEN`).
- El frontend nunca almacena credenciales del modelo de lenguaje; estas viven únicamente en las variables de entorno de `navi-core`.
- Las previews de prototipos usan URLs firmadas HMAC y limitadas en tiempo en un origen separado y una CSP híbrida controlada (CDNs públicos permitidos; LAN/`self` bloqueados en `connect-src`; `connect-src 'none'` estricto con `PREVIEW_ALLOW_CDNS=false`); los PIN opcionales se guardan como hashes `scrypt` con sal y se desbloquean con una cookie `HttpOnly` firmada con rate limit (10 fallos / 15 min). Mantén `:3002` detrás de Traefik/dominio de previews y nunca lo expongas directamente a Internet.
- Las imágenes subidas se validan por magic bytes (solo PNG/JPEG/GIF/WebP) y se limitan a 10 MB; las notificaciones `ntfy` son solo LAN y se envían únicamente bajo petición explícita o con el toggle _Avísame_.
- El MCP `isopulse` debe usar un token **READ-only**; el sidecar opcional `dokploy-mcp` corre sin `docker.sock` y con `no-new-privileges:true`.

## Documentación adicional

- [`AGENTS.es.md`](./AGENTS.es.md) — Guía para agentes de código: arquitectura, comandos, convenciones y gotchas.
- [`INIT.md`](./INIT.md) — Initial project requirements and architecture (English).
- [`INIT.es.md`](./INIT.es.md) — Requisitos y arquitectura iniciales del proyecto (español).
- [`frontend/DESIGN.md`](./frontend/DESIGN.md) — Sistema de diseño "Analogue Blueprint" (inglés).
- [`frontend/DESIGN.es.md`](./frontend/DESIGN.es.md) — Sistema de diseño "Analogue Blueprint" (español).
- [`navi-core/README.es.md`](./navi-core/README.es.md) — Documentación específica del backend.
- [`frontend/README.es.md`](./frontend/README.es.md) — Documentación específica del frontend.

## Convenciones

- Los mensajes de commit usan prefijos convencionales en español: `feat:`, `fix:`, etc.
- La API está versionada en ruta: `/api/v1`.
- Las etiquetas de versionado siguen el formato `navi-core/vX.Y.Z`.

> **Nota:** si modificas cualquier archivo `README.md` del proyecto, actualiza también el resto de documentación afectada para mantener la coherencia entre la raíz, `frontend/` y `navi-core/`.
