import { OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../middleware/auth.js';

export function createOpenAPIApp(): OpenAPIHono<AppEnv> {
  return new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const firstIssue = result.error.issues[0];
        const field = firstIssue?.path?.join('.') || 'request';
        const message = firstIssue
          ? `${field}: ${firstIssue.message}`
          : 'Invalid request payload';
        return c.json({ code: 400, message, data: null }, 400);
      }
      return undefined;
    },
  });
}

export const GroupViewModeSchema = z.enum(['dock', 'card', 'bento', 'compact']);
export const VisibilityModeSchema = z.enum(['public', 'auth', 'internal']);
export const CardSizeSchema = z.enum(['1x1', '2x1']);
export const HealthStatusSchema = z.enum(['up', 'degraded', 'down', 'unknown']);
export const ApiKeyScopeSchema = z.enum(['read', 'write', 'sync', 'admin']);
export const OpenTargetSchema = z.enum(['_blank', '_self']);

export const LinkHealthSchema = z
  .object({
    status: HealthStatusSchema,
    latencyMs: z.number().nullable(),
    httpStatus: z.number().nullable(),
    errorMessage: z.string().nullable(),
    checkedAt: z.string().nullable(),
  })
  .openapi('LinkHealth');

export const LinkSchema = z
  .object({
    id: z.string(),
    groupId: z.string(),
    title: z.string(),
    description: z.string(),
    externalUrl: z.string(),
    internalUrl: z.string(),
    icon: z.string(),
    cardSize: CardSizeSchema,
    visibility: VisibilityModeSchema,
    openTarget: OpenTargetSchema,
    tags: z.array(z.string()),
    sortOrder: z.number(),
    clickCount: z.number(),
    healthEnabled: z.boolean(),
    namespace: z.string().nullable(),
    externalId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    health: LinkHealthSchema.optional(),
  })
  .openapi('Link');

export const GroupSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    description: z.string(),
    icon: z.string(),
    viewMode: GroupViewModeSchema,
    visibility: VisibilityModeSchema,
    sortOrder: z.number(),
    namespace: z.string().nullable(),
    externalId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    links: z.array(LinkSchema).optional(),
  })
  .openapi('Group');

export const ApiKeySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    tokenPrefix: z.string(),
    scopes: z.array(ApiKeyScopeSchema),
    expiresAt: z.string().nullable(),
    lastUsedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('ApiKey');

export const SearchEngineItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  urlTemplate: z.string(),
});

export const ThemeIdSchema = z.enum([
  'obsidian',
  'porcelain',
  'linen',
  'blackgold',
  'pixel',
  'sapphire',
  'emerald',
]);

export const BackgroundTypeSchema = z.enum(['none', 'image', 'gradient']);

export const AppearanceConfigSchema = z
  .object({
    theme: ThemeIdSchema,
    backgroundType: BackgroundTypeSchema,
    backgroundValue: z.string().max(2048),
    backgroundBlur: z.number().min(0).max(24),
    backgroundDim: z.number().min(0).max(80),
    cardOpacity: z.number().min(45).max(100),
  })
  .openapi('AppearanceConfig');

export const UploadedBackgroundSchema = z
  .object({
    filename: z.string(),
    url: z.string(),
    sizeBytes: z.number(),
    uploadedAt: z.string(),
  })
  .openapi('UploadedBackground');

export const SiteSettingsSchema = z
  .object({
    siteTitle: z.string(),
    siteSubtitle: z.string(),
    defaultNetworkMode: z.enum(['auto', 'lan', 'wan']),
    lanProbeUrl: z.string(),
    defaultSearchEngine: z.string(),
    searchEngines: z.array(SearchEngineItemSchema),
    showClock: z.boolean(),
    showHealthMetrics: z.boolean(),
    requireLoginForHome: z.boolean().optional(),
    appearance: AppearanceConfigSchema.optional(),
  })
  .openapi('SiteSettings');

export const AuthStatusSchema = z
  .object({
    initialized: z.boolean(),
    authenticated: z.boolean(),
    user: z
      .object({
        id: z.string(),
        username: z.string(),
        createdAt: z.string(),
      })
      .nullable(),
  })
  .openapi('AuthStatus');

export const FetchMetaResultSchema = z
  .object({
    url: z.string(),
    title: z.string(),
    description: z.string(),
    icon: z.string(),
    isInternalGuess: z.boolean(),
  })
  .openapi('FetchMetaResult');

export const SystemMetricsSchema = z
  .object({
    hostname: z.string(),
    platform: z.string(),
    arch: z.string(),
    uptimeSeconds: z.number(),
    cpu: z.object({
      cores: z.number(),
      model: z.string(),
      usagePercent: z.number(),
      loadAvg: z.tuple([z.number(), z.number(), z.number()]),
      temperatureC: z.number().nullable(),
    }),
    memory: z.object({
      totalBytes: z.number(),
      usedBytes: z.number(),
      freeBytes: z.number(),
      usagePercent: z.number(),
    }),
    disk: z
      .object({
        path: z.string(),
        totalBytes: z.number(),
        usedBytes: z.number(),
        freeBytes: z.number(),
        usagePercent: z.number(),
      })
      .nullable(),
    docker: z.object({
      available: z.boolean(),
      running: z.number(),
      total: z.number(),
    }),
    services: z.object({
      total: z.number(),
      monitored: z.number(),
      online: z.number(),
      avgLatencyMs: z.number().nullable(),
    }),
    collectedAt: z.string(),
  })
  .openapi('SystemMetrics');

