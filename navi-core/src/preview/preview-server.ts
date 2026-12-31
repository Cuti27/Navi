import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import type { PrototypeManager } from '../prototypes/prototype-manager.js';
import type { PreviewTokenService } from './preview-token.js';
import { isPreviewAllowCdns } from '../config/limits.js';
import { PREVIEW_INSPECT_SCRIPT } from './preview-inspect-script.js';

export function buildPreviewContentSecurityPolicy(allowCdns = isPreviewAllowCdns()): string {
  if (!allowCdns) {
    return "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  }

  return "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com; img-src 'self' data: blob: https://cdn.jsdelivr.net https://unpkg.com; font-src 'self' data: https://cdn.jsdelivr.net https://unpkg.com; worker-src 'self' blob:; child-src 'self' blob:; connect-src https://cdn.jsdelivr.net https://unpkg.com https://tessdata.projectnaptha.com data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
};

export function getPreviewMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function parseRelativeAssetPath(rawPathname: string, prefix: string): string | null {
  if (!rawPathname.startsWith(prefix)) return null;
  const rawRel = rawPathname.slice(prefix.length);
  if (!rawRel) return null;
  if (/%2e|%2f|%5c|%00/i.test(rawRel)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawRel);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const segments = decoded.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.')) {
      return null;
    }
  }
  return decoded;
}

