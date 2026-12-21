import { createRoute, z } from '@hono/zod-openapi';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { db } from '../db/index.js';
import {
  toServerNodeDTO,
  toSshAuditLogDTO,
  toSshSnippetDTO,
} from '../db/mappers.js';
import { servers, sshAuditLogs, sshSnippets } from '../db/schema.js';
import {
  type AppEnv,
  fail,
  ok,
  requireAdminOnly,
} from '../middleware/auth.js';
import { genId } from '../services/crypto.js';
import {
  controlServerDockerContainer,
  getServerDockerLogs,
  isValidContainerRef,
  listServerDockerContainers,
} from '../services/dockerManager.js';
import { encryptSecret } from '../services/sshCrypto.js';
import {
  collectAllMonitoredServers,
  collectServerMetrics,
  execBatchCommand,
  execCommandOnServer,
  testServerConnection,
} from '../services/sshManager.js';
import {
  createOpenAPIApp,
  DockerActionResultSchema,
  DockerContainerActionSchema,
  DockerLogsSchema,
  errorResponse,
  jsonResponse,
  ServerAuthTypeSchema,
  ServerDockerListSchema,
  ServerNodeSchema,
  SshAuditLogSchema,
  SshExecResultSchema,
  SshSnippetSchema,
} from './openapi.js';

const serversRouter = createOpenAPIApp();

function getAdminUsername(c: Context<AppEnv>): string {
  const auth = c.get('auth');
  if (auth && auth.type === 'admin') {
    return auth.username;
  }
  return 'admin';
}

