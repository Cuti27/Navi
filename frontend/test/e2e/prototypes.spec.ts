import { test, expect, type Page } from '@playwright/test';

interface PrototypeFixture {
  slug: string;
  title: string;
  description: string;
  entryFile: string;
  fileCount: number;
  createdAt: string;
  updatedAt: string;
  previewUrl: string;
  previewExpiresAt: string;
  protected?: boolean;
  sessionId?: string;
}

function buildPrototype(overrides: Partial<PrototypeFixture> = {}): PrototypeFixture {
  const now = new Date().toISOString();
  return {
    slug: 'demo',
    title: 'Panel de sensores',
    description: 'Prototipo móvil para revisar sensores del homelab',
    entryFile: 'index.html',
    fileCount: 3,
    createdAt: now,
    updatedAt: now,
    previewUrl: 'http://localhost:3002/p/demo/token-1/',
    previewExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    protected: false,
    sessionId: 'session-demo',
    ...overrides,
  };
}

async function mockNaviApi(page: Page) {
  const prototypes = [buildPrototype()];

  await page.context().route('http://localhost:3002/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>Preview</body></html>',
    });
  });

  await page.route('**/api/v1/sessions**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path.endsWith('/sessions')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
      return;
    }

    if (method === 'POST' && path.endsWith('/sessions')) {
      let title = 'Nueva conversación';
      try {
        const body: unknown = request.postDataJSON();
        if (body && typeof body === 'object' && 'title' in body && typeof body.title === 'string') {
          title = body.title;
        }
      } catch {
        // Keep the default title when the body is not JSON.
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'edit-session-1',
          title,
          contextSummary: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      });
      return;
    }

    if (method === 'GET' && /\/sessions\/[^/]+$/.test(path)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: 'session-demo',
            title: 'Prototipo: Panel de sensores',
            contextSummary: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          messages: [],
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  await page.route('**/api/v1/chat/approvals**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  await page.route('**/api/v1/prototypes**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path.endsWith('/prototypes')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(prototypes),
      });
      return;
    }

    if (method === 'POST' && path.endsWith('/session')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessionId: 'session-demo', created: false }),
      });
      return;
    }

    if (method === 'POST' && path.endsWith('/preview-token')) {
      const slug = decodeURIComponent(path.split('/').at(-2) ?? '');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          previewUrl: `http://localhost:3002/p/${slug}/fresh-token/`,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        }),
      });
      return;
    }

    if (method === 'POST' && path.endsWith('/promote')) {
      const slug = decodeURIComponent(path.split('/').at(-2) ?? '');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          slug,
          projectPath: `projects/${slug}`,
          promotedAt: new Date().toISOString(),
        }),
      });
      return;
    }

    if (method === 'PUT' && path.endsWith('/pin')) {
      const slug = decodeURIComponent(path.split('/').at(-2) ?? '');
      const proto = prototypes.find((item) => item.slug === slug);
      const body: unknown = request.postDataJSON();
      const pin =
        body && typeof body === 'object' && 'pin' in body && typeof body.pin === 'string'
          ? body.pin
          : '';
      if (!/^[\S]{4,32}$/.test(pin)) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Invalid PIN' }),
        });
        return;
      }
      if (proto) proto.protected = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ slug, protected: true }),
      });
      return;
    }

    if (method === 'DELETE' && path.endsWith('/pin')) {
      const slug = decodeURIComponent(path.split('/').at(-2) ?? '');
      const proto = prototypes.find((item) => item.slug === slug);
      if (proto) proto.protected = false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ slug, protected: false }),
      });
      return;
    }

    if (method === 'GET' && path.endsWith('/download')) {
      const slug = decodeURIComponent(path.split('/').at(-2) ?? '');
      await route.fulfill({
        status: 200,
        contentType: 'application/zip',
        headers: {
          'Content-Disposition': `attachment; filename="${slug}.zip"`,
        },
        body: Buffer.from('PK\x03\x04prototype-zip'),
      });
      return;
    }

    if (method === 'DELETE') {
      const slug = decodeURIComponent(path.split('/').at(-1) ?? '');
      const index = prototypes.findIndex((proto) => proto.slug === slug);
      if (index >= 0) prototypes.splice(index, 1);
      await route.fulfill({ status: 204 });
      return;
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
}

async function authenticate(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('navi-token', 'test-token');
  });
}

async function expectNoHorizontalScroll(page: Page) {
  const metrics = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth);
  expect(metrics.bodyWidth).toBeLessThanOrEqual(metrics.viewportWidth);
}

async function runPrototypeFlows(page: Page) {
  await expect(page.getByTestId('prototype-card-demo')).toBeVisible();
  await expect(page.getByText('Panel de sensores')).toBeVisible();
  await expect(page.getByText('3 archivos')).toBeVisible();

  const link = page.getByTestId('preview-link');
  await expect(link).toHaveAttribute('href', 'http://localhost:3002/p/demo/token-1/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  await page.getByRole('button', { name: 'Promover' }).click();
  await expect(page.getByTestId('confirm-promote')).toBeVisible();
  await page.getByTestId('confirm-promote').getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('projects/demo')).toBeVisible();

  await page.getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByTestId('confirm-delete')).toBeVisible();
  await page.getByTestId('confirm-delete').getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByTestId('prototype-card-demo')).toHaveCount(0);
  await expect(page.getByText('Pide un prototipo en el chat y aparecerá aquí')).toBeVisible();
}

