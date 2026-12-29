import { cors } from 'hono/cors';

export const API_CORS_ALLOW_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

export function createApiCors(allowedOrigins: string[]) {
  return cors({
    origin: allowedOrigins,
    allowMethods: [...API_CORS_ALLOW_METHODS],
    allowHeaders: ['Content-Type', 'Authorization'],
  });
}
