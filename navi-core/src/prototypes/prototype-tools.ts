import { tool, type Tool } from 'ai';
import { z } from 'zod';
import type { PreviewTokenService } from '../preview/preview-token.js';
import type { PrototypeManager } from './prototype-manager.js';

/**
 * Tools that only read or write inside the disposable `protos/` sandbox and
 * can therefore run without HITL confirmation. `prototype_delete` and
 * `prototype_promote` are intentionally excluded and require user approval.
 */
export const PROTOTYPE_READ_AND_SANDBOX_TOOLS: Set<string> = new Set([
  'prototype_list',
  'prototype_read_file',
  'prototype_create',
  'prototype_write_files',
  'prototype_get_preview_url',
  'prototype_set_pin',
]);

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface PrototypeToolsOptions {
  sessionId?: string;
}

export function createPrototypeTools(
  prototypeManager: PrototypeManager,
  tokenService: PreviewTokenService,
  options?: PrototypeToolsOptions,
): Record<string, Tool> {
  return {
    prototype_list: tool({
      description:
        'List all web prototypes in the disposable prototypes sandbox with their metadata and file counts.',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const prototypes = await prototypeManager.list();
          return { count: prototypes.length, prototypes };
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_read_file: tool({
      description:
        'Read a UTF-8 file from a prototype in the sandbox. Paths are relative to the prototype root.',
      inputSchema: z.object({
        slug: z.string().describe('Prototype slug.'),
        path: z.string().describe('Relative file path, e.g. index.html or styles.css.'),
      }),
      execute: async ({ slug, path }: { slug: string; path: string }) => {
        try {
          const content = await prototypeManager.readFile(slug, path);
          return { slug, path, content };
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_create: tool({
      description:
        'Create a new empty web prototype in the sandbox. Use prototype_write_files afterwards to add index.html, styles.css, app.js, etc.',
      inputSchema: z.object({
        slug: z
          .string()
          .describe('Lowercase slug with letters, numbers and hyphens (3-50 chars, no dots).'),
        title: z.string().describe('Human-readable prototype title.'),
        description: z.string().optional().describe('Optional short description.'),
        entryFile: z
          .string()
          .optional()
          .describe('Entry HTML file relative to the prototype root (default index.html).'),
      }),
      execute: async ({
        slug,
        title,
        description,
        entryFile,
      }: {
        slug: string;
        title: string;
        description?: string;
        entryFile?: string;
      }) => {
        try {
          return await prototypeManager.create({
            slug,
            title,
            description,
            entryFile,
            sessionId: options?.sessionId,
          });
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_write_files: tool({
      description:
        'Create or overwrite multiple files in a prototype in a single batch call. Use relative paths like index.html, styles.css and app.js. Validates every file before writing anything.',
      inputSchema: z.object({
        slug: z.string().describe('Prototype slug.'),
        files: z
          .array(
            z.object({
              path: z.string().describe('Relative file path inside the prototype.'),
              content: z.string().describe('Full UTF-8 file content.'),
            }),
          )
          .min(1)
          .describe('Files to write in one batch.'),
      }),
      execute: async ({
        slug,
        files,
      }: {
        slug: string;
        files: Array<{ path: string; content: string }>;
      }) => {
        try {
          await prototypeManager.writeFiles(slug, files);
          const current = await prototypeManager.get(slug);
          if (options?.sessionId && !current.sessionId) {
            await prototypeManager.setSessionId(slug, options.sessionId);
            return await prototypeManager.get(slug);
          }
          return current;
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_get_preview_url: tool({
      description:
        'Get a signed, time-limited preview URL for a prototype. Use exactly this URL in the final Markdown link [Abrir preview](<url>).',
      inputSchema: z.object({
        slug: z.string().describe('Prototype slug.'),
      }),
      execute: async ({ slug }: { slug: string }) => {
        try {
          await prototypeManager.get(slug);
          const link = tokenService.createPreviewLink(slug);
          return { slug, previewUrl: link.previewUrl, expiresAt: link.expiresAt };
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_set_pin: tool({
      description:
        'Set or clear PIN protection for a prototype preview. Provide a 4-32 character PIN without spaces to protect it, or omit/leave empty to remove protection.',
      inputSchema: z.object({
        slug: z.string(),
        pin: z
          .string()
          .optional()
          .describe(
            'PIN de 4-32 caracteres sin espacios. Omítelo o déjalo vacío para quitar la protección.',
          ),
      }),
      execute: async ({ slug, pin }: { slug: string; pin?: string }) => {
        try {
          if (!pin || pin.trim().length === 0) {
            return await prototypeManager.clearPin(slug);
          }
          return await prototypeManager.setPin(slug, pin);
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_delete: tool({
      description:
        'Delete a prototype from the sandbox. Requires explicit user approval because it removes files.',
      inputSchema: z.object({
        slug: z.string().describe('Prototype slug to delete.'),
      }),
      execute: async ({ slug }: { slug: string }) => {
        try {
          await prototypeManager.delete(slug);
          return { deleted: true, slug };
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),

    prototype_promote: tool({
      description:
        'Promote a prototype by copying it to projects/<slug>. Requires explicit user approval because it creates a persistent project copy.',
      inputSchema: z.object({
        slug: z.string().describe('Prototype slug to promote.'),
      }),
      execute: async ({ slug }: { slug: string }) => {
        try {
          return await prototypeManager.promote(slug);
        } catch (err) {
          return { error: errorMessage(err) };
        }
      },
    }),
  };
}
