import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler, TypedResponse } from 'hono';
import { getCookie } from 'hono/cookie';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiEnvelope, ApiKeyScope } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { parseScopes } from '../db/mappers.js';
import { apiKeys, users } from '../db/schema.js';
import { hashApiKey, verifyJwt } from '../services/crypto.js';

export const SESSION_COOKIE_NAME = 'flynav_session';

export interface AdminPrincipal {
  type: 'admin';
  userId: string;
  username: string;
  scopes: ApiKeyScope[];
}

export interface ApiKeyPrincipal {
  type: 'api_key';
  id: string;
  name: string;
  scopes: ApiKeyScope[];
}

export type AuthPrincipal = AdminPrincipal | ApiKeyPrincipal;

export interface AppEnv {
  Variables: {
    auth: AuthPrincipal | null;
  };
}

export function ok<T>(
  c: Context,
  data: T,
  message?: string
): Response & TypedResponse<ApiEnvelope<T>, 200, 'json'>;
export function ok<T, S extends ContentfulStatusCode>(
  c: Context,
  data: T,
  message: string,
  status: S
): Response & TypedResponse<ApiEnvelope<T>, S, 'json'>;
export function ok<T, S extends ContentfulStatusCode = 200>(
  c: Context,
  data: T,
  message = 'ok',
  status: S = 200 as S
) {
  const payload: ApiEnvelope<T> = {
    code: status,
    message,
    data,
  };
  return c.json(payload, status);
}

export function fail<S extends ContentfulStatusCode = 400>(
  c: Context,
  message: string,
  status: S = 400 as S,
  code: number = status
): Response & TypedResponse<ApiEnvelope<null>, S, 'json'> {
  const payload: ApiEnvelope<null> = {
    code,
    message,
    data: null,
  };
  return c.json(payload, status);
}

function resolveAdminFromJwt(token: string): AdminPrincipal | null {
  const verified = verifyJwt<{ sub: string; username?: string }>(token);
  if (!verified || !verified.sub) return null;

  const user = db.select().from(users).where(eq(users.id, verified.sub)).get();
  if (!user) return null;

  return {
    type: 'admin',
    userId: user.id,
    username: user.username,
    scopes: ['read', 'write', 'sync', 'admin'],
  };
}

function resolveApiKey(rawToken: string): ApiKeyPrincipal | null {
  const tokenHash = hashApiKey(rawToken);
  const row = db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.tokenHash, tokenHash))
    .get();

  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) {
    return null;
  }

  try {
    db.update(apiKeys)
      .set({ lastUsedAt: new Date().toISOString() })
      .where(eq(apiKeys.id, row.id))
      .run();
  } catch {
    // non-fatal audit timestamp update
  }

  return {
    type: 'api_key',
    id: row.id,
    name: row.name,
    scopes: parseScopes(row.scopes),
  };
}

export function resolveAuth(c: Context): AuthPrincipal | null {
  const authHeader = c.req.header('authorization') || '';
  const apiKeyHeader = c.req.header('x-api-key') || '';

  let headerToken = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    headerToken = authHeader.slice(7).trim();
  } else if (apiKeyHeader.trim()) {
    headerToken = apiKeyHeader.trim();
  }

  if (headerToken) {
    if (headerToken.startsWith('fnk_')) {
      return resolveApiKey(headerToken);
    }
    return resolveAdminFromJwt(headerToken);
  }

  const sessionCookie = getCookie(c, SESSION_COOKIE_NAME);
  if (sessionCookie) {
    return resolveAdminFromJwt(sessionCookie);
  }

  return null;
}

export function hasScope(
  principal: AuthPrincipal,
  requiredScope: ApiKeyScope
): boolean {
  const scopes = principal.scopes;
  if (scopes.includes('admin')) return true;
  if (scopes.includes(requiredScope)) return true;
  if (requiredScope === 'read' && (scopes.includes('write') || scopes.includes('sync'))) {
    return true;
  }
  return false;
}

export const attachAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('auth', resolveAuth(c));
  await next();
};

export function requireAuth(
  requiredScope?: ApiKeyScope
): MiddlewareHandler {
  return async (c, next) => {
    const existing = c.get('auth') as AuthPrincipal | null | undefined;
    const auth = existing !== undefined ? existing : resolveAuth(c);
    c.set('auth', auth);

    if (!auth) {
      return fail(c, 'Authentication required', 401);
    }

    if (requiredScope && !hasScope(auth, requiredScope)) {
      return fail(c, `Insufficient scope: requires '${requiredScope}'`, 403);
    }

    await next();
  };
}

export function requireAdminOnly(): MiddlewareHandler {
  return async (c, next) => {
    const existing = c.get('auth') as AuthPrincipal | null | undefined;
    const auth = existing !== undefined ? existing : resolveAuth(c);
    c.set('auth', auth);

    if (!auth) {
      return fail(c, 'Admin authentication required', 401);
    }

    if (auth.type !== 'admin') {
      return fail(c, 'Admin session required for this operation', 403);
    }

    await next();
  };
}
