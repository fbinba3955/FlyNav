import { createRoute, z } from '@hono/zod-openapi';
import { desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { toApiKeyDTO } from '../db/mappers.js';
import { apiKeys } from '../db/schema.js';
import { fail, ok, requireAdminOnly } from '../middleware/auth.js';
import { generateApiKey, genId } from '../services/crypto.js';
import {
  ApiKeySchema,
  ApiKeyScopeSchema,
  createOpenAPIApp,
  errorResponse,
  jsonResponse,
} from './openapi.js';

const keysRouter = createOpenAPIApp();

const listKeysRoute = createRoute({
  method: 'get',
  path: '/api-keys',
  tags: ['API Keys'],
  summary: 'List all API keys (token hashes excluded)',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(z.array(ApiKeySchema), 'List of API keys'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

keysRouter.openapi(listKeysRoute, (c) => {
  const rows = db
    .select()
    .from(apiKeys)
    .orderBy(desc(apiKeys.createdAt))
    .all();
  return ok(
    c,
    rows.map((r) => toApiKeyDTO(r))
  );
});

const createKeyRoute = createRoute({
  method: 'post',
  path: '/api-keys',
  tags: ['API Keys'],
  summary: 'Create a new API key (rawToken is returned only once)',
  middleware: [requireAdminOnly()] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(64),
            scopes: z.array(ApiKeyScopeSchema).min(1).default(['read']),
            expiresAt: z.string().datetime().nullable().optional(),
            expiresInDays: z.number().int().positive().max(3650).nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      z.object({
        key: ApiKeySchema,
        rawToken: z.string(),
      }),
      'API key created'
    ),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

keysRouter.openapi(createKeyRoute, (c) => {
  const body = c.req.valid('json');
  const { raw, prefix, hash } = generateApiKey();
  const now = new Date();
  const id = genId('key');

  let expiresAt: string | null = body.expiresAt ?? null;
  if (!expiresAt && body.expiresInDays) {
    expiresAt = new Date(
      now.getTime() + body.expiresInDays * 24 * 60 * 60 * 1000
    ).toISOString();
  }

  const uniqueScopes = Array.from(new Set(body.scopes));

  db.insert(apiKeys)
    .values({
      id,
      name: body.name,
      tokenPrefix: prefix,
      tokenHash: hash,
      scopes: JSON.stringify(uniqueScopes),
      expiresAt,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: now.toISOString(),
    })
    .run();

  const row = db.select().from(apiKeys).where(eq(apiKeys.id, id)).get();
  return ok(c, {
    key: toApiKeyDTO(row!),
    rawToken: raw,
  });
});

const revokeKeyRoute = createRoute({
  method: 'post',
  path: '/api-keys/{id}/revoke',
  tags: ['API Keys'],
  summary: 'Revoke an API key immediately',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(ApiKeySchema, 'API key revoked'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('API key not found'),
  },
});

keysRouter.openapi(revokeKeyRoute, (c) => {
  const { id } = c.req.valid('param');
  const existing = db.select().from(apiKeys).where(eq(apiKeys.id, id)).get();
  if (!existing) {
    return fail(c, 'API key not found', 404);
  }

  const revokedAt = existing.revokedAt || new Date().toISOString();
  db.update(apiKeys)
    .set({ revokedAt })
    .where(eq(apiKeys.id, id))
    .run();

  const updated = db.select().from(apiKeys).where(eq(apiKeys.id, id)).get();
  return ok(c, toApiKeyDTO(updated!));
});

const deleteKeyRoute = createRoute({
  method: 'delete',
  path: '/api-keys/{id}',
  tags: ['API Keys'],
  summary: 'Permanently delete an API key',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({ deleted: z.boolean(), id: z.string() }),
      'API key deleted'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('API key not found'),
  },
});

keysRouter.openapi(deleteKeyRoute, (c) => {
  const { id } = c.req.valid('param');
  const existing = db.select().from(apiKeys).where(eq(apiKeys.id, id)).get();
  if (!existing) {
    return fail(c, 'API key not found', 404);
  }

  db.delete(apiKeys).where(eq(apiKeys.id, id)).run();
  return ok(c, { deleted: true, id });
});

export default keysRouter;
