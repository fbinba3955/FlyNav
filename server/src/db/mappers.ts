import type {
  ApiKeyDTO,
  ApiKeyScope,
  CardSize,
  GroupDTO,
  GroupViewMode,
  HealthStatus,
  LinkDTO,
  LinkHealthDTO,
  ServerAuthType,
  ServerMetricsSnapshot,
  ServerNodeDTO,
  ServerStatus,
  SshAuditLogDTO,
  SshSnippetDTO,
  VisibilityMode,
} from '../../../shared/types.js';
import type {
  ApiKeyRow,
  GroupRow,
  HealthCheckRow,
  LinkRow,
  ServerRow,
  SshAuditLogRow,
  SshSnippetRow,
} from './schema.js';

const VALID_VIEW_MODES = new Set<GroupViewMode>(['dock', 'card', 'bento', 'compact']);
const VALID_VISIBILITIES = new Set<VisibilityMode>(['public', 'auth', 'internal']);
const VALID_CARD_SIZES = new Set<CardSize>(['1x1', '2x1']);
const VALID_HEALTH_STATUSES = new Set<HealthStatus>(['up', 'degraded', 'down', 'unknown']);
const VALID_SCOPES = new Set<ApiKeyScope>(['read', 'write', 'sync', 'admin']);
const VALID_SERVER_AUTH_TYPES = new Set<ServerAuthType>(['password', 'privateKey']);
const VALID_SERVER_STATUSES = new Set<ServerStatus>(['online', 'offline', 'unknown']);
const VALID_SSH_AUDIT_ACTIONS = new Set<SshAuditLogDTO['action']>([
  'test',
  'exec',
  'batch_exec',
  'terminal_open',
  'terminal_close',
  'docker_start',
  'docker_stop',
  'docker_restart',
]);

export function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

export function parseScopes(raw: string): ApiKeyScope[] {
  return parseJsonStringArray(raw).filter((s): s is ApiKeyScope =>
    VALID_SCOPES.has(s as ApiKeyScope)
  );
}

export function toHealthDTO(row: HealthCheckRow): LinkHealthDTO {
  const status: HealthStatus = VALID_HEALTH_STATUSES.has(row.status as HealthStatus)
    ? (row.status as HealthStatus)
    : 'unknown';
  return {
    status,
    latencyMs: row.latencyMs ?? null,
    httpStatus: row.httpStatus ?? null,
    errorMessage: row.errorMessage ?? null,
    checkedAt: row.checkedAt ?? null,
  };
}

export function toLinkDTO(row: LinkRow, health?: LinkHealthDTO): LinkDTO {
  const cardSize: CardSize = VALID_CARD_SIZES.has(row.cardSize as CardSize)
    ? (row.cardSize as CardSize)
    : '1x1';
  const visibility: VisibilityMode = VALID_VISIBILITIES.has(row.visibility as VisibilityMode)
    ? (row.visibility as VisibilityMode)
    : 'public';
  const openTarget: '_blank' | '_self' = row.openTarget === '_self' ? '_self' : '_blank';

  const dto: LinkDTO = {
    id: row.id,
    groupId: row.groupId,
    title: row.title,
    description: row.description,
    externalUrl: row.externalUrl,
    internalUrl: row.internalUrl,
    icon: row.icon,
    cardSize,
    visibility,
    openTarget,
    tags: parseJsonStringArray(row.tags),
    sortOrder: row.sortOrder,
    clickCount: row.clickCount,
    healthEnabled: row.healthEnabled === 1,
    namespace: row.namespace ?? null,
    externalId: row.externalId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };

  if (health) {
    dto.health = health;
  }

  return dto;
}

export function toGroupDTO(row: GroupRow, groupLinks?: LinkDTO[]): GroupDTO {
  const viewMode: GroupViewMode = VALID_VIEW_MODES.has(row.viewMode as GroupViewMode)
    ? (row.viewMode as GroupViewMode)
    : 'card';
  const visibility: VisibilityMode = VALID_VISIBILITIES.has(row.visibility as VisibilityMode)
    ? (row.visibility as VisibilityMode)
    : 'public';

  const dto: GroupDTO = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    icon: row.icon,
    viewMode,
    visibility,
    sortOrder: row.sortOrder,
    namespace: row.namespace ?? null,
    externalId: row.externalId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };

  if (groupLinks) {
    dto.links = groupLinks;
  }

  return dto;
}

export function toApiKeyDTO(row: ApiKeyRow): ApiKeyDTO {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    scopes: parseScopes(row.scopes),
    expiresAt: row.expiresAt ?? null,
    lastUsedAt: row.lastUsedAt ?? null,
    revokedAt: row.revokedAt ?? null,
    createdAt: row.createdAt,
  };
}

export function parseServerMetrics(raw: string | null): ServerMetricsSnapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as ServerMetricsSnapshot;
    }
  } catch {
    // ignore malformed metrics JSON
  }
  return null;
}

export function toServerNodeDTO(row: ServerRow): ServerNodeDTO {
  const authType: ServerAuthType = VALID_SERVER_AUTH_TYPES.has(
    row.authType as ServerAuthType
  )
    ? (row.authType as ServerAuthType)
    : 'password';
  const lastStatus: ServerStatus = VALID_SERVER_STATUSES.has(
    row.lastStatus as ServerStatus
  )
    ? (row.lastStatus as ServerStatus)
    : 'unknown';

  return {
    id: row.id,
    name: row.name,
    host: row.host,
    port: row.port,
    username: row.username,
    region: row.region,
    authType,
    hasSecret: Boolean(row.secretEncrypted && row.secretEncrypted.length > 0),
    tags: parseJsonStringArray(row.tags),
    sortOrder: row.sortOrder,
    monitorEnabled: row.monitorEnabled === 1,
    lastStatus,
    lastMetrics: parseServerMetrics(row.lastMetricsJson),
    lastError: row.lastError ?? null,
    lastCheckedAt: row.lastCheckedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toSshSnippetDTO(row: SshSnippetRow): SshSnippetDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    command: row.command,
    category: row.category,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  };
}

export function toSshAuditLogDTO(row: SshAuditLogRow): SshAuditLogDTO {
  const action: SshAuditLogDTO['action'] = VALID_SSH_AUDIT_ACTIONS.has(
    row.action as SshAuditLogDTO['action']
  )
    ? (row.action as SshAuditLogDTO['action'])
    : 'exec';

  return {
    id: row.id,
    serverId: row.serverId,
    serverName: row.serverName,
    username: row.username,
    action,
    command: row.command,
    exitCode: row.exitCode ?? null,
    createdAt: row.createdAt,
  };
}
