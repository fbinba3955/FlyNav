import { createRoute, z } from '@hono/zod-openapi';
import { count, eq } from 'drizzle-orm';
import { deleteCookie, setCookie } from 'hono/cookie';
import type { AuthStatusDTO } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { users } from '../db/schema.js';
import {
  fail,
  ok,
  requireAdminOnly,
  SESSION_COOKIE_NAME,
} from '../middleware/auth.js';
import {
  genId,
  hashPassword,
  signJwt,
  verifyPassword,
} from '../services/crypto.js';
import {
  AuthStatusSchema,
  createOpenAPIApp,
  errorResponse,
  jsonResponse,
} from './openapi.js';

const authRouter = createOpenAPIApp();

const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7;

const AuthUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  createdAt: z.string(),
});

const AuthSessionDataSchema = z.object({
  user: AuthUserSchema,
  token: z.string(),
});

function isHttpsRequest(url: string, forwardedProto?: string): boolean {
  if (forwardedProto?.toLowerCase() === 'https') return true;
  return url.startsWith('https://');
}

const statusRoute = createRoute({
  method: 'get',
  path: '/auth/status',
  tags: ['Auth'],
  summary: 'Get initialization and authentication status',
  responses: {
    200: jsonResponse(AuthStatusSchema, 'Current auth status'),
  },
});

authRouter.openapi(statusRoute, (c) => {
  const [{ total }] = db.select({ total: count() }).from(users).all();
  const initialized = total > 0;
  const auth = c.get('auth');

  let user: AuthStatusDTO['user'] = null;
  if (auth && auth.type === 'admin') {
    const row = db
      .select()
      .from(users)
      .where(eq(users.id, auth.userId))
      .get();
    if (row) {
      user = {
        id: row.id,
        username: row.username,
        createdAt: row.createdAt,
      };
    }
  }

  const data: AuthStatusDTO = {
    initialized,
    authenticated: Boolean(auth),
    user,
  };
  return ok(c, data);
});

const setupRoute = createRoute({
  method: 'post',
  path: '/auth/setup',
  tags: ['Auth'],
  summary: 'Initialize first administrator account',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            username: z.string().trim().min(2).max(32).default('admin'),
            password: z.string().min(6).max(128),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(AuthSessionDataSchema, 'Admin initialized and signed in'),
    400: errorResponse('Validation failed'),
    409: errorResponse('Admin account already initialized'),
  },
});

authRouter.openapi(setupRoute, (c) => {
  const [{ total }] = db.select({ total: count() }).from(users).all();
  if (total > 0) {
    return fail(c, 'Admin account has already been initialized', 409);
  }

  const { username, password } = c.req.valid('json');
  const now = new Date().toISOString();
  const id = genId('usr');
  const passwordHash = hashPassword(password);

  db.insert(users)
    .values({
      id,
      username,
      passwordHash,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const token = signJwt({ sub: id, username }, SESSION_MAX_AGE_SEC);
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
    secure: isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto')),
  });

  return ok(c, {
    user: { id, username, createdAt: now },
    token,
  });
});

const loginRoute = createRoute({
  method: 'post',
  path: '/auth/login',
  tags: ['Auth'],
  summary: 'Sign in with administrator username and password',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            username: z.string().trim().min(1),
            password: z.string().min(1),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(AuthSessionDataSchema, 'Signed in successfully'),
    400: errorResponse('Validation failed'),
    401: errorResponse('Invalid credentials'),
  },
});

authRouter.openapi(loginRoute, (c) => {
  const { username, password } = c.req.valid('json');
  const user = db
    .select()
    .from(users)
    .where(eq(users.username, username))
    .get();

  if (!user || !verifyPassword(password, user.passwordHash)) {
    return fail(c, 'Invalid username or password', 401);
  }

  const token = signJwt(
    { sub: user.id, username: user.username },
    SESSION_MAX_AGE_SEC
  );
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
    secure: isHttpsRequest(c.req.url, c.req.header('x-forwarded-proto')),
  });

  return ok(c, {
    user: {
      id: user.id,
      username: user.username,
      createdAt: user.createdAt,
    },
    token,
  });
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/auth/logout',
  tags: ['Auth'],
  summary: 'Clear administrator session cookie',
  responses: {
    200: jsonResponse(z.object({ ok: z.boolean() }), 'Signed out'),
  },
});

authRouter.openapi(logoutRoute, (c) => {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return ok(c, { ok: true });
});

const changePasswordRoute = createRoute({
  method: 'patch',
  path: '/auth/password',
  tags: ['Auth'],
  summary: 'Change administrator password',
  middleware: [requireAdminOnly()] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            currentPassword: z.string().min(1),
            newPassword: z.string().min(6).max(128),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(z.object({ ok: z.boolean() }), 'Password updated'),
    400: errorResponse('Invalid current password'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

authRouter.openapi(changePasswordRoute, (c) => {
  const auth = c.get('auth');
  if (!auth || auth.type !== 'admin') {
    return fail(c, 'Admin session required', 403);
  }

  const { currentPassword, newPassword } = c.req.valid('json');
  const user = db
    .select()
    .from(users)
    .where(eq(users.id, auth.userId))
    .get();

  if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
    return fail(c, 'Current password is incorrect', 400);
  }

  const now = new Date().toISOString();
  db.update(users)
    .set({
      passwordHash: hashPassword(newPassword),
      updatedAt: now,
    })
    .where(eq(users.id, user.id))
    .run();

  return ok(c, { ok: true });
});

export default authRouter;