const PIN_COOKIE_TTL_SECONDS = 43200;
const PIN_MAX_FAILED_ATTEMPTS = 10;
const PIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const PIN_COOKIE_VALUE_RE = /^(\d+)\.([A-Za-z0-9_-]+)$/;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderPinPage(title: string, error?: string, inspect = false): string {
  const safeTitle = escapeHtml(title);
  const errorBlock = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '';
  const inspectInput = inspect ? '\n    <input type="hidden" name="inspect" value="1">' : '';
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle} · Acceso protegido</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    background-color: #fff8f6;
    background-image:
      linear-gradient(rgba(219, 193, 185, 0.35) 1px, transparent 1px),
      linear-gradient(90deg, rgba(219, 193, 185, 0.35) 1px, transparent 1px);
    background-size: 32px 32px;
    color: #221a17;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  .card {
    width: min(100%, 380px);
    background: #ffffff;
    border: 1px solid #dbc1b9;
    border-radius: 4px;
    padding: 28px 24px;
  }
  .eyebrow {
    margin: 0 0 10px;
    color: #526077;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 20px;
    font-weight: 600;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .subtitle {
    margin: 0 0 20px;
    color: #55433d;
    font-size: 14px;
  }
  .error {
    margin: 0 0 16px;
    padding: 10px 12px;
    background: #fff8f6;
    border: 1px solid #dbc1b9;
    border-left: 3px solid #d97757;
    color: #221a17;
    font-size: 13px;
  }
  label {
    display: block;
    margin-bottom: 6px;
    color: #55433d;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
  }
  input[type="password"] {
    width: 100%;
    padding: 10px 12px;
    background: #fff8f6;
    border: 1px solid #dbc1b9;
    border-radius: 4px;
    color: #221a17;
    font: inherit;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.2em;
  }
  input[type="password"]:focus {
    outline: 2px solid #d97757;
    outline-offset: 1px;
  }
  button {
    width: 100%;
    margin-top: 16px;
    padding: 10px 14px;
    background: #d97757;
    border: 1px solid #d97757;
    border-radius: 4px;
    color: #ffffff;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .meta {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin: 18px 0 0;
    color: #55433d;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
</style>
</head>
<body>
<main class="card">
  <p class="eyebrow">Navi · Preview</p>
  <h1>${safeTitle}</h1>
  <p class="subtitle">Acceso protegido con PIN</p>
  ${errorBlock}
  <form action="./__auth" method="POST">
    <label for="pin">PIN</label>
    <input id="pin" type="password" inputmode="numeric" name="pin" autocomplete="one-time-code" required autofocus>${inspectInput}
    <button type="submit">Desbloquear</button>
  </form>
  <p class="meta"><span>Precision CAD</span><span>isoPulse</span></p>
</main>
</body>
</html>`;
}

function htmlResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
}

function isSecureRequest(c: Context): boolean {
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedProto === 'https') return true;
  return new URL(c.req.url).protocol === 'https:';
}

function buildPinCookie(slug: string, value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `navi_pauth_${slug}=${value}`,
    `Path=/p/${slug}/`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export interface PreviewServerOptions {
  prototypeManager: PrototypeManager;
  tokenService: PreviewTokenService;
  allowCdns?: boolean;
  cookieSecret?: string;
  naviPublicUrl?: string;
}

export function hasInspectFlag(c: Context): boolean {
  return c.req.query('inspect') === '1';
}

function sanitizeNaviUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // Invalid URLs are omitted from the injected script tag.
  }
  return '';
}

export function createPreviewApp(options: PreviewServerOptions): Hono {
  const { prototypeManager, tokenService } = options;
  const app = new Hono();
  const naviPublicUrl = sanitizeNaviUrl(
    options.naviPublicUrl ?? (process.env.NAVI_PUBLIC_URL?.trim() || ''),
  );
  const securityHeaders: Record<string, string> = {
    'Content-Security-Policy': buildPreviewContentSecurityPolicy(
      options.allowCdns ?? isPreviewAllowCdns(),
    ),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  };

  const cookieSecret =
    options.cookieSecret ||
    process.env.PREVIEW_SIGNING_SECRET ||
    process.env.MASTER_TOKEN ||
    'dev-preview-pin-cookie';
  const cookieKey = createHmac('sha256', cookieSecret).update('navi-preview-pin-v1').digest();

  const signPinValue = (slug: string, authHash: string, exp: number): string => {
    const signature = createHmac('sha256', cookieKey)
      .update(`${slug}:${authHash}:${exp}`)
      .digest('base64url');
    return `${exp}.${signature}`;
  };

  const verifyPinValue = (slug: string, authHash: string, value: string): boolean => {
    if (!authHash) return false;
    const match = PIN_COOKIE_VALUE_RE.exec(value);
    if (!match) return false;
    const exp = Number(match[1]);
    if (!Number.isFinite(exp)) return false;
    if (exp <= Math.floor(Date.now() / 1000)) return false;
    const expected = createHmac('sha256', cookieKey).update(`${slug}:${authHash}:${exp}`).digest();
    let provided: Buffer;
    try {
      provided = Buffer.from(match[2], 'base64url');
    } catch {
      return false;
    }
    if (provided.length !== expected.length) return false;
    return timingSafeEqual(provided, expected);
  };

  const hasValidPinCookie = (c: Context, slug: string, authHash: string): boolean => {
    const value = readCookie(c.req.header('cookie'), `navi_pauth_${slug}`);
    if (!value) return false;
    return verifyPinValue(slug, authHash, value);
  };

  const attempts = new Map<string, { failed: number; windowStart: number }>();

  const rateKeyFor = (c: Context, slug: string): string => {
    const forwarded = c.req.header('x-forwarded-for');
    const clientIp = forwarded?.split(',')[0]?.trim() || 'local';
    return `${clientIp}:${slug}`;
  };

  const isRateLimited = (key: string): boolean => {
    const entry = attempts.get(key);
    if (!entry) return false;
    if (Date.now() - entry.windowStart >= PIN_RATE_WINDOW_MS) {
      attempts.delete(key);
      return false;
    }
    return entry.failed >= PIN_MAX_FAILED_ATTEMPTS;
  };

  const recordFailure = (key: string): void => {
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || now - entry.windowStart >= PIN_RATE_WINDOW_MS) {
      attempts.set(key, { failed: 1, windowStart: now });
      return;
    }
    entry.failed += 1;
  };

  app.get('/health', (c) => c.json({ status: 'ok' }));

  app.use('/p/*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(securityHeaders)) {
      c.res.headers.set(name, value);
    }
  });

  const injectInspectScript = (html: string, slug: string, token: string): string => {
    const scriptTag = `<script src="/p/${escapeHtml(slug)}/${escapeHtml(token)}/__navi_inspect.js" defer data-slug="${escapeHtml(slug)}" data-navi-url="${escapeHtml(naviPublicUrl)}"></script>`;
    const match = /<\/body>/i.exec(html);
    if (!match) {
      return `${html}${scriptTag}`;
    }
    return `${html.slice(0, match.index)}${scriptTag}${html.slice(match.index)}`;
  };

  const serveFile = async (
    slug: string,
    relPath: string,
    options?: { token?: string; inspect?: boolean },
  ): Promise<Response> => {
    let absolutePath: string;
    try {
      absolutePath = await prototypeManager.resolveStaticFile(slug, relPath);
    } catch {
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    let data: Buffer;
    try {
      data = await readFile(absolutePath);
    } catch {
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const contentType = getPreviewMimeType(absolutePath);
    if (options?.inspect && options.token && contentType.startsWith('text/html')) {
      const html = injectInspectScript(data.toString('utf8'), slug, options.token);
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(Buffer.byteLength(html, 'utf8')),
        },
      });
    }
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(data.byteLength),
      },
    });
  };

  const checkToken = (slug: string, token: string): boolean => {
    return tokenService.verify(slug, token).valid;
  };

  app.get('/p/:slug/:token/__navi_inspect.js', async (c) => {
    const slug = c.req.param('slug');
    const token = c.req.param('token');
    if (!checkToken(slug, token)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    try {
      await prototypeManager.get(slug);
      const authState = await prototypeManager.getAuthState(slug);
      if (authState.protected && !hasValidPinCookie(c, slug, authState.authHash ?? '')) {
        return c.json({ error: 'PIN required' }, 401);
      }
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    return new Response(PREVIEW_INSPECT_SCRIPT, {
      status: 200,
      headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
    });
  });

  app.get('/p/:slug/:token', async (c) => {
    const slug = c.req.param('slug');
    const token = c.req.param('token');
    if (!checkToken(slug, token)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    try {
      await prototypeManager.get(slug);
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    const query = hasInspectFlag(c) ? '?inspect=1' : '';
    return c.redirect(`/p/${slug}/${token}/${query}`, 302);
  });

  app.get('/p/:slug/:token/', async (c) => {
    const slug = c.req.param('slug');
    const token = c.req.param('token');
    if (!checkToken(slug, token)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    let entryFile: string;
    let title: string;
    let authState: { protected: boolean; authHash?: string };
    try {
      const details = await prototypeManager.get(slug);
      entryFile = details.entryFile;
      title = details.title;
      authState = await prototypeManager.getAuthState(slug);
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    const inspect = hasInspectFlag(c);
    if (authState.protected && !hasValidPinCookie(c, slug, authState.authHash ?? '')) {
      return htmlResponse(renderPinPage(title, undefined, inspect), 401);
    }
    return await serveFile(slug, entryFile, { token, inspect });
  });

  app.get('/p/:slug/:token/*', async (c) => {
    const slug = c.req.param('slug');
    const token = c.req.param('token');
    if (!checkToken(slug, token)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    try {
      await prototypeManager.get(slug);
      const authState = await prototypeManager.getAuthState(slug);
      if (authState.protected && !hasValidPinCookie(c, slug, authState.authHash ?? '')) {
        return c.json({ error: 'PIN required' }, 401);
      }
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    const pathname = new URL(c.req.url).pathname;
    const relPath = parseRelativeAssetPath(pathname, `/p/${slug}/${token}/`);
    if (!relPath) {
      return c.json({ error: 'Not found' }, 404);
    }
    return await serveFile(slug, relPath, { token, inspect: hasInspectFlag(c) });
  });

  app.post('/p/:slug/:token/__auth', async (c) => {
    const slug = c.req.param('slug');
    const token = c.req.param('token');
    if (!checkToken(slug, token)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    let authState: { protected: boolean; authHash?: string };
    let title: string;
    try {
      authState = await prototypeManager.getAuthState(slug);
      title = (await prototypeManager.get(slug)).title;
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    let pin = '';
    let bodyInspect = false;
    try {
      const body = await c.req.parseBody();
      if (typeof body.pin === 'string') {
        pin = body.pin;
      }
      if (body.inspect === '1') {
        bodyInspect = true;
      }
    } catch {
      pin = '';
    }
    const inspect = hasInspectFlag(c) || bodyInspect;
    const redirectQuery = inspect ? '?inspect=1' : '';
    if (!authState.protected) {
      return new Response(null, {
        status: 303,
        headers: { Location: `/p/${slug}/${token}/${redirectQuery}` },
      });
    }
    const rateKey = rateKeyFor(c, slug);
    if (isRateLimited(rateKey)) {
      return htmlResponse(
        renderPinPage(title, 'Demasiados intentos. Espera unos minutos.', inspect),
        429,
      );
    }
    let valid = false;
    try {
      valid = await prototypeManager.verifyPin(slug, pin);
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    if (!valid) {
      recordFailure(rateKey);
      return htmlResponse(renderPinPage(title, 'PIN incorrecto', inspect), 401);
    }
    attempts.delete(rateKey);
    const exp = Math.floor(Date.now() / 1000) + PIN_COOKIE_TTL_SECONDS;
    const value = signPinValue(slug, authState.authHash ?? '', exp);
    const cookie = buildPinCookie(slug, value, PIN_COOKIE_TTL_SECONDS, isSecureRequest(c));
    return new Response(null, {
      status: 303,
      headers: {
        Location: `/p/${slug}/${token}/${redirectQuery}`,
        'Set-Cookie': cookie,
      },
    });
  });

  app.post('/p/:slug/:token/__logout', async (c) => {
    const slug = c.req.param('slug');
    const token = c.req.param('token');
    if (!checkToken(slug, token)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    try {
      await prototypeManager.get(slug);
    } catch {
      return c.json({ error: 'Not found' }, 404);
    }
    const cookie = buildPinCookie(slug, '', 0, isSecureRequest(c));
    return new Response(null, {
      status: 303,
      headers: {
        Location: `/p/${slug}/${token}/`,
        'Set-Cookie': cookie,
      },
    });
  });

  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  return app;
}