export const ServerAuthTypeSchema = z.enum(['password', 'privateKey']);
export const ServerStatusSchema = z.enum(['online', 'offline', 'unknown']);

export const ServerMetricsSnapshotSchema = z
  .object({
    os: z.string(),
    hostname: z.string(),
    uptimeSeconds: z.number(),
    cpuPercent: z.number(),
    cpuCores: z.number(),
    loadAvg: z.tuple([z.number(), z.number(), z.number()]),
    temperatureC: z.number().nullable(),
    memUsedMB: z.number(),
    memTotalMB: z.number(),
    memPercent: z.number(),
    diskUsedGB: z.number(),
    diskTotalGB: z.number(),
    diskPercent: z.number(),
    dockerRunning: z.number().nullable(),
    dockerTotal: z.number().nullable(),
    rttMs: z.number(),
    collectedAt: z.string(),
  })
  .openapi('ServerMetricsSnapshot');

export const ServerNodeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    host: z.string(),
    port: z.number(),
    username: z.string(),
    region: z.string(),
    authType: ServerAuthTypeSchema,
    hasSecret: z.boolean(),
    tags: z.array(z.string()),
    sortOrder: z.number(),
    monitorEnabled: z.boolean(),
    lastStatus: ServerStatusSchema,
    lastMetrics: ServerMetricsSnapshotSchema.nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('ServerNode');

export const SshSnippetSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    command: z.string(),
    category: z.string(),
    sortOrder: z.number(),
    createdAt: z.string(),
  })
  .openapi('SshSnippet');

export const SshAuditLogSchema = z
  .object({
    id: z.string(),
    serverId: z.string(),
    serverName: z.string(),
    username: z.string(),
    action: z.enum([
      'test',
      'exec',
      'batch_exec',
      'terminal_open',
      'terminal_close',
      'docker_start',
      'docker_stop',
      'docker_restart',
    ]),
    command: z.string(),
    exitCode: z.number().nullable(),
    createdAt: z.string(),
  })
  .openapi('SshAuditLog');

export const DockerContainerStateSchema = z.enum([
  'running',
  'exited',
  'paused',
  'restarting',
  'created',
  'dead',
  'unknown',
]);

export const DockerContainerActionSchema = z.enum(['start', 'stop', 'restart']);

export const DockerContainerSchema = z
  .object({
    id: z.string(),
    shortId: z.string(),
    name: z.string(),
    image: z.string(),
    state: DockerContainerStateSchema,
    status: z.string(),
    ports: z.string(),
    createdAt: z.string(),
    composeProject: z.string(),
    cpuPercent: z.number().nullable(),
    memUsage: z.string(),
    memPercent: z.number().nullable(),
    netIO: z.string(),
    blockIO: z.string(),
    pids: z.number().nullable(),
  })
  .openapi('DockerContainer');

export const ServerDockerListSchema = z
  .object({
    available: z.boolean(),
    dockerCmd: z.string().nullable(),
    error: z.string().optional(),
    containers: z.array(DockerContainerSchema),
    running: z.number(),
    stopped: z.number(),
    total: z.number(),
    collectedAt: z.string(),
  })
  .openapi('ServerDockerList');

export const DockerActionResultSchema = z
  .object({
    ok: z.boolean(),
    containerId: z.string(),
    action: DockerContainerActionSchema,
    stdout: z.string(),
    stderr: z.string(),
    durationMs: z.number(),
    error: z.string().optional(),
  })
  .openapi('DockerActionResult');

export const DockerLogsSchema = z
  .object({
    containerId: z.string(),
    tail: z.number(),
    logs: z.string(),
    collectedAt: z.string(),
  })
  .openapi('DockerLogs');

export const SshExecResultSchema = z
  .object({
    serverId: z.string(),
    serverName: z.string(),
    ok: z.boolean(),
    exitCode: z.number().nullable(),
    stdout: z.string(),
    stderr: z.string(),
    durationMs: z.number(),
    error: z.string().optional(),
  })
  .openapi('SshExecResult');

export const ErrorEnvelopeSchema = z
  .object({
    code: z.number(),
    message: z.string(),
    data: z.null(),
  })
  .openapi('ErrorEnvelope');

export function envelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    code: z.number(),
    message: z.string(),
    data: dataSchema,
  });
}

export function jsonResponse<T extends z.ZodTypeAny>(
  schema: T,
  description: string
) {
  return {
    description,
    content: {
      'application/json': {
        schema: envelopeSchema(schema),
      },
    },
  };
}

export function errorResponse(description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: ErrorEnvelopeSchema,
      },
    },
  };
}
