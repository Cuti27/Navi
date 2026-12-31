import { test, expect, type Page } from '@playwright/test';

const SESSION_ID = '00000000-0000-0000-0000-000000000001';

function baseSession(overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    id: SESSION_ID,
    title: 'Chat E2E',
    contextSummary: null,
    modelOverride: null,
    totalInputTokens: 10,
    totalOutputTokens: 20,
    branchParentSessionId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function mockChatSessionRoutes(page: Page) {
  await page.route('**/api/v1/sessions/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const prefix = `/api/v1/sessions/${SESSION_ID}`;
    const rest = path.startsWith(prefix) ? path.slice(prefix.length) : '';

    if (method === 'GET' && rest === '') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ session: baseSession(), messages: [] }),
      });
      return;
    }

    if (method === 'PATCH' && rest === '') {
      const body = route.request().postDataJSON() as { modelOverride?: string | null };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(baseSession({ modelOverride: body.modelOverride ?? null })),
      });
      return;
    }

    if (method === 'POST' && rest === '/mark-read') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessionId: SESSION_ID, lastReadAt: new Date().toISOString() }),
      });
      return;
    }

    if (method === 'GET' && rest === '/questions') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
      return;
    }

    if (method === 'GET' && rest === '/artifacts') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessionId: SESSION_ID, files: [], prototypes: [] }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(baseSession()),
    });
  });

  await page.route('**/api/v1/skills', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ skills: [], count: 0 }),
    });
  });
}

