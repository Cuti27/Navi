import { http, HttpResponse } from 'msw';

const baseURL = 'http://localhost:3000/api/v1';

export const handlers = [
  http.get(`${baseURL}/sessions`, () => {
    return HttpResponse.json([]);
  }),

  http.post(`${baseURL}/sessions`, async ({ request }) => {
    const body = (await request.json()) as { title?: string };
    return HttpResponse.json(
      {
        id: crypto.randomUUID(),
        title: body.title ?? 'Nueva conversación',
        contextSummary: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { status: 201 },
    );
  }),

  http.get(`${baseURL}/sessions/:id`, () => {
    return HttpResponse.json({
      session: {
        id: crypto.randomUUID(),
        title: 'Test session',
        contextSummary: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      messages: [],
    });
  }),

  http.patch(`${baseURL}/sessions/:id`, async ({ request }) => {
    const body = (await request.json()) as { title?: string };
    return HttpResponse.json({
      id: crypto.randomUUID(),
      title: body.title ?? 'Updated',
      contextSummary: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }),

  http.delete(`${baseURL}/sessions/:id`, () => {
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${baseURL}/chat/approvals`, ({ request }) => {
    const url = new URL(request.url);
    const sessionId = url.searchParams.get('sessionId');
    return HttpResponse.json([]);
  }),

  http.get(`${baseURL}/prototypes`, () => {
    return HttpResponse.json([]);
  }),

  http.post(`${baseURL}/prototypes/:slug/preview-token`, ({ params }) => {
    const slug = encodeURIComponent(String(params.slug));
    return HttpResponse.json({
      previewUrl: `http://localhost:3002/p/${slug}/fresh-token/`,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
  }),

  http.post(`${baseURL}/prototypes/:slug/promote`, ({ params }) => {
    const slug = String(params.slug);
    return HttpResponse.json({
      slug,
      projectPath: `projects/${slug}`,
      promotedAt: new Date().toISOString(),
    });
  }),

  http.delete(`${baseURL}/prototypes/:slug`, () => {
    return new HttpResponse(null, { status: 204 });
  }),
];
