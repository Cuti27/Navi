# frontend

User interface of **Navi**, the private AI Agent for Homelab.

This package contains the web application built with [Nuxt 3](https://nuxt.com/), designed to connect securely to [`navi-core`](../navi-core/README.md). It is distributed as a **PWA** (Progressive Web App) installable on iOS, Android, and desktop, and the code is also ready to be packaged later as a native app using [Tauri v2](https://v2.tauri.app/) if needed.

> 🇪🇸 [Versión en español](./README.es.md)

## Tech stack

- [Nuxt 3](https://nuxt.com/) — full-stack Vue framework.
- [Vue 3](https://vuejs.org/) + Composition API + TypeScript.
- [Tailwind CSS v4](https://tailwindcss.com/) — utility-first styles (configuration in `assets/css/tailwind.css`).
- [shadcn-nuxt](https://www.shadcn-vue.com/) — base UI components, `new-york` style, `stone` color.
- [Pinia](https://pinia.vuejs.org/) — state management.
- [@nuxtjs/google-fonts](https://google-fonts.nuxtjs.org/) — Inter and JetBrains Mono.
- [Vitest](https://vitest.dev/) with Nuxt environment for unit/component tests.
- [Playwright](https://playwright.dev/) for E2E tests.
- [@vite-pwa/nuxt](https://vite-pwa-org.netlify.app/) — installable PWA with manifest and service worker.

## Scripts

```bash
# Install dependencies (from the monorepo root)
pnpm install

# Development server at http://localhost:3001
pnpm dev:web

# Typecheck with vue-tsc
pnpm --filter frontend typecheck

# Build for production
pnpm --filter frontend build

# Generate static site
pnpm --filter frontend generate

# Preview generated build
pnpm --filter frontend preview

# Unit/component tests
pnpm --filter frontend test
pnpm --filter frontend test:watch
pnpm --filter frontend test:coverage

# E2E tests (Playwright)
pnpm --filter frontend test:e2e
```

Shared monorepo quality commands (run from the root): `pnpm lint`, `pnpm lint:fix`, `pnpm format`, `pnpm format:check`, `pnpm check:all`, `pnpm knip`, `pnpm jscpd`, and `pnpm verify:all`.

## Folder structure

```
frontend/
├── assets/css/          # Tailwind + global styles
├── components/          # Vue components
│   ├── PwaInstallPrompt.vue # Install banner
│   ├── chat/            # Chat view components (composer, messages, approvals, questions, artifacts drawer)
│   ├── navi/            # Avatar / NaviFace / NaviFaceV2 / NaviFaceV3
│   ├── search/          # Global search modal (⌘K / Ctrl+K)
│   ├── session/         # Session list and cards
│   └── ui/              # shadcn-nuxt components
├── composables/         # Reusable composables (useNaviApi, useSseChat, useVoiceInput, ...)
├── layouts/             # Nuxt layouts (default, auth)
├── lib/                 # Utilities (cn, audio, idbStorage, secureStorage, types, ...)
├── middleware/          # Nuxt middleware (auth.global.ts)
├── pages/               # Application routes
│   ├── index.vue        # Session list + Para ti/Prototipos/Tareas/Estado links + live badges
│   ├── for-you.vue      # Unified inbox: approvals, open questions and unread sessions
│   ├── schedules.vue    # Scheduled tasks (SQLite-backed) management
│   ├── login.vue        # Authentication screen
│   ├── playground.vue   # Test area
│   ├── prototypes.vue   # Mobile-friendly prototypes page (v2)
│   ├── status.vue       # Providers, STT, ntfy, skills, MCPs and tool toggles
│   ├── chat/index.vue   # /chat?draft=&slug= landing that creates a new session
│   └── chat/[id].vue    # Conversation view
├── plugins/             # Nuxt plugins
├── public/              # Static files
├── stores/              # Pinia stores (auth, agent)
├── test/                # Test infrastructure, factories, mocks, and E2E
└── nuxt.config.ts       # Nuxt configuration
```

## Environment variables

The frontend reads the API base URL from the public Nuxt variable:

| Variable               | Description                                                                                  | Default                        |
| ---------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ |
| `NUXT_PUBLIC_API_BASE` | Base URL of `navi-core`                                                                      | `http://localhost:3000/api/v1` |
| `GITHUB_USER`          | GitHub username for Docker image namespace (only relevant when building with docker-compose) | `cuti27`                       |

No language model keys need to be configured in the frontend; all credentials live in the backend. Prototype previews are served by `navi-core` on its separate preview origin (`PREVIEW_PUBLIC_URL`, default `http://localhost:3002`), not by the frontend.

## Authentication

- The global middleware `middleware/auth.global.ts` redirects unauthenticated users to `/login`.
- The `stores/auth.ts` store manages the master token and persists it via `secureStorage` (`lib/secureStorage.ts`), compatible with Tauri.
- The login screen asks for the `MASTER_TOKEN` configured in `navi-core`.

## Chat, background runs and status

- **Background runs:** leaving a chat only detaches the local SSE reader; the backend keeps running. Reopening a session with an active run attaches to `GET /api/v1/sessions/:id/stream` and restores the streamed text, files, pending approvals, queued messages and status message.
- **For You inbox:** `/for-you` (`pages/for-you.vue`) groups pending approvals, open user questions (`ask_user` with recommended option, `requiresTap` and tap-only `allowFreeText=false` cards) and unread sessions, with `mark-read` actions.
- **Mid-run queue and redirect:** while a run is active, the composer queues messages FIFO and exposes _Redirigir_ to abort the current turn and immediately start a priority message; the queue bar allows removing items or clearing it. The answer/approval/questions cards appear inline in chat.
- **Model selector and token usage:** the chat header lists `SELECTABLE_MODELS` from `/providers/status` and saves `modelOverride` via `PATCH /api/v1/sessions/:id`; the session header shows accumulated input/output tokens updated by SSE `usage` events.
- **Global search and rewind:** `components/search/GlobalSearchModal.vue` opens with `⌘K`/`Ctrl+K` and queries `GET /api/v1/search` (accent-insensitive FTS5) to jump to sessions or messages; assistant/user messages offer rewind/branch via `POST /api/v1/sessions/:id/rewind`.
- **Artifacts drawer and unread state:** `components/chat/ArtifactsDrawer.vue` loads `GET /api/v1/sessions/:id/artifacts` (files and prototypes linked by `sessionId`); sessions display unread state and call `POST /api/v1/sessions/:id/mark-read`.
- **Skills:** the chat composer autocompletes `/comando` from `GET /api/v1/skills`, and `/status` lists loaded skills with `POST /api/v1/skills/reload`.
- **Schedules:** `/schedules` (`pages/schedules.vue`) lists, creates, edits, toggles, runs now and deletes SQLite-backed tasks (`once`, `daily`, `weekdays`, `weekly`, `monthly`, IANA timezone). There are no webhooks or incoming event hooks.
- **Global status on Home:** `pages/index.vue` subscribes to `GET /api/v1/sessions/events` and updates each session card through `components/session/SessionItem.vue`, showing live `TRABAJANDO` (`thinking`/`tool-calling`), `APROBACIÓN` (`awaiting-approval` or pending approvals) and `ERROR` indicators plus the current status message.
- **Stop:** the composer exposes an explicit Stop button that calls `POST /api/v1/chat/:sessionId/cancel` (`useSseChat().stopGeneration`).
- **Images:** `components/chat/ChatInput.vue` accepts up to 5 images via picker, paste or drag-and-drop, compresses them in `lib/image.ts` to at most 1600 px (JPEG, preserving animated GIFs), uploads them with `POST /api/v1/files` and sends `attachmentIds` to `POST /api/v1/chat`. `components/chat/MessageImage.vue` renders persisted file parts after reload.
- **Voice:** `useVoiceInput` records with `MediaRecorder`; when `/providers/status` reports `stt.acceptsRawAudio` (Groq or OpenAI-compatible) the raw blob is uploaded; otherwise it is converted to 16 kHz WAV in `lib/audio.ts` (with raw fallback for iOS Safari) before `POST /api/v1/chat/transcribe`.
- **ntfy on finish:** when `ntfy.enabled` is true, the chat status bar shows the _Avísame_ toggle (`POST /api/v1/chat/:sessionId/notify-on-finish`) so Navi notifies when the run finishes or needs approval.
- **Status page:** `/status` (linked from Home) renders providers (`assistant`, `coder`, `vision` inherited/custom, `fallback`), STT (`ACTIVO`/`DESHABILITADO`, model, `AUDIO RAW` badge), `ntfy` (enabled, base URL, topic, "Solo bajo petición explícita"), loaded skills with a reload button, MCP servers with status dots and per-tool enable/disable switches (`PATCH /api/v1/mcp/tools/:name` with optimistic updates and rollback on error).

## Prototypes page

The `/prototypes` page (linked from the home header) provides a mobile-friendly view of the prototype sandbox:

- Lists prototypes with title, description, file count, dates and a `PROTEGIDO` badge via `GET /api/v1/prototypes`.
- Opens an authenticated preview by requesting a fresh signed URL with `POST /api/v1/prototypes/:slug/preview-token` and opening it in a new tab (`window.open(..., '_blank')` with `opener = null`), with a visible direct link using `target="_blank"` as fallback when mobile browsers (notably iOS Safari/PWA) block popups.
- Opens a safe Inspect preview by adding `?inspect=1` to the signed URL (loads `/__navi_inspect.js` under the preview CSP).
- Downloads the prototype as a ZIP (`GET /api/v1/prototypes/:slug/download`) and edits it with Navi (`Editar con Navi` navigates to `/chat?draft=&slug=` to create a new session).
- Sets or clears an optional PIN (4–32 characters without spaces) inline via `PUT/DELETE /api/v1/prototypes/:slug/pin`, updating the `PROTEGIDO` badge.
- Promotes a prototype to `projects/<slug>` (`POST /api/v1/prototypes/:slug/promote`) and deletes it (`DELETE /api/v1/prototypes/:slug`) behind confirmation dialogs.
- Uses `useNaviApi()` methods `getPrototypes`, `createPrototypePreviewToken`, `prototypePin` helpers (`setPrototypePin`, `clearPrototypePin`), `downloadPrototypeZip`, `promotePrototype`, and `deletePrototype`.
- Layout follows the Precision CAD / VaultTrack aesthetic with the Navi palette and avoids horizontal overflow on narrow viewports (`390x844` covered by Playwright).

Preview HTML is untrusted content and remains isolated on the preview origin; the frontend only links to signed preview URLs.

## Tests

- **Vitest + @nuxt/test-utils**: mounts components with `mountSuspended` and uses active Pinia for stores.
- **MSW**: reusable HTTP mocks in `test/mock-server/handlers.ts`.
- **Playwright**: E2E tests in `test/e2e/`; the config automatically starts the dev server.
- **Current suite**: **35 Vitest files, 324 tests** (stores, composables, components, pages including `for-you`, `schedules`, `prototypes`, `status` and `chat`, and lib utilities) plus **5 Playwright specs with 30 tests** (`login`, `chat`, `playground`, `prototypes` and inbox/schedules/search flows).

Run all frontend tests with:

```bash
pnpm --filter frontend test
pnpm --filter frontend test:e2e
```

## Design system

See [`DESIGN.md`](./DESIGN.md) for the "Analogue Blueprint" design system: visual principles, color palette, typography, spacing, and base components.

## PWA (Progressive Web App)

The frontend is packaged as a PWA via `@vite-pwa/nuxt`:

- Manifest in `nuxt.config.ts` with name, icons, colors, and standalone behavior.
- Automatically generated service worker with static asset caching.
- Install prompt on Android/desktop (`components/PwaInstallPrompt.vue`).
- On iOS installation is manual: Safari → Share → Add to Home Screen.

### Installation by platform

**iOS (Safari)**

1. Open the app in Safari.
2. Tap the Share button.
3. Select "Add to Home Screen".

**Android (Chrome)**

1. Open the app in Chrome.
2. Tap "Add to Home Screen" in the banner or menu.

**Desktop (Chrome/Edge)**

1. Open the app in the browser.
2. Tap the install icon in the address bar.

### Notifications and haptics

- Local notifications work in the PWA when the app is not visible, as long as the browser supports it.
- On iOS, notifications require the PWA to be installed and iOS >= 16.4.
- Haptics (`navigator.vibrate`) work on Android and some desktops, but **not on iOS**.

## Important notes

- The frontend `tsconfig.json` extends `.nuxt/tsconfig.json`; do not edit it by hand. Run `nuxt prepare` (triggered automatically on `postinstall`) to regenerate it.
- Tailwind v4 is configured via `@theme` directives in `assets/css/tailwind.css`; `tailwind.config.ts` is a minimal stub for the shadcn CLI.
- For joint development with the backend, use `pnpm dev` from the monorepo root.
- The master token is stored in IndexedDB in the PWA/web and in the Tauri Store plugin when the app runs inside Tauri.
- `frontend/Dockerfile` is a multi-stage image on **`node:24-alpine`** serving `.output` on port `3000` (mapped to `3001` in Compose).

## Additional documentation

- [`README.md`](../README.md) — Monorepo overview, deployment and cross-package commands.
- [`AGENTS.md`](../AGENTS.md) — Architecture, commands, conventions, and gotchas.