test.describe('chat page', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      { name: 'navi-token', value: 'test-token', domain: 'localhost', path: '/' },
    ]);
    await page.addInitScript(() => {
      localStorage.setItem('navi-token', 'test-token');
    });

    await mockChatSessionRoutes(page);

    await page.route('**/api/v1/providers/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          assistant: { provider: 'openai', model: 'gpt', baseUrl: null },
          coder: { provider: 'openai', model: 'gpt', baseUrl: null, inherited: true },
          fallback: null,
          supportedProviders: ['openai'],
          selectableModels: [
            { id: 'alt-model', provider: 'openai', model: 'alt', label: 'Modelo Alterno' },
          ],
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

  test('queues and redirects messages while a response is streaming', async ({ page }) => {
    let queueBody: Record<string, unknown> | null = null;
    let redirectBody: Record<string, unknown> | null = null;

    await page.route('**/api/v1/chat', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: 'data: "Respuesta lenta"\n\nevent: done\ndata: {"reason":"complete"}\n\n',
      });
    });
    await page.route(`**/api/v1/chat/${SESSION_ID}/cancel`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ cancelled: true }),
      });
    });
    await page.route(`**/api/v1/chat/${SESSION_ID}/queue`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      queueBody = route.request().postDataJSON();
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          item: {
            id: 'queue-1',
            message: String(queueBody?.message ?? ''),
            attachmentIds: [],
            enqueuedAt: new Date().toISOString(),
          },
          count: 1,
        }),
      });
    });
    await page.route(`**/api/v1/chat/${SESSION_ID}/redirect`, async (route) => {
      redirectBody = route.request().postDataJSON();
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          item: {
            id: 'queue-2',
            message: String(redirectBody?.message ?? ''),
            attachmentIds: [],
            enqueuedAt: new Date().toISOString(),
          },
        }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const textarea = page.getByPlaceholder('Escribe un mensaje...');
    await textarea.fill('Hola');
    await textarea.press('Enter');

    await expect(page.getByTestId('stop-button')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('queue-button')).toBeVisible();
    await expect(page.getByTestId('redirect-button')).toBeVisible();
    await expect(textarea).toBeEnabled();

    await textarea.fill('Siguiente mensaje');
    await page.getByTestId('queue-button').click();
    await expect.poll(() => queueBody?.message).toBe('Siguiente mensaje');
    await expect(textarea).toHaveValue('');

    await textarea.fill('Nuevo rumbo');
    await page.getByTestId('redirect-button').click();
    await expect.poll(() => redirectBody?.message).toBe('Nuevo rumbo');
    await expect(textarea).toHaveValue('');

    await page.getByTestId('stop-button').click();
    await expect(page.getByTestId('send-button')).toBeVisible({ timeout: 5000 });
  });

  test('renders the queue bar from SSE events and allows removing or clearing items', async ({
    page,
  }) => {
    let removedUrl = '';
    let cleared = false;
    const queueItems = [
      {
        id: 'q-1',
        message: 'Primer pendiente',
        attachmentIds: [],
        enqueuedAt: new Date().toISOString(),
      },
      {
        id: 'q-2',
        message: 'Segundo pendiente',
        attachmentIds: [],
        enqueuedAt: new Date().toISOString(),
      },
    ];

    await page.route('**/api/v1/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: [
          `event: queue-updated\ndata: ${JSON.stringify({ count: 2, items: queueItems })}\n\n`,
          'data: "Respuesta"\n\n',
          'event: done\ndata: {"reason":"complete"}\n\n',
        ].join(''),
      });
    });
    await page.route(`**/api/v1/chat/${SESSION_ID}/queue/**`, async (route) => {
      removedUrl = route.request().url();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ removed: true }),
      });
    });
    await page.route(`**/api/v1/chat/${SESSION_ID}/queue`, async (route) => {
      if (route.request().method() === 'DELETE') {
        cleared = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ cleared: 2 }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], count: 0 }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const textarea = page.getByPlaceholder('Escribe un mensaje...');
    await textarea.fill('Hola');
    await textarea.press('Enter');

    const queueBar = page.getByTestId('queue-bar');
    await expect(queueBar).toBeVisible({ timeout: 5000 });
    await expect(queueBar).toContainText('Primer pendiente');
    await expect(queueBar).toContainText('Segundo pendiente');

    await page.getByTestId('remove-queued-button').first().click();
    await expect.poll(() => removedUrl).toContain('/q-1');
    await expect(queueBar).not.toContainText('Primer pendiente');

    await page.getByTestId('clear-queue-button').click();
    await expect.poll(() => cleared).toBe(true);
    await expect(page.getByTestId('queue-bar')).toHaveCount(0);
  });

  test('changes the session model from the selector and shows tokens', async ({ page }) => {
    let patchBody: Record<string, unknown> | null = null;

    await page.route(`**/api/v1/sessions/${SESSION_ID}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        patchBody = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(baseSession({ modelOverride: patchBody?.modelOverride ?? null })),
        });
        return;
      }
      await route.continue();
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const selector = page.getByTestId('model-selector');
    await expect(selector).toBeVisible();
    await expect(selector.locator('option')).toHaveCount(2);
    await selector.selectOption('alt-model');
    await expect.poll(() => patchBody?.modelOverride).toBe('alt-model');

    await selector.selectOption('');
    await expect.poll(() => patchBody?.modelOverride).toBeNull();

    await expect(page.getByTestId('token-pill')).toContainText('30');
  });

  test('updates the token pill from usage SSE events', async ({ page }) => {
    await page.route('**/api/v1/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: [
          'event: usage\ndata: {"inputTokens":90,"outputTokens":30,"totalInputTokens":100,"totalOutputTokens":50,"modelId":"gpt"}\n\n',
          'data: "Listo"\n\n',
          'event: done\ndata: {"reason":"complete"}\n\n',
        ].join(''),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);
    await expect(page.getByTestId('token-pill')).toContainText('30');

    await page.getByPlaceholder('Escribe un mensaje...').fill('Hola');
    await page.getByPlaceholder('Escribe un mensaje...').press('Enter');

    await expect(page.getByTestId('token-pill')).toContainText('150', { timeout: 5000 });
  });

  test('answers an inline ask_user question card', async ({ page }) => {
    let answerBody: Record<string, unknown> | null = null;
    const question = {
      id: 'question-1',
      sessionId: SESSION_ID,
      title: '¿Qué estilo prefieres?',
      prompt: 'Elige una opción',
      options: [
        { id: 'opt-a', label: 'Minimalista' },
        { id: 'opt-b', label: 'Detallado' },
      ],
      recommendedOptionId: 'opt-a',
      allowFreeText: true,
      requiresTap: false,
      status: 'open',
      createdAt: new Date().toISOString(),
    };

    await page.route(`**/api/v1/sessions/${SESSION_ID}/questions**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([question]),
      });
    });
    await page.route('**/api/v1/questions/*/answer', async (route) => {
      answerBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          question: { ...question, status: 'answered', selectedOptionId: 'opt-a' },
          formattedReply: 'Minimalista',
          continued: false,
        }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    const card = page.getByTestId('question-card');
    await expect(card).toBeVisible({ timeout: 5000 });
    await expect(card).toContainText('¿Qué estilo prefieres?');
    await card.getByTestId('question-option').first().click();
    await card.getByTestId('question-answer-button').click();

    await expect.poll(() => answerBody?.selectedOptionId).toBe('opt-a');
    await expect(page.getByTestId('question-card')).toHaveCount(0);
  });

  test('autocompletes slash skills in the composer', async ({ page }) => {
    await page.route('**/api/v1/skills', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          skills: [
            {
              slug: 'review',
              name: 'Revisar código',
              description: 'Revisa los cambios locales',
              command: 'review',
              tags: ['code'],
            },
          ],
          count: 1,
        }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    const textarea = page.getByPlaceholder('Escribe un mensaje...');
    await textarea.fill('/rev');
    const menu = page.getByTestId('slash-menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    await expect(menu).toContainText('/review');
    await expect(menu).toContainText('Revisar código');

    await textarea.press('Enter');
    await expect(textarea).toHaveValue('/review ');
    await expect(page.getByTestId('slash-menu')).toHaveCount(0);
  });

  test('opens the artifacts drawer with prototypes and files', async ({ page }) => {
    const artifacts = {
      sessionId: SESSION_ID,
      files: [
        {
          id: 'file-1',
          sessionId: SESSION_ID,
          mediaType: 'image/png',
          fileName: 'captura.png',
          size: 2048,
          createdAt: new Date().toISOString(),
          url: '/api/v1/files/file-1',
        },
      ],
      prototypes: [
        {
          slug: 'panel-sensores',
          title: 'Panel de sensores',
          description: 'Demo',
          entryFile: 'index.html',
          fileCount: 3,
          protected: true,
          previewUrl: 'http://localhost:3002/p/panel-sensores/token-1/',
          previewExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          files: [{ path: 'index.html', size: 120 }],
        },
      ],
    };
    const fileContent = '<!doctype html>\n<h1>Panel de sensores</h1>';
    await page.route(`**/api/v1/sessions/${SESSION_ID}/artifacts`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(artifacts),
      });
    });
    await page.route('**/api/v1/prototypes/panel-sensores/file**', async (route) => {
      const requestUrl = new URL(route.request().url());
      const requestedPath = requestUrl.searchParams.get('path') ?? 'index.html';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          slug: 'panel-sensores',
          path: requestedPath,
          content: fileContent,
          size: fileContent.length,
          mediaType: 'text/html',
        }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await page.waitForTimeout(500);

    await page.getByTestId('artifacts-button').click();
    const drawer = page.getByTestId('artifacts-drawer');
    await expect(drawer).toBeVisible({ timeout: 5000 });
    await expect(drawer).toContainText('Panel de sensores');
    await expect(drawer).toContainText('panel-sensores');
    await expect(drawer).toContainText('PROTEGIDO');
    await expect(drawer).toContainText('captura.png');
    await expect(drawer).toContainText('Ficheros de código');

    await page.getByTestId('artifact-proto-file').first().click();
    const codeViewer = page.getByTestId('artifact-code-viewer');
    await expect(codeViewer).toBeVisible({ timeout: 5000 });
    await expect(codeViewer).toContainText('index.html');
    await expect(codeViewer).toContainText('Panel de sensores');

    await page.getByTestId('artifacts-close-button').click();
    await expect(page.getByTestId('artifacts-drawer')).toHaveCount(0);
  });

  test('has no horizontal overflow on mobile with drawer open', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const question = {
      id: 'question-mobile',
      sessionId: SESSION_ID,
      title: '¿Qué estilo prefieres para el panel?',
      prompt: 'Elige una de las opciones disponibles.',
      options: [
        { id: 'opt-a', label: 'Minimalista con tarjetas compactas' },
        { id: 'opt-b', label: 'Detallado con muchas métricas' },
      ],
      recommendedOptionId: 'opt-a',
      allowFreeText: true,
      requiresTap: false,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    await page.route(`**/api/v1/sessions/${SESSION_ID}/questions**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([question]),
      });
    });
    await page.route(`**/api/v1/sessions/${SESSION_ID}/artifacts`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: SESSION_ID,
          files: [
            {
              id: 'file-mobile',
              sessionId: SESSION_ID,
              mediaType: 'image/png',
              fileName: 'captura-movil.png',
              size: 4096,
              createdAt: new Date().toISOString(),
              url: '/api/v1/files/file-mobile',
            },
          ],
          prototypes: [
            {
              slug: 'panel-movil',
              title: 'Panel móvil',
              description: 'Demo',
              entryFile: 'index.html',
              fileCount: 2,
              protected: false,
              previewUrl: 'http://localhost:3002/p/panel-movil/token/',
              previewExpiresAt: new Date(Date.now() + 86400000).toISOString(),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
      });
    });

    await page.goto(`/chat/${SESSION_ID}`);
    await expect(page.getByTestId('question-card')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('model-selector')).toBeVisible();
    await expect(page.getByTestId('token-pill')).toBeVisible();

    const assertNoOverflow = async () => {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
    };

    await assertNoOverflow();

    await page.getByTestId('artifacts-button').click();
    await expect(page.getByTestId('artifacts-drawer')).toBeVisible({ timeout: 5000 });
    await assertNoOverflow();
  });
});