async function runPrototypeV2Flows(page: Page) {
  await expect(page.getByTestId('prototype-card-demo')).toBeVisible();
  await expect(page.getByTestId('prototype-pin-badge')).toHaveCount(0);
  await expect(page.getByTestId('prototype-session-link')).toHaveAttribute(
    'href',
    '/chat/session-demo',
  );

  const popupPromise = page.waitForEvent('popup');
  await page.getByTestId('open-inspect-button').click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL('http://localhost:3002/p/demo/fresh-token/?inspect=1');
  await popup.close();
  await expectNoHorizontalScroll(page);

  await page.getByTestId('pin-button').click();
  await expect(page.getByTestId('pin-panel')).toBeVisible();
  const pinInput = page.getByTestId('pin-input');
  await expect(pinInput).toHaveAttribute('type', 'password');
  await expect(pinInput).toHaveAttribute('inputmode', 'numeric');
  await expect(pinInput).toHaveAttribute('placeholder', 'PIN (4-32 caracteres sin espacios)');
  await expectNoHorizontalScroll(page);

  await pinInput.fill('12');
  await page.getByTestId('pin-save-button').click();
  await expect(page.getByTestId('pin-error')).toBeVisible();
  await expect(page.getByTestId('pin-panel')).toBeVisible();
  await expect(page.getByTestId('prototype-pin-badge')).toHaveCount(0);

  await pinInput.fill('1234');
  await page.getByTestId('pin-save-button').click();
  await expect(page.getByText('PIN de acceso activado')).toBeVisible();
  await expect(page.getByTestId('pin-panel')).toHaveCount(0);
  await expect(page.getByTestId('prototype-pin-badge')).toBeVisible();
  await expect(page.getByTestId('prototype-pin-badge')).toContainText('PROTEGIDO');

  await page.getByTestId('pin-button').click();
  await expect(page.getByTestId('pin-panel')).toBeVisible();
  await expect(page.getByTestId('pin-clear-button')).toBeVisible();
  await page.getByTestId('pin-clear-button').click();
  await expect(page.getByText('PIN de acceso eliminado')).toBeVisible();
  await expect(page.getByTestId('pin-panel')).toHaveCount(0);
  await expect(page.getByTestId('prototype-pin-badge')).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('download-zip-button').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('demo.zip');

  await page.getByTestId('edit-with-navi-button').click();
  await expect(page).toHaveURL(/\/chat\/session-demo\?draft=/);
  const url = new URL(page.url());
  expect(url.searchParams.get('draft')).toBe(
    'Quiero modificar el prototipo "demo" (Panel de sensores). Lee primero sus archivos y dime qué cambios aplicamos: ',
  );
}

test.describe('prototypes page (desktop)', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      { name: 'navi-token', value: 'test-token', domain: 'localhost', path: '/' },
    ]);
    await authenticate(page);
    await mockNaviApi(page);
  });

  test('navigates from home and runs preview link, promote and delete flows', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Prototipos' }).click();

    await expect(page).toHaveURL(/\/prototypes$/);
    await expect(page.getByRole('heading', { name: 'Prototipos' })).toBeVisible();
    await runPrototypeFlows(page);
  });

  test('manages PIN, downloads ZIP and opens Editar con Navi', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Prototipos' }).click();

    await expect(page).toHaveURL(/\/prototypes$/);
    await expect(page.getByRole('heading', { name: 'Prototipos' })).toBeVisible();
    await runPrototypeV2Flows(page);
  });
});

test.describe('prototypes page (mobile 390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      { name: 'navi-token', value: 'test-token', domain: 'localhost', path: '/' },
    ]);
    await authenticate(page);
    await mockNaviApi(page);
  });

  test('renders without horizontal scroll and runs preview link, promote and delete flows', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Prototipos' }).click();

    await expect(page).toHaveURL(/\/prototypes$/);
    await expect(page.getByRole('heading', { name: 'Prototipos' })).toBeVisible();
    await expect(page.getByTestId('prototype-card-demo')).toBeVisible();

    await expectNoHorizontalScroll(page);

    await runPrototypeFlows(page);
  });

  test('runs PIN, ZIP and Editar con Navi flows without horizontal scroll', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Prototipos' }).click();

    await expect(page).toHaveURL(/\/prototypes$/);
    await expect(page.getByRole('heading', { name: 'Prototipos' })).toBeVisible();
    await expect(page.getByTestId('prototype-card-demo')).toBeVisible();
    await expectNoHorizontalScroll(page);

    await runPrototypeV2Flows(page);
  });
});
