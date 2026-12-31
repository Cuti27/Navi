import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrototypeManager } from '../../prototypes/prototype-manager.js';
import { PreviewTokenService } from '../preview-token.js';
import { buildPreviewContentSecurityPolicy, createPreviewApp } from '../preview-server.js';

function directive(csp: string, name: string): string {
  const match = csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `));
  return match ?? '';
}

describe('preview server', () => {
  let workspacesDir: string;
  let manager: PrototypeManager;
  let tokenService: PreviewTokenService;
  let app: ReturnType<typeof createPreviewApp>;
  const originalAllowCdns = process.env.PREVIEW_ALLOW_CDNS;

  beforeEach(async () => {
    delete process.env.PREVIEW_ALLOW_CDNS;
    workspacesDir = mkdtempSync(path.join(tmpdir(), 'navi-preview-'));
    manager = new PrototypeManager({ workspacesDir });
    tokenService = new PreviewTokenService({
      secret: 'preview-test-secret',
      publicUrl: 'https://preview.test',
    });
    app = createPreviewApp({ prototypeManager: manager, tokenService });

    await manager.create({ slug: 'demo-app', title: 'Demo' });
    await manager.writeFiles('demo-app', [
      {
        path: 'index.html',
        content:
          '<!doctype html><link rel="stylesheet" href="./styles.css"><script src="./app.js"></script><h1>Demo</h1>',
      },
      { path: 'styles.css', content: 'body { color: red; }' },
      { path: 'app.js', content: 'console.log("demo")' },
      { path: 'logo.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    ]);
  });

  afterEach(() => {
    rmSync(workspacesDir, { recursive: true, force: true });
    if (originalAllowCdns === undefined) {
      delete process.env.PREVIEW_ALLOW_CDNS;
    } else {
      process.env.PREVIEW_ALLOW_CDNS = originalAllowCdns;
    }
  });

  function tokenFor(slug = 'demo-app'): string {
    return tokenService.sign(slug).token;
  }

  it('responds to /health', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('redirects the token root to the trailing-slash URL only with a valid token', async () => {
    const token = tokenFor();
    const ok = await app.request(`/p/demo-app/${token}`);
    expect(ok.status).toBe(302);
    expect(ok.headers.get('Location')).toBe(`/p/demo-app/${token}/`);

    const bad = await app.request('/p/demo-app/invalid.token');
    expect(bad.status).toBe(403);
  });

  it('serves the entry file and assets with correct MIME types and security headers', async () => {
    const token = tokenFor();

    const html = await app.request(`/p/demo-app/${token}/`);
    expect(html.status).toBe(200);
    expect(html.headers.get('Content-Type')).toContain('text/html');
    expect(await html.text()).toContain('<h1>Demo</h1>');
    const csp = html.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain('https://cdn.jsdelivr.net');
    expect(csp).toContain('https://unpkg.com');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(html.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(html.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(html.headers.get('X-Frame-Options')).toBe('DENY');
    expect(html.headers.get('Cache-Control')).toBe('no-store');

    const css = await app.request(`/p/demo-app/${token}/styles.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('Content-Type')).toContain('text/css');
    expect(await css.text()).toBe('body { color: red; }');

    const js = await app.request(`/p/demo-app/${token}/app.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get('Content-Type')).toContain('text/javascript');
    expect(await js.text()).toBe('console.log("demo")');

    const svg = await app.request(`/p/demo-app/${token}/logo.svg`);
    expect(svg.status).toBe(200);
    expect(svg.headers.get('Content-Type')).toBe('image/svg+xml');
  });

  it('rejects missing, altered, mismatched and expired tokens with 403', async () => {
    const token = tokenFor();
    const [payload, signature] = token.split('.');
    const altered = `${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

    expect((await app.request(`/p/demo-app/${altered}/`)).status).toBe(403);
    expect((await app.request(`/p/demo-app/${token}/styles.css`)).status).toBe(200);

    await manager.create({ slug: 'other-app', title: 'Other' });
    expect((await app.request(`/p/other-app/${token}/`)).status).toBe(403);

    const expired = tokenService.sign('demo-app', -1).token;
    expect((await app.request(`/p/demo-app/${expired}/`)).status).toBe(403);

    expect([403, 404]).toContain((await app.request('/p/demo-app//')).status);
  });

  it('blocks traversal and dotfiles', async () => {
    const token = tokenFor();
    for (const rel of [
      '%2e%2e/secret.txt',
      '..%2fsecret.txt',
      '%2e%2e%2fsecret.txt',
      '.prototype.json',
      '.env',
      'sub/.hidden',
      'file%00.txt',
    ]) {
      const res = await app.request(`/p/demo-app/${token}/${rel}`);
      expect([403, 404]).toContain(res.status);
    }
  });

  it('returns 404 once the prototype is deleted', async () => {
    const token = tokenFor();
    await manager.delete('demo-app');

    const entry = await app.request(`/p/demo-app/${token}/`);
    expect(entry.status).toBe(404);
    const asset = await app.request(`/p/demo-app/${token}/styles.css`);
    expect(asset.status).toBe(404);
    const redirect = await app.request(`/p/demo-app/${token}`);
    expect([403, 404]).toContain(redirect.status);
  });

  it('returns a uniform 404 for unknown routes without listing directories', async () => {
    const res = await app.request('/p/demo-app');
    expect(res.status).toBe(404);
    const res2 = await app.request('/anything-else');
    expect(res2.status).toBe(404);
    expect(await res2.json()).toEqual({ error: 'Not found' });
  });

  it('builds a hybrid CSP by default that allows public CDNs and workers but blocks LAN/self in connect-src', () => {
    const csp = buildPreviewContentSecurityPolicy();
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("child-src 'self' blob:");
    expect(csp).toContain('https://cdn.jsdelivr.net');
    expect(csp).toContain('https://unpkg.com');
    expect(csp).toContain('https://tessdata.projectnaptha.com');
    expect(directive(csp, 'script-src')).toContain('https://cdn.jsdelivr.net');
    expect(directive(csp, 'style-src')).toContain('https://unpkg.com');
    expect(directive(csp, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive(csp, 'form-action')).toBe("form-action 'self'");

    const connectSrc = directive(csp, 'connect-src');
    expect(connectSrc).toContain('https://cdn.jsdelivr.net');
    expect(connectSrc).toContain('https://unpkg.com');
    expect(connectSrc).toContain('https://tessdata.projectnaptha.com');
    expect(connectSrc).not.toContain("'self'");
    expect(connectSrc).not.toContain('*');
    expect(connectSrc).not.toContain('http:');
    expect(connectSrc).not.toContain('localhost');
    expect(connectSrc).not.toContain('127.0.0.1');
    expect(connectSrc).not.toContain('internal.example');
  });

  it('uses strict CSP when allowCdns is false or PREVIEW_ALLOW_CDNS=false', async () => {
    const strict = buildPreviewContentSecurityPolicy(false);
    expect(directive(strict, 'connect-src')).toBe("connect-src 'none'");
    expect(directive(strict, 'script-src')).not.toContain('https://cdn.jsdelivr.net');
    expect(directive(strict, 'style-src')).not.toContain('https://unpkg.com');

    process.env.PREVIEW_ALLOW_CDNS = 'false';
    const envStrict = buildPreviewContentSecurityPolicy();
    expect(directive(envStrict, 'connect-src')).toBe("connect-src 'none'");

    const strictApp = createPreviewApp({ prototypeManager: manager, tokenService });
    const token = tokenFor();
    const html = await strictApp.request(`/p/demo-app/${token}/`);
    const csp = html.headers.get('Content-Security-Policy') ?? '';
    expect(directive(csp, 'connect-src')).toBe("connect-src 'none'");
    expect(directive(csp, 'script-src')).not.toContain('https://cdn.jsdelivr.net');

    const explicitStrictApp = createPreviewApp({
      prototypeManager: manager,
      tokenService,
      allowCdns: false,
    });
    const explicit = await explicitStrictApp.request(`/p/demo-app/${token}/`);
    expect(directive(explicit.headers.get('Content-Security-Policy') ?? '', 'connect-src')).toBe(
      "connect-src 'none'",
    );
  });

  async function login(slug: string, pin: string, ip?: string): Promise<string> {
    const token = tokenFor(slug);
    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (ip) headers['x-forwarded-for'] = ip;
    const res = await app.request(`/p/${slug}/${token}/__auth`, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ pin }).toString(),
    });
    expect(res.status).toBe(303);
    const setCookie = res.headers.get('Set-Cookie') ?? '';
    return setCookie.split(';')[0];
  }

  it('prompts for PIN on protected prototypes, escapes the title and protects assets', async () => {
    await manager.create({ slug: 'xss-app', title: '<script>alert("x")</script> Demo' });
    await manager.writeFiles('xss-app', [
      { path: 'index.html', content: '<h1>Protected</h1>' },
      { path: 'app.js', content: 'console.log("protected")' },
    ]);
    await manager.setPin('xss-app', '2468');
    const token = tokenFor('xss-app');

    const html = await app.request(`/p/xss-app/${token}/`);
    expect(html.status).toBe(401);
    expect(html.headers.get('Content-Type')).toContain('text/html');
    const body = await html.text();
    expect(body).toContain('Acceso protegido con PIN');
    expect(body).toContain('action="./__auth"');
    expect(body).toContain('method="POST"');
    expect(body).toContain('name="pin"');
    expect(body).toContain('autocomplete="one-time-code"');
    expect(body).toContain('required');
    expect(body).toContain('autofocus');
    expect(body).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Demo');
    expect(body).not.toContain('<script>alert');
    const csp = html.headers.get('Content-Security-Policy') ?? '';
    expect(directive(csp, 'form-action')).toBe("form-action 'self'");
    expect(html.headers.get('X-Frame-Options')).toBe('DENY');
    expect(html.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(html.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(html.headers.get('Cache-Control')).toBe('no-store');

    const asset = await app.request(`/p/xss-app/${token}/app.js`);
    expect(asset.status).toBe(401);
    expect(await asset.json()).toEqual({ error: 'PIN required' });
    expect(asset.headers.get('Cache-Control')).toBe('no-store');
  });

  it('returns 401 with PIN incorrecto for a wrong PIN', async () => {
    await manager.setPin('demo-app', '2468');
    const token = tokenFor();
    const res = await app.request(`/p/demo-app/${token}/__auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=0000',
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(await res.text()).toContain('PIN incorrecto');
  });

  it('sets an HttpOnly signed cookie on valid PIN and unlocks entry and assets', async () => {
    await manager.setPin('demo-app', '2468');
    const token = tokenFor();
    const res = await app.request(`/p/demo-app/${token}/__auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ pin: '2468' }).toString(),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`/p/demo-app/${token}/`);
    const setCookie = res.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('navi_pauth_demo-app=');
    expect(setCookie).toContain('Path=/p/demo-app/');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Max-Age=43200');
    const cookie = setCookie.split(';')[0];

    const html = await app.request(`/p/demo-app/${token}/`, {
      headers: { Cookie: cookie },
    });
    expect(html.status).toBe(200);
    expect(await html.text()).toContain('<h1>Demo</h1>');

    const asset = await app.request(`/p/demo-app/${token}/app.js`, {
      headers: { Cookie: cookie },
    });
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe('console.log("demo")');
  });

  it('invalidates previous cookies when the PIN changes', async () => {
    await manager.setPin('demo-app', '2468');
    const cookie = await login('demo-app', '2468');
    const token = tokenFor();
    expect(
      (await app.request(`/p/demo-app/${token}/`, { headers: { Cookie: cookie } })).status,
    ).toBe(200);

    await manager.setPin('demo-app', '13579');
    const afterChange = await app.request(`/p/demo-app/${token}/`, {
      headers: { Cookie: cookie },
    });
    expect(afterChange.status).toBe(401);
    expect(await afterChange.text()).toContain('Acceso protegido con PIN');
  });

  it('rate-limits after 10 failed attempts from the same IP', async () => {
    await manager.setPin('demo-app', '2468');
    const token = tokenFor();
    const ip = '203.0.113.5';
    for (let attempt = 0; attempt < 10; attempt++) {
      const res = await app.request(`/p/demo-app/${token}/__auth`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'x-forwarded-for': ip,
        },
        body: 'pin=0000',
      });
      expect(res.status).toBe(401);
    }
    const limited = await app.request(`/p/demo-app/${token}/__auth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-forwarded-for': ip,
      },
      body: 'pin=2468',
    });
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain('Demasiados intentos. Espera unos minutos.');
    expect(limited.headers.get('Cache-Control')).toBe('no-store');
    expect(directive(limited.headers.get('Content-Security-Policy') ?? '', 'form-action')).toBe(
      "form-action 'self'",
    );
  });

  it('logs out by expiring the cookie', async () => {
    await manager.setPin('demo-app', '2468');
    const cookie = await login('demo-app', '2468');
    const token = tokenFor();
    const res = await app.request(`/p/demo-app/${token}/__logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`/p/demo-app/${token}/`);
    const setCookie = res.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('navi_pauth_demo-app=;');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie).toContain('HttpOnly');
  });

  it('serves the inspect script only with a valid token and unlocked PIN', async () => {
    const token = tokenFor();
    const ok = await app.request(`/p/demo-app/${token}/__navi_inspect.js`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8');
    const body = await ok.text();
    expect(body).toContain('data-navi-inspect-ui');
    expect(body).not.toContain('localStorage');
    expect(ok.headers.get('Cache-Control')).toBe('no-store');

    const bad = await app.request('/p/demo-app/invalid.token/__navi_inspect.js');
    expect(bad.status).toBe(403);

    await manager.setPin('demo-app', '2468');
    const locked = await app.request(`/p/demo-app/${token}/__navi_inspect.js`);
    expect(locked.status).toBe(401);
    expect(await locked.json()).toEqual({ error: 'PIN required' });

    const cookie = await login('demo-app', '2468');
    const unlocked = await app.request(`/p/demo-app/${token}/__navi_inspect.js`, {
      headers: { Cookie: cookie },
    });
    expect(unlocked.status).toBe(200);
    expect(await unlocked.text()).toContain('data-navi-inspect-ui');
  });

  it('serves HTML byte-for-byte without inspect=1 and injects the script with inspect=1', async () => {
    await manager.writeFiles('demo-app', [
      {
        path: 'index.html',
        content: '<!doctype html><html><body><h1>Demo</h1></body></html>',
      },
      { path: 'page.html', content: '<html><body><p>Sub</p></body></html>' },
    ]);
    const token = tokenFor();
    const inspectApp = createPreviewApp({
      prototypeManager: manager,
      tokenService,
      naviPublicUrl: 'https://navi.example.com/',
    });

    const plain = await inspectApp.request(`/p/demo-app/${token}/`);
    expect(plain.status).toBe(200);
    const plainBody = await plain.text();
    expect(plainBody).toBe('<!doctype html><html><body><h1>Demo</h1></body></html>');
    expect(plain.headers.get('Content-Length')).toBe(String(Buffer.byteLength(plainBody, 'utf8')));
    expect(plainBody).not.toContain('__navi_inspect.js');

    const inspected = await inspectApp.request(`/p/demo-app/${token}/?inspect=1`);
    expect(inspected.status).toBe(200);
    const inspectedBody = await inspected.text();
    const expectedTag =
      `<script src="/p/demo-app/${token}/__navi_inspect.js" defer ` +
      `data-slug="demo-app" data-navi-url="https://navi.example.com/"></script>`;
    expect(inspectedBody).toBe(
      `<!doctype html><html><body><h1>Demo</h1>${expectedTag}</body></html>`,
    );
    expect(inspected.headers.get('Content-Length')).toBe(
      String(Buffer.byteLength(inspectedBody, 'utf8')),
    );
    expect(inspected.headers.get('Content-Security-Policy')).toContain("script-src 'self'");
    expect(inspected.headers.get('Cache-Control')).toBe('no-store');

    const page = await inspectApp.request(`/p/demo-app/${token}/page.html?inspect=1`);
    expect(await page.text()).toContain('__navi_inspect.js');
    const css = await inspectApp.request(`/p/demo-app/${token}/styles.css?inspect=1&x=1`);
    expect(await css.text()).toBe('body { color: red; }');

    await manager.writeFiles('demo-app', [{ path: 'fragment.html', content: '<h1>Fragment</h1>' }]);
    const fragment = await inspectApp.request(`/p/demo-app/${token}/fragment.html?inspect=1`);
    const fragmentBody = await fragment.text();
    expect(fragmentBody.endsWith('</script>')).toBe(true);
    expect(fragmentBody).toContain('__navi_inspect.js');
  });

  it('rejects non-http naviPublicUrl and omits it from the injected tag', async () => {
    const token = tokenFor();
    const unsafeApp = createPreviewApp({
      prototypeManager: manager,
      tokenService,
      naviPublicUrl: 'javascript:alert(1)',
    });
    const res = await unsafeApp.request(`/p/demo-app/${token}/?inspect=1`);
    const html = await res.text();
    expect(html).toContain('data-navi-url=""');
    expect(html).not.toContain('javascript:');
  });

  it('preserves only inspect=1 on root redirects and PIN auth redirects', async () => {
    const token = tokenFor();

    const rootPlain = await app.request(`/p/demo-app/${token}?foo=bar`);
    expect(rootPlain.status).toBe(302);
    expect(rootPlain.headers.get('Location')).toBe(`/p/demo-app/${token}/`);

    const rootInspect = await app.request(`/p/demo-app/${token}?inspect=1&next=evil`);
    expect(rootInspect.status).toBe(302);
    expect(rootInspect.headers.get('Location')).toBe(`/p/demo-app/${token}/?inspect=1`);

    const otherFlag = await app.request(`/p/demo-app/${token}?inspect=0`);
    expect(otherFlag.headers.get('Location')).toBe(`/p/demo-app/${token}/`);

    await manager.setPin('demo-app', '2468');

    const pinPage = await app.request(`/p/demo-app/${token}/?inspect=1&evil=1`);
    expect(pinPage.status).toBe(401);
    const pinHtml = await pinPage.text();
    expect(pinHtml).toContain('<input type="hidden" name="inspect" value="1">');

    const authPlain = await app.request(`/p/demo-app/${token}/__auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=2468&next=https://evil.example',
    });
    expect(authPlain.status).toBe(303);
    expect(authPlain.headers.get('Location')).toBe(`/p/demo-app/${token}/`);

    const authInspect = await app.request(`/p/demo-app/${token}/__auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=2468&inspect=1&next=https://evil.example',
    });
    expect(authInspect.status).toBe(303);
    expect(authInspect.headers.get('Location')).toBe(`/p/demo-app/${token}/?inspect=1`);

    const authInspectQuery = await app.request(`/p/demo-app/${token}/__auth?inspect=1&x=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=2468',
    });
    expect(authInspectQuery.status).toBe(303);
    expect(authInspectQuery.headers.get('Location')).toBe(`/p/demo-app/${token}/?inspect=1`);

    const wrongPin = await app.request(`/p/demo-app/${token}/__auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=0000&inspect=1',
    });
    expect(wrongPin.status).toBe(401);
    expect(await wrongPin.text()).toContain('name="inspect" value="1"');
  });
});