// 1. GET /servers
const listServersRoute = createRoute({
  method: 'get',
  path: '/servers',
  tags: ['SSH Servers'],
  summary: 'List all managed SSH server nodes (Admin only)',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(z.array(ServerNodeSchema), 'List of server nodes'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(listServersRoute, (c) => {
  const rows = db
    .select()
    .from(servers)
    .orderBy(asc(servers.sortOrder), asc(servers.createdAt))
    .all();
  return ok(
    c,
    rows.map((r) => toServerNodeDTO(r))
  );
});

// 2. POST /servers
const createServerRoute = createRoute({
  method: 'post',
  path: '/servers',
  tags: ['SSH Servers'],
  summary: 'Create a new managed SSH server node with AES-256-GCM encrypted credentials',
  middleware: [requireAdminOnly()] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(64),
            host: z.string().trim().min(1).max(255),
            port: z.number().int().min(1).max(65535).optional().default(22),
            username: z.string().trim().min(1).max(64).optional().default('root'),
            region: z.string().trim().max(64).optional().default('LAN'),
            authType: ServerAuthTypeSchema.optional().default('password'),
            secret: z.string().min(1).max(32768),
            passphrase: z.string().max(512).nullable().optional(),
            tags: z.array(z.string().trim().max(32)).max(20).optional().default([]),
            sortOrder: z.number().int().optional(),
            monitorEnabled: z.boolean().optional().default(true),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(ServerNodeSchema, 'Created server node'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(createServerRoute, (c) => {
  const body = c.req.valid('json');
  const now = new Date().toISOString();
  const id = genId('srv');

  let sortOrder = body.sortOrder;
  if (sortOrder === undefined) {
    const row = db
      .select({ maxSort: sql<number>`coalesce(max(${servers.sortOrder}), 0)` })
      .from(servers)
      .get();
    sortOrder = (row?.maxSort ?? 0) + 1;
  }

  const secretEncrypted = encryptSecret(body.secret);
  const passphraseEncrypted =
    body.passphrase && body.passphrase.length > 0
      ? encryptSecret(body.passphrase)
      : null;

  db.insert(servers)
    .values({
      id,
      name: body.name,
      host: body.host,
      port: body.port,
      username: body.username,
      region: body.region,
      authType: body.authType,
      secretEncrypted,
      passphraseEncrypted,
      tags: JSON.stringify(body.tags),
      sortOrder,
      monitorEnabled: body.monitorEnabled ? 1 : 0,
      lastStatus: 'unknown',
      lastMetricsJson: null,
      lastError: null,
      lastCheckedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const created = db.select().from(servers).where(eq(servers.id, id)).get();
  return ok(c, toServerNodeDTO(created!));
});

// 3. POST /servers/refresh-all
const refreshAllServersRoute = createRoute({
  method: 'post',
  path: '/servers/refresh-all',
  tags: ['SSH Servers'],
  summary: 'Collect real-time SSH telemetry for all monitored servers',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(z.array(ServerNodeSchema), 'Refreshed server nodes'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(refreshAllServersRoute, async (c) => {
  const refreshed = await collectAllMonitoredServers();
  return ok(c, refreshed);
});

// 4. POST /servers/batch-exec
const batchExecRoute = createRoute({
  method: 'post',
  path: '/servers/batch-exec',
  tags: ['SSH Servers'],
  summary: 'Execute a shell command across multiple servers concurrently (max 5)',
  middleware: [requireAdminOnly()] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            serverIds: z.array(z.string().min(1)).min(1).max(50),
            command: z.string().trim().min(1).max(4096),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(z.array(SshExecResultSchema), 'Batch command results'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(batchExecRoute, async (c) => {
  const { serverIds, command } = c.req.valid('json');
  const results = await execBatchCommand(serverIds, command, getAdminUsername(c));
  return ok(c, results);
});

// 5. PATCH /servers/{id}
const updateServerRoute = createRoute({
  method: 'patch',
  path: '/servers/{id}',
  tags: ['SSH Servers'],
  summary: 'Update an existing SSH server node (keeps existing secret if omitted)',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(64).optional(),
            host: z.string().trim().min(1).max(255).optional(),
            port: z.number().int().min(1).max(65535).optional(),
            username: z.string().trim().min(1).max(64).optional(),
            region: z.string().trim().max(64).optional(),
            authType: ServerAuthTypeSchema.optional(),
            secret: z.string().max(32768).optional(),
            passphrase: z.string().max(512).nullable().optional(),
            tags: z.array(z.string().trim().max(32)).max(20).optional(),
            sortOrder: z.number().int().optional(),
            monitorEnabled: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(ServerNodeSchema, 'Updated server node'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(updateServerRoute, (c) => {
  const { id } = c.req.valid('param');
  const body = c.req.valid('json');

  const existing = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!existing) {
    return fail(c, 'Server not found', 404);
  }

  const secretEncrypted =
    typeof body.secret === 'string' && body.secret.length > 0
      ? encryptSecret(body.secret)
      : existing.secretEncrypted;

  let passphraseEncrypted = existing.passphraseEncrypted;
  if (body.passphrase !== undefined) {
    passphraseEncrypted =
      body.passphrase && body.passphrase.length > 0
        ? encryptSecret(body.passphrase)
        : null;
  }

  const now = new Date().toISOString();
  db.update(servers)
    .set({
      name: body.name ?? existing.name,
      host: body.host ?? existing.host,
      port: body.port ?? existing.port,
      username: body.username ?? existing.username,
      region: body.region ?? existing.region,
      authType: body.authType ?? existing.authType,
      secretEncrypted,
      passphraseEncrypted,
      tags: body.tags !== undefined ? JSON.stringify(body.tags) : existing.tags,
      sortOrder: body.sortOrder ?? existing.sortOrder,
      monitorEnabled:
        body.monitorEnabled !== undefined
          ? body.monitorEnabled
            ? 1
            : 0
          : existing.monitorEnabled,
      updatedAt: now,
    })
    .where(eq(servers.id, id))
    .run();

  const updated = db.select().from(servers).where(eq(servers.id, id)).get();
  return ok(c, toServerNodeDTO(updated!));
});

// 6. DELETE /servers/{id}
const deleteServerRoute = createRoute({
  method: 'delete',
  path: '/servers/{id}',
  tags: ['SSH Servers'],
  summary: 'Delete an SSH server node',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({ deleted: z.boolean(), id: z.string() }),
      'Server deleted'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(deleteServerRoute, (c) => {
  const { id } = c.req.valid('param');
  const existing = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!existing) {
    return fail(c, 'Server not found', 404);
  }

  db.delete(servers).where(eq(servers.id, id)).run();
  return ok(c, { deleted: true, id });
});

// 7. POST /servers/{id}/test
const testServerRoute = createRoute({
  method: 'post',
  path: '/servers/{id}/test',
  tags: ['SSH Servers'],
  summary: 'Test SSH handshake and OS banner on a server',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        ok: z.boolean(),
        rttMs: z.number(),
        os: z.string(),
        error: z.string().optional(),
      }),
      'SSH connectivity test result'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(testServerRoute, async (c) => {
  const { id } = c.req.valid('param');
  const row = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!row) {
    return fail(c, 'Server not found', 404);
  }

  const result = await testServerConnection(row, getAdminUsername(c));
  return ok(c, result);
});

// 8. POST /servers/{id}/refresh
const refreshServerRoute = createRoute({
  method: 'post',
  path: '/servers/{id}/refresh',
  tags: ['SSH Servers'],
  summary: 'Immediately collect real-time SSH telemetry for one server',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(ServerNodeSchema, 'Updated server node with metrics'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(refreshServerRoute, async (c) => {
  const { id } = c.req.valid('param');
  const row = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!row) {
    return fail(c, 'Server not found', 404);
  }

  const updated = await collectServerMetrics(row);
  return ok(c, updated);
});

// 9. POST /servers/{id}/exec
const execServerRoute = createRoute({
  method: 'post',
  path: '/servers/{id}/exec',
  tags: ['SSH Servers'],
  summary: 'Execute a shell command on a single server via SSH',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            command: z.string().trim().min(1).max(4096),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(SshExecResultSchema, 'Command execution result'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(execServerRoute, async (c) => {
  const { id } = c.req.valid('param');
  const { command } = c.req.valid('json');
  const row = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!row) {
    return fail(c, 'Server not found', 404);
  }

  const result = await execCommandOnServer(row, command, getAdminUsername(c), 'exec');
  return ok(c, result);
});

// 9a. GET /servers/{id}/docker/containers
const listServerDockerContainersRoute = createRoute({
  method: 'get',
  path: '/servers/{id}/docker/containers',
  tags: ['SSH Servers'],
  summary: 'List Docker containers and live resource stats on a remote server via SSH',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(ServerDockerListSchema, 'Remote server Docker containers'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(listServerDockerContainersRoute, async (c) => {
  const { id } = c.req.valid('param');
  const row = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!row) {
    return fail(c, 'Server not found', 404);
  }

  const result = await listServerDockerContainers(row);
  return ok(c, result);
});

// 9b. POST /servers/{id}/docker/containers/{containerId}/action
const controlServerDockerContainerRoute = createRoute({
  method: 'post',
  path: '/servers/{id}/docker/containers/{containerId}/action',
  tags: ['SSH Servers'],
  summary: 'Start, stop, or restart a Docker container on a remote server via SSH',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
      containerId: z.string().min(1),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            action: DockerContainerActionSchema,
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(DockerActionResultSchema, 'Docker container action result'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
  },
});

serversRouter.openapi(controlServerDockerContainerRoute, async (c) => {
  const { id, containerId } = c.req.valid('param');
  const { action } = c.req.valid('json');

  if (!isValidContainerRef(containerId)) {
    return fail(c, 'Invalid container ID or name', 400);
  }

  const row = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!row) {
    return fail(c, 'Server not found', 404);
  }

  const result = await controlServerDockerContainer(
    row,
    containerId,
    action,
    getAdminUsername(c)
  );
  return ok(c, result);
});

// 9c. GET /servers/{id}/docker/containers/{containerId}/logs
const getServerDockerLogsRoute = createRoute({
  method: 'get',
  path: '/servers/{id}/docker/containers/{containerId}/logs',
  tags: ['SSH Servers'],
  summary: 'Fetch recent timestamped logs from a remote Docker container via SSH',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
      containerId: z.string().min(1),
    }),
    query: z.object({
      tail: z.string().optional(),
    }),
  },
  responses: {
    200: jsonResponse(DockerLogsSchema, 'Docker container logs'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('Server not found'),
    502: errorResponse('Failed to fetch Docker container logs'),
  },
});

serversRouter.openapi(getServerDockerLogsRoute, async (c) => {
  const { id, containerId } = c.req.valid('param');
  const { tail } = c.req.valid('query');

  if (!isValidContainerRef(containerId)) {
    return fail(c, 'Invalid container ID or name', 400);
  }

  const row = db.select().from(servers).where(eq(servers.id, id)).get();
  if (!row) {
    return fail(c, 'Server not found', 404);
  }

  const parsedTail = tail ? Number.parseInt(tail, 10) : 200;
  const safeTail = Number.isFinite(parsedTail) ? parsedTail : 200;

  try {
    const result = await getServerDockerLogs(row, containerId, safeTail);
    return ok(c, result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to fetch Docker container logs';
    return fail(c, message.slice(0, 300), 502);
  }
});

// 10. GET /ssh-snippets
const listSnippetsRoute = createRoute({
  method: 'get',
  path: '/ssh-snippets',
  tags: ['SSH Servers'],
  summary: 'List saved SSH quick command snippets',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(z.array(SshSnippetSchema), 'List of SSH snippets'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(listSnippetsRoute, (c) => {
  const rows = db
    .select()
    .from(sshSnippets)
    .orderBy(asc(sshSnippets.sortOrder), asc(sshSnippets.createdAt))
    .all();
  return ok(
    c,
    rows.map((r) => toSshSnippetDTO(r))
  );
});

// 11. POST /ssh-snippets
const createSnippetRoute = createRoute({
  method: 'post',
  path: '/ssh-snippets',
  tags: ['SSH Servers'],
  summary: 'Create a reusable SSH command snippet',
  middleware: [requireAdminOnly()] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(64),
            description: z.string().trim().max(256).optional().default(''),
            command: z.string().trim().min(1).max(4096),
            category: z.string().trim().max(32).optional().default('general'),
            sortOrder: z.number().int().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(SshSnippetSchema, 'Created SSH snippet'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(createSnippetRoute, (c) => {
  const body = c.req.valid('json');
  const now = new Date().toISOString();
  const id = genId('snp');

  let sortOrder = body.sortOrder;
  if (sortOrder === undefined) {
    const row = db
      .select({
        maxSort: sql<number>`coalesce(max(${sshSnippets.sortOrder}), 0)`,
      })
      .from(sshSnippets)
      .get();
    sortOrder = (row?.maxSort ?? 0) + 1;
  }

  db.insert(sshSnippets)
    .values({
      id,
      name: body.name,
      description: body.description,
      command: body.command,
      category: body.category,
      sortOrder,
      createdAt: now,
    })
    .run();

  const created = db
    .select()
    .from(sshSnippets)
    .where(eq(sshSnippets.id, id))
    .get();
  return ok(c, toSshSnippetDTO(created!));
});

// 12. DELETE /ssh-snippets/{id}
const deleteSnippetRoute = createRoute({
  method: 'delete',
  path: '/ssh-snippets/{id}',
  tags: ['SSH Servers'],
  summary: 'Delete an SSH command snippet',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({ deleted: z.boolean(), id: z.string() }),
      'SSH snippet deleted'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
    404: errorResponse('SSH snippet not found'),
  },
});

serversRouter.openapi(deleteSnippetRoute, (c) => {
  const { id } = c.req.valid('param');
  const existing = db
    .select()
    .from(sshSnippets)
    .where(eq(sshSnippets.id, id))
    .get();
  if (!existing) {
    return fail(c, 'SSH snippet not found', 404);
  }

  db.delete(sshSnippets).where(eq(sshSnippets.id, id)).run();
  return ok(c, { deleted: true, id });
});

// 13. GET /ssh-audit
const listAuditLogsRoute = createRoute({
  method: 'get',
  path: '/ssh-audit',
  tags: ['SSH Servers'],
  summary: 'List latest 50 SSH operation audit logs',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(z.array(SshAuditLogSchema), 'Latest 50 SSH audit logs'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

serversRouter.openapi(listAuditLogsRoute, (c) => {
  const rows = db
    .select()
    .from(sshAuditLogs)
    .orderBy(desc(sshAuditLogs.createdAt))
    .limit(50)
    .all();
  return ok(
    c,
    rows.map((r) => toSshAuditLogDTO(r))
  );
});

export default serversRouter;
