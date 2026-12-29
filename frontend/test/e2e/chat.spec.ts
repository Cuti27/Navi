import { test, expect } from '@playwright/test';

const SESSION_ID = '00000000-0000-0000-0000-000000000001';

test.describe('chat page', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      { name: 'navi-token', value: 'test-token', domain: 'localhost', path: '/' },
    ]);
    await page.addInitScript(() => {
      localStorage.setItem('navi-token', 'test-token');
    });

    await page.route('**/api/v1/sessions/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            id: SESSION_ID,
            title: 'Chat E2E',
            contextSummary: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          messages: [],
        }),
      });
    });

    await page.route('**/api/v1/providers/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          assistant: { provider: 'openai', model: 'gpt', baseUrl: null },
          coder: { provider: 'openai', model: 'gpt', baseUrl: null, inherited: true },
          fallback: null,
          supportedProviders: ['openai'],
          stt: { provider: 'local', enabled: true, model: null, acceptsRawAudio: false },
          ntfy: { enabled: false, url: null, topic: null },
        }),
      });
    });
  });

  test('renders chat page with title and textarea', async ({ page }) => {
    await page.goto(`/chat/${SESSION_ID}`);
    await expect(page.locator('h1')).toContainText('Chat E2E');
    await expect(page.getByPlaceholder('Escribe un mensaje...')).toBeVisible();
  });

  test('sends message and streams response', async ({ page }) => {
    await page.route('**/api/v1/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: [
          'data: "Hola, soy Navi"\n\n',
          'event: tool-approval-request\n',
          'data: {"approvalId":"a1","toolName":"test_tool","description":"¿Ejecutamos?"}\n\n',
          'event: done\n',
          'data: {"reason":"awaiting-approval","pendingCount":1}\n\n',
        ].join(''),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const textarea = page.getByPlaceholder('Escribe un mensaje...');
    await expect(textarea).toBeVisible();
    await textarea.fill('Hola');
    await textarea.press('Enter');

    await expect(page.getByText('soy Navi')).toBeVisible({ timeout: 8000 });
  });

  test('shows error message from SSE error event', async ({ page }) => {
    await page.route('**/api/v1/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: [
          'event: status\ndata: {"type":"status","phase":"thinking","message":"Pensando..."}\n\n',
          'event: error\ndata: {"type":"error","message":"El proveedor falló al responder"}\n\n',
          'event: done\ndata: {"reason":"error","pendingCount":0}\n\n',
        ].join(''),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const textarea = page.getByPlaceholder('Escribe un mensaje...');
    await expect(textarea).toBeVisible();
    await textarea.fill('Hola');
    await textarea.press('Enter');

    await expect(page.getByText('El proveedor falló al responder')).toBeVisible({ timeout: 8000 });
  });

  test('stops an active response with the stop button', async ({ page }) => {
    let cancelCalled = false;
    await page.route('**/api/v1/chat', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: 'data: "Respuesta lenta"\n\nevent: done\ndata: {"reason":"complete"}\n\n',
      });
    });
    await page.route(`**/api/v1/chat/${SESSION_ID}/cancel`, async (route) => {
      cancelCalled = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ cancelled: true }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const textarea = page.getByPlaceholder('Escribe un mensaje...');
    await textarea.fill('Hola');
    await textarea.press('Enter');

    const stopButton = page.getByTestId('stop-button');
    await expect(stopButton).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('send-button')).toHaveCount(0);

    await stopButton.click();

    await expect(page.getByTestId('send-button')).toBeVisible({ timeout: 5000 });
    await expect.poll(() => cancelCalled).toBe(true);
  });

  test('attaches an image, uploads it and sends attachmentIds', async ({ page }) => {
    const uploaded = {
      id: '11111111-1111-1111-1111-111111111111',
      mediaType: 'image/png',
      fileName: 'pixel.png',
      size: 68,
      url: '/api/v1/files/11111111-1111-1111-1111-111111111111',
    };
    let uploadCalled = false;
    let chatBody: Record<string, unknown> | null = null;

    await page.route('**/api/v1/files', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      uploadCalled = true;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(uploaded),
      });
    });
    await page.route('**/api/v1/chat', async (route) => {
      chatBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: 'data: "Imagen recibida"\n\nevent: done\ndata: {"reason":"complete"}\n\n',
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await page.getByTestId('image-file-input').setInputFiles({
      name: 'pixel.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await expect(page.getByTestId('pending-image-preview')).toHaveCount(1);

    await page.getByPlaceholder('Escribe un mensaje...').fill('Mira esta imagen');
    await page.getByTestId('send-button').click();

    await expect(page.getByText('Imagen recibida')).toBeVisible({ timeout: 8000 });
    await expect.poll(() => uploadCalled).toBe(true);
    expect(chatBody).toMatchObject({
      sessionId: SESSION_ID,
      message: 'Mira esta imagen',
      attachmentIds: [uploaded.id],
    });
  });
});
