# frontend

> Esta es la versión en español. La documentación principal está en inglés en [`README.md`](./README.md).

Interfaz de usuario de **Navi**, el agente de IA privado para Homelab.

Este paquete contiene la aplicación web construida con [Nuxt 3](https://nuxt.com/), diseñada para conectarse de forma segura a [`navi-core`](../navi-core/README.es.md). Se distribuye como **PWA** (Progressive Web App) instalable en iOS, Android y escritorio, y el código sigue preparado para poder empaquetarse posteriormente como aplicación nativa mediante [Tauri v2](https://v2.tauri.app/) si fuera necesario.

## Stack tecnológico

- [Nuxt 3](https://nuxt.com/) — framework full-stack de Vue.
- [Vue 3](https://vuejs.org/) + Composition API + TypeScript.
- [Tailwind CSS v4](https://tailwindcss.com/) — estilos utilitarios (configuración en `assets/css/tailwind.css`).
- [shadcn-nuxt](https://www.shadcn-vue.com/) — componentes UI base, estilo `new-york`, color `stone`.
- [Pinia](https://pinia.vuejs.org/) — gestión de estado.
- [@nuxtjs/google-fonts](https://google-fonts.nuxtjs.org/) — Inter y JetBrains Mono.
- [Vitest](https://vitest.dev/) con entorno Nuxt para tests unitarios/de componentes.
- [Playwright](https://playwright.dev/) para tests E2E.
- [@vite-pwa/nuxt](https://vite-pwa-org.netlify.app/) — PWA instalable con manifest y service worker.

## Scripts

```bash
# Instalar dependencias (desde la raíz del monorepo)
pnpm install

# Servidor de desarrollo en http://localhost:3001
pnpm dev:web

# Typecheck con vue-tsc
pnpm --filter frontend typecheck

# Compilar para producción
pnpm --filter frontend build

# Generar sitio estático
pnpm --filter frontend generate

# Previsualizar build generada
pnpm --filter frontend preview

# Tests unitarios/de componentes
pnpm --filter frontend test
pnpm --filter frontend test:watch
pnpm --filter frontend test:coverage

# Tests E2E (Playwright)
pnpm --filter frontend test:e2e
```

Comandos de calidad compartidos del monorepo (desde la raíz): `pnpm lint`, `pnpm lint:fix`, `pnpm format`, `pnpm format:check`, `pnpm check:all`, `pnpm knip`, `pnpm jscpd` y `pnpm verify:all`.

## Estructura de carpetas

```
frontend/
├── assets/css/          # Tailwind + estilos globales
├── components/          # Componentes Vue
│   ├── PwaInstallPrompt.vue # Banner de instalación
│   ├── chat/            # Componentes de chat (compositor, mensajes, aprobaciones, preguntas, cajón de artifacts)
│   ├── navi/            # Avatar / NaviFace / NaviFaceV2 / NaviFaceV3
│   ├── search/          # Modal de búsqueda global (⌘K / Ctrl+K)
│   ├── session/         # Lista y tarjetas de sesiones
│   └── ui/              # Componentes de shadcn-nuxt
├── composables/         # Composables reutilizables (useNaviApi, useSseChat, useVoiceInput, ...)
├── layouts/             # Layouts de Nuxt (default, auth)
├── lib/                 # Utilidades (cn, audio, idbStorage, secureStorage, types, ...)
├── middleware/          # Middleware de Nuxt (auth.global.ts)
├── pages/               # Rutas de la aplicación
│   ├── index.vue        # Listado de sesiones + enlaces Para ti/Prototipos/Tareas/Estado + badges en vivo
│   ├── for-you.vue      # Bandeja unificada: aprobaciones, preguntas abiertas y sesiones sin leer
│   ├── schedules.vue    # Gestión de tareas programadas (SQLite)
│   ├── login.vue        # Pantalla de autenticación
│   ├── playground.vue   # Zona de pruebas
│   ├── prototypes.vue   # Página móvil de prototipos (v2)
│   ├── status.vue       # Proveedores, STT, ntfy, skills, MCPs y toggles de tools
│   ├── chat/index.vue   # Landing /chat?draft=&slug= que crea una sesión nueva
│   └── chat/[id].vue    # Vista de conversación
├── plugins/             # Plugins de Nuxt
├── public/              # Archivos estáticos
├── stores/              # Stores Pinia (auth, agent)
├── test/                # Infraestructura de tests, factories, mocks y E2E
└── nuxt.config.ts       # Configuración de Nuxt
```

## Variables de entorno

El frontend lee la URL base de la API desde la variable pública de Nuxt:

| Variable               | Descripción                                                                                             | Por defecto                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `NUXT_PUBLIC_API_BASE` | Base URL de `navi-core`                                                                                 | `http://localhost:3000/api/v1` |
| `GITHUB_USER`          | Usuario de GitHub para el namespace de imágenes Docker (solo relevante al construir con docker-compose) | `cuti27`                       |

No es necesario configurar claves de modelo de lenguaje en el frontend; todas las credenciales residen en el backend. Las previews de prototipos las sirve `navi-core` en su origen de preview separado (`PREVIEW_PUBLIC_URL`, por defecto `http://localhost:3002`), no el frontend.

## Autenticación

- El middleware global `middleware/auth.global.ts` redirige a `/login` a los usuarios no autenticados.
- El store `stores/auth.ts` gestiona el token maestro y lo persiste mediante `secureStorage` (`lib/secureStorage.ts`), compatible con Tauri.
- La pantalla de login solicita el `MASTER_TOKEN` configurado en `navi-core`.

## Chat, ejecución en segundo plano y estado

- **Ejecución en segundo plano:** salir de un chat solo desconecta el lector SSE local; el backend sigue ejecutando. Al reabrir una sesión con ejecución activa se engancha a `GET /api/v1/sessions/:id/stream` y restaura el texto transmitido, archivos, aprobaciones pendientes, mensajes en cola y mensaje de estado.
- **Bandeja Para ti:** `/for-you` (`pages/for-you.vue`) agrupa aprobaciones pendientes, preguntas abiertas (`ask_user` con opción recomendada, `requiresTap` y tarjetas solo táctiles con `allowFreeText=false`) y sesiones sin leer, con acciones `mark-read`.
- **Cola mid-run y Redirigir:** con una ejecución activa, el compositor encola mensajes en FIFO y ofrece _Redirigir_ para abortar el turno actual e iniciar de inmediato un mensaje prioritario; la barra de cola permite quitar elementos o vaciarla. Las tarjetas de respuesta/aprobación/preguntas aparecen en línea en el chat.
- **Selector de modelo y uso de tokens:** la cabecera del chat lista `SELECTABLE_MODELS` desde `/providers/status` y guarda `modelOverride` vía `PATCH /api/v1/sessions/:id`; la cabecera de sesión muestra los tokens acumulados de entrada/salida actualizados con eventos SSE `usage`.
- **Búsqueda global y rewind:** `components/search/GlobalSearchModal.vue` se abre con `⌘K`/`Ctrl+K` y consulta `GET /api/v1/search` (FTS5 insensible a acentos) para saltar a sesiones o mensajes; los mensajes ofrecen rewind/bifurcación vía `POST /api/v1/sessions/:id/rewind`.
- **Cajón de artifacts y estado sin leer:** `components/chat/ArtifactsDrawer.vue` carga `GET /api/v1/sessions/:id/artifacts` (archivos y prototipos ligados por `sessionId`); las sesiones muestran estado sin leer y llaman a `POST /api/v1/sessions/:id/mark-read`.
- **Skills:** el compositor del chat autocompleta `/comando` desde `GET /api/v1/skills` y `/status` lista las skills cargadas con botón de recarga (`POST /api/v1/skills/reload`).
- **Tareas programadas:** `/schedules` (`pages/schedules.vue`) lista, crea, edita, activa/desactiva, ejecuta ahora y borra tareas en SQLite (`once`, `daily`, `weekdays`, `weekly`, `monthly`, zona IANA). No hay webhooks ni event hooks entrantes.
- **Estado global en Home:** `pages/index.vue` se suscribe a `GET /api/v1/sessions/events` y actualiza cada tarjeta mediante `components/session/SessionItem.vue`, mostrando indicadores en vivo `TRABAJANDO` (`thinking`/`tool-calling`), `APROBACIÓN` (`awaiting-approval` o aprobaciones pendientes) y `ERROR`, además del mensaje de estado actual.
- **Stop:** el compositor expone un botón Stop explícito que llama a `POST /api/v1/chat/:sessionId/cancel` (`useSseChat().stopGeneration`).
- **Imágenes:** `components/chat/ChatInput.vue` acepta hasta 5 imágenes por selector, pegado o arrastrar y soltar, las comprime en `lib/image.ts` a un máximo de 1600 px (JPEG, preservando GIF animados), las sube con `POST /api/v1/files` y envía `attachmentIds` a `POST /api/v1/chat`. `components/chat/MessageImage.vue` renderiza las partes de archivo persistidas tras recargar.
- **Voz:** `useVoiceInput` graba con `MediaRecorder`; cuando `/providers/status` informa `stt.acceptsRawAudio` (Groq u OpenAI-compatible) se sube el blob raw; si no, se convierte a WAV de 16 kHz en `lib/audio.ts` (con fallback a raw para iOS Safari) antes de `POST /api/v1/chat/transcribe`.
- **ntfy al terminar:** cuando `ntfy.enabled` es true, la barra de estado del chat muestra el toggle _Avísame_ (`POST /api/v1/chat/:sessionId/notify-on-finish`) para que Navi avise al terminar o al necesitar aprobación.
- **Página de estado:** `/status` (enlazada desde Home) muestra proveedores (`assistant`, `coder`, `vision` heredado/propio, `fallback`), STT (`ACTIVO`/`DESHABILITADO`, modelo, badge `AUDIO RAW`), `ntfy` (activo, URL base, topic, "Solo bajo petición explícita"), skills cargadas con botón de recarga, servidores MCP con punto de estado y switches de activación por herramienta (`PATCH /api/v1/mcp/tools/:name` con actualización optimista y rollback en error).

## Página de prototipos

La página `/prototypes` (enlazada desde la cabecera del inicio) ofrece una vista móvil del sandbox de prototipos:

- Lista los prototipos con título, descripción, número de archivos, fechas y badge `PROTEGIDO` mediante `GET /api/v1/prototypes`.
- Abre una preview autenticada pidiendo una URL firmada nueva con `POST /api/v1/prototypes/:slug/preview-token` y abriéndola en una pestaña nueva (`window.open(..., '_blank')` con `opener = null`), con un enlace directo visible usando `target="_blank"` como respaldo cuando los navegadores móviles (especialmente iOS Safari/PWA) bloquean popups.
- Abre una preview en modo Inspect seguro añadiendo `?inspect=1` a la URL firmada (carga `/__navi_inspect.js` bajo la CSP de preview).
- Descarga el prototipo como ZIP (`GET /api/v1/prototypes/:slug/download`) y lo edita con Navi (`Editar con Navi` navega a `/chat?draft=&slug=` para crear una sesión nueva).
- Activa o quita un PIN opcional (4–32 caracteres sin espacios) en línea mediante `PUT/DELETE /api/v1/prototypes/:slug/pin`, actualizando el badge `PROTEGIDO`.
- Promociona un prototipo a `projects/<slug>` (`POST /api/v1/prototypes/:slug/promote`) y lo borra (`DELETE /api/v1/prototypes/:slug`) con diálogos de confirmación.
- Usa los métodos de `useNaviApi()` `getPrototypes`, `createPrototypePreviewToken`, helpers de PIN (`setPrototypePin`, `clearPrototypePin`), `downloadPrototypeZip`, `promotePrototype` y `deletePrototype`.
- El layout sigue la estética Precision CAD / VaultTrack con la paleta Navi y evita desbordamiento horizontal en viewports estrechos (`390x844` cubierto por Playwright).

El HTML de las previews es contenido no confiable y permanece aislado en el origen de previews; el frontend solo enlaza URLs firmadas.

## Tests

- **Vitest + @nuxt/test-utils**: montan componentes con `mountSuspended` y usan Pinia activa para stores.
- **MSW**: mocks de HTTP reutilizables en `test/mock-server/handlers.ts`.
- **Playwright**: tests E2E en `test/e2e/`; la configuración levanta automáticamente el servidor de desarrollo.
- **Suite actual**: **35 archivos Vitest, 324 tests** (stores, composables, componentes, páginas incluidas `for-you`, `schedules`, `prototypes`, `status` y `chat`, y utilidades de lib) más **5 specs Playwright con 30 tests** (`login`, `chat`, `playground`, `prototypes` y flujos de bandeja/tareas/búsqueda).

Ejecuta todos los tests del frontend con:

```bash
pnpm --filter frontend test
pnpm --filter frontend test:e2e
```

## Sistema de diseño

Consulta [`DESIGN.es.md`](./DESIGN.es.md) para conocer el sistema de diseño "Analogue Blueprint": principios visuales, paleta de color, tipografía, espaciado y componentes base.

## PWA (Progressive Web App)

El frontend se empaqueta como PWA mediante `@vite-pwa/nuxt`:

- Manifest en `nuxt.config.ts` con nombre, iconos, colores y comportamiento standalone.
- Service worker generado automáticamente con cacheo de assets estáticos.
- Prompt de instalación en Android/desktop (`components/PwaInstallPrompt.vue`).
- En iOS la instalación es manual: Safari → Compartir → Añadir a pantalla de inicio.

### Instalación por plataforma

**iOS (Safari)**

1. Abre la app en Safari.
2. Pulsa el botón Compartir.
3. Selecciona "Añadir a pantalla de inicio".

**Android (Chrome)**

1. Abre la app en Chrome.
2. Pulsa "Añadir a pantalla de inicio" en el banner o menú.

**Escritorio (Chrome/Edge)**

1. Abre la app en el navegador.
2. Pulsa el icono de instalar en la barra de direcciones.

### Notificaciones y haptics

- Las notificaciones locales funcionan en la PWA cuando la app no está visible, siempre que el navegador lo soporte.
- En iOS las notificaciones requieren que la PWA esté instalada y iOS >= 16.4.
- Los haptics (`navigator.vibrate`) funcionan en Android y algunos escritorios, pero **no en iOS**.

## Notas importantes

- El `tsconfig.json` del frontend extiende `.nuxt/tsconfig.json`; no lo edites a mano. Ejecuta `nuxt prepare` (se lanza automáticamente en `postinstall`) para regenerarlo.
- Tailwind v4 se configura mediante directivas `@theme` en `assets/css/tailwind.css`; `tailwind.config.ts` es un stub mínimo para la CLI de shadcn.
- Para desarrollo conjunto con el backend, usa `pnpm dev` desde la raíz del monorepo.
- El token maestro se almacena en IndexedDB en la PWA/web y en el plugin Store de Tauri cuando la app corre dentro de Tauri.
- `frontend/Dockerfile` es una imagen multi-stage sobre **`node:24-alpine`** que sirve `.output` en el puerto `3000` (mapeado a `3001` en Compose).

## Documentación adicional

- [`README.es.md`](../README.es.md) — Descripción general del monorepo, despliegue y comandos entre paquetes.
- [`AGENTS.es.md`](../AGENTS.es.md) — Arquitectura, comandos, convenciones y gotchas.
