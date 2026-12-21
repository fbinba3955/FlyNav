import type {
  ApiEnvelope,
  ApiKeyDTO,
  ApiKeyScope,
  AuthStatusDTO,
  CardSize,
  DockerActionResultDTO,
  DockerContainerAction,
  DockerLogsDTO,
  FetchMetaResultDTO,
  GroupDTO,
  GroupViewMode,
  LinkDTO,
  LinkHealthDTO,
  ServerAuthType,
  ServerDockerListDTO,
  ServerNodeDTO,
  SiteSettingsDTO,
  SshAuditLogDTO,
  SshExecResultDTO,
  SshSnippetDTO,
  SystemMetricsDTO,
  UploadedBackgroundDTO,
  VisibilityMode,
} from '../../../shared/types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: number;

  constructor(message: string, status: number, code: number = status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface AuthSessionResult {
  user: {
    id: string;
    username: string;
    createdAt: string;
  };
  token: string;
}

export interface CreateGroupInput {
  slug?: string;
  name: string;
  description?: string;
  icon?: string;
  viewMode?: GroupViewMode;
  visibility?: VisibilityMode;
  sortOrder?: number;
}

export type UpdateGroupInput = Partial<CreateGroupInput>;

export interface GetLinksParams {
  groupId?: string;
  q?: string;
  tag?: string;
  visibility?: VisibilityMode;
}

export interface CreateLinkInput {
  groupId: string;
  title: string;
  description?: string;
  externalUrl?: string;
  internalUrl?: string;
  icon?: string;
  cardSize?: CardSize;
  visibility?: VisibilityMode;
  openTarget?: '_blank' | '_self';
  tags?: string[];
  sortOrder?: number;
  healthEnabled?: boolean;
}

export type UpdateLinkInput = Partial<CreateLinkInput>;

export type BatchLinksInput =
  | {
      action: 'create';
      items: CreateLinkInput[];
    }
  | {
      action: 'delete';
      ids: string[];
    }
  | {
      action: 'move';
      ids: string[];
      groupId: string;
    };

export interface BatchLinksResult {
  action: 'create' | 'delete' | 'move';
  affected: number;
  links?: LinkDTO[];
}

export interface ReorderLinkItem {
  id: string;
  groupId: string;
  sortOrder: number;
}

export interface CreateApiKeyInput {
  name: string;
  scopes: ApiKeyScope[];
  expiresInDays?: number | null;
  expiresAt?: string | null;
}

export interface CreatedApiKeyResult {
  key: ApiKeyDTO;
  rawToken: string;
}

export interface DeclarativeSyncPayload {
  namespace: string;
  prune?: boolean;
  groups?: Array<{
    externalId: string;
    slug?: string;
    name: string;
    description?: string;
    icon?: string;
    viewMode?: GroupViewMode;
    visibility?: VisibilityMode;
    sortOrder?: number;
  }>;
  links?: Array<{
    externalId: string;
    groupExternalId?: string;
    groupId?: string;
    groupSlug?: string;
    title: string;
    description?: string;
    externalUrl?: string;
    internalUrl?: string;
    icon?: string;
    cardSize?: CardSize;
    visibility?: VisibilityMode;
    openTarget?: '_blank' | '_self';
    tags?: string[];
    sortOrder?: number;
    healthEnabled?: boolean;
  }>;
}

export interface ImportSunPanelResult {
  groupsCreated: number;
  linksCreated: number;
  linksUpdated: number;
  iconsCached?: number;
}

export interface CreateServerInput {
  name: string;
  host: string;
  port?: number;
  username?: string;
  region?: string;
  authType: ServerAuthType;
  secret: string;
  passphrase?: string;
  tags?: string[];
  monitorEnabled?: boolean;
}

export type UpdateServerInput = Partial<{
  name: string;
  host: string;
  port: number;
  username: string;
  region: string;
  authType: ServerAuthType;
  secret: string;
  passphrase: string;
  tags: string[];
  sortOrder: number;
  monitorEnabled: boolean;
}>;

export interface TestServerResult {
  ok: boolean;
  rttMs: number;
  os?: string;
  error?: string;
}

export interface CreateSshSnippetInput {
  name: string;
  description?: string;
  command: string;
  category?: string;
}

export interface ExportAllResult {
  version: number;
  exportedAt: string;
  settings: SiteSettingsDTO;
  groups: GroupDTO[];
  links: LinkDTO[];
}

export interface TriggerHealthCheckResult {
  checked: number;
  results: Record<string, LinkHealthDTO>;
}

export interface PingResult {
  ok: boolean;
  latencyMs: number;
}

const API_BASE = '/api/v1';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url =
    path.startsWith('http') || path.startsWith('/')
      ? path
      : `${API_BASE}/${path}`;
  const headers = new Headers(init.headers);

  if (
    init.body &&
    !(init.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '网络连接失败';
    throw new ApiError(message, 0, 0);
  }

  const contentType = response.headers.get('content-type') || '';
  let payload: unknown = null;

  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    const text = await response.text().catch(() => '');
    payload = text || null;
  }

  const envelope =
    payload &&
    typeof payload === 'object' &&
    'code' in payload &&
    'message' in payload
      ? (payload as ApiEnvelope<T>)
      : null;

  if (!response.ok) {
    const message =
      envelope?.message ||
      (typeof payload === 'string' && payload.trim()) ||
      `请求失败 (${response.status})`;
    throw new ApiError(
      message,
      response.status,
      envelope?.code ?? response.status,
    );
  }

  if (envelope) {
    const isSuccessCode =
      envelope.code === 0 || (envelope.code >= 200 && envelope.code < 300);
    if (!isSuccessCode) {
      throw new ApiError(
        envelope.message || '服务端返回错误',
        response.status,
        envelope.code,
      );
    }
    return envelope.data;
  }

  return payload as T;
}

// ============================================================================
// Auth
// ============================================================================

export function getAuthStatus(): Promise<AuthStatusDTO> {
  return request<AuthStatusDTO>(`${API_BASE}/auth/status`, { method: 'GET' });
}

export function setupAdmin(
  username: string,
  password: string,
): Promise<AuthSessionResult> {
  return request<AuthSessionResult>(`${API_BASE}/auth/setup`, {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function login(
  username: string,
  password: string,
): Promise<AuthSessionResult> {
  return request<AuthSessionResult>(`${API_BASE}/auth/login`, {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function logout(): Promise<{ ok?: boolean }> {
  return request<{ ok?: boolean }>(`${API_BASE}/auth/logout`, {
    method: 'POST',
  });
}

export function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok?: boolean }> {
  return request<{ ok?: boolean }>(`${API_BASE}/auth/password`, {
    method: 'PATCH',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

// ============================================================================
// Groups
// ============================================================================

export function getGroups(includeLinks = true): Promise<GroupDTO[]> {
  const qs = includeLinks ? '?includeLinks=true' : '?includeLinks=false';
  return request<GroupDTO[]>(`${API_BASE}/groups${qs}`, { method: 'GET' });
}

export function createGroup(data: CreateGroupInput): Promise<GroupDTO> {
  return request<GroupDTO>(`${API_BASE}/groups`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateGroup(
  id: string,
  data: UpdateGroupInput,
): Promise<GroupDTO> {
  return request<GroupDTO>(`${API_BASE}/groups/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function deleteGroup(
  id: string,
): Promise<{ deleted?: boolean; id?: string }> {
  return request<{ deleted?: boolean; id?: string }>(
    `${API_BASE}/groups/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function reorderGroups(ids: string[]): Promise<{ updated?: number }> {
  return request<{ updated?: number }>(`${API_BASE}/groups/reorder`, {
    method: 'PATCH',
    body: JSON.stringify({ ids }),
  });
}

// ============================================================================
// Links
// ============================================================================

export function getLinks(params?: GetLinksParams): Promise<LinkDTO[]> {
  const search = new URLSearchParams();
  if (params?.groupId) search.set('groupId', params.groupId);
  if (params?.q) search.set('q', params.q);
  if (params?.tag) search.set('tag', params.tag);
  if (params?.visibility) search.set('visibility', params.visibility);
  const qs = search.toString();
  return request<LinkDTO[]>(`${API_BASE}/links${qs ? `?${qs}` : ''}`, {
    method: 'GET',
  });
}

export function createLink(data: CreateLinkInput): Promise<LinkDTO> {
  return request<LinkDTO>(`${API_BASE}/links`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateLink(
  id: string,
  data: UpdateLinkInput,
): Promise<LinkDTO> {
  return request<LinkDTO>(`${API_BASE}/links/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function deleteLink(
  id: string,
): Promise<{ deleted?: boolean; id?: string }> {
  return request<{ deleted?: boolean; id?: string }>(
    `${API_BASE}/links/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function batchLinks(data: BatchLinksInput): Promise<BatchLinksResult> {
  return request<BatchLinksResult>(`${API_BASE}/links/batch`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function reorderLinks(
  items: ReorderLinkItem[],
): Promise<{ updated?: number }> {
  return request<{ updated?: number }>(`${API_BASE}/links/reorder`, {
    method: 'PATCH',
    body: JSON.stringify({ items }),
  });
}

export function recordClick(id: string): Promise<{ clickCount?: number }> {
  return request<{ clickCount?: number }>(
    `${API_BASE}/links/${encodeURIComponent(id)}/click`,
    { method: 'POST' },
  );
}

// ============================================================================
// Meta & Assets
// ============================================================================

export function fetchSiteMeta(url: string): Promise<FetchMetaResultDTO> {
  return request<FetchMetaResultDTO>(`${API_BASE}/utils/fetch-meta`, {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export function uploadIcon(
  file: File,
): Promise<{ url: string; filename: string }> {
  const form = new FormData();
  form.append('file', file);
  return request<{ url: string; filename: string }>(
    `${API_BASE}/assets/icons/upload`,
    {
      method: 'POST',
      body: form,
    },
  );
}

export function uploadBackground(file: File): Promise<UploadedBackgroundDTO> {
  const form = new FormData();
  form.append('file', file);
  return request<UploadedBackgroundDTO>(
    `${API_BASE}/assets/backgrounds/upload`,
    {
      method: 'POST',
      body: form,
    },
  );
}

export function getBackgrounds(): Promise<UploadedBackgroundDTO[]> {
  return request<UploadedBackgroundDTO[]>(`${API_BASE}/assets/backgrounds`, {
    method: 'GET',
  });
}

export async function deleteBackground(filename: string): Promise<void> {
  await request<unknown>(
    `${API_BASE}/assets/backgrounds/${encodeURIComponent(filename)}`,
    {
      method: 'DELETE',
    },
  );
}

// ============================================================================
// API Keys
// ============================================================================

export function getApiKeys(): Promise<ApiKeyDTO[]> {
  return request<ApiKeyDTO[]>(`${API_BASE}/api-keys`, { method: 'GET' });
}

export function createApiKey(
  data: CreateApiKeyInput,
): Promise<CreatedApiKeyResult> {
  return request<CreatedApiKeyResult>(`${API_BASE}/api-keys`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function revokeApiKey(id: string): Promise<ApiKeyDTO> {
  return request<ApiKeyDTO>(
    `${API_BASE}/api-keys/${encodeURIComponent(id)}/revoke`,
    { method: 'POST' },
  );
}

export function deleteApiKey(id: string): Promise<{ deleted?: boolean }> {
  return request<{ deleted?: boolean }>(
    `${API_BASE}/api-keys/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

// ============================================================================
// Sync & Import/Export
// ============================================================================

export function syncDeclarative(
  payload: DeclarativeSyncPayload | Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(`${API_BASE}/sync`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function importSunPanel(
  payload: unknown,
  sunPanelOrigin?: string,
): Promise<ImportSunPanelResult> {
  const trimmedOrigin = sunPanelOrigin?.trim();
  const body = trimmedOrigin
    ? { payload, sunPanelOrigin: trimmedOrigin }
    : payload;
  return request<ImportSunPanelResult>(`${API_BASE}/import/sun-panel`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function exportAll(): Promise<ExportAllResult> {
  return request<ExportAllResult>(`${API_BASE}/export`, { method: 'GET' });
}

// ============================================================================
// Health, System Metrics & Settings
// ============================================================================

export function getHealthMap(): Promise<Record<string, LinkHealthDTO>> {
  return request<Record<string, LinkHealthDTO>>(`${API_BASE}/health/links`, {
    method: 'GET',
  });
}

export function triggerHealthCheck(
  linkId?: string,
): Promise<TriggerHealthCheckResult> {
  return request<TriggerHealthCheckResult>(`${API_BASE}/health/check`, {
    method: 'POST',
    body: JSON.stringify(linkId ? { linkId } : {}),
  });
}

export function getSystemMetrics(): Promise<SystemMetricsDTO> {
  return request<SystemMetricsDTO>(`${API_BASE}/system/metrics`, {
    method: 'GET',
  });
}

export function getSettings(): Promise<SiteSettingsDTO> {
  return request<SiteSettingsDTO>(`${API_BASE}/settings`, { method: 'GET' });
}

export function updateSettings(
  data: Partial<SiteSettingsDTO>,
): Promise<SiteSettingsDTO> {
  return request<SiteSettingsDTO>(`${API_BASE}/settings`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function ping(url?: string, timeoutMs = 1800): Promise<PingResult> {
  const start = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (url && /^https?:\/\//i.test(url.trim())) {
      await fetch(url.trim(), {
        method: 'GET',
        mode: 'no-cors',
        cache: 'no-store',
        signal: controller.signal,
      });
      return { ok: true, latencyMs: Math.round(performance.now() - start) };
    }

    const res = await fetch(`${API_BASE}/ping`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      signal: controller.signal,
    });
    return {
      ok: res.ok,
      latencyMs: Math.round(performance.now() - start),
    };
  } catch {
    return { ok: false, latencyMs: Math.round(performance.now() - start) };
  } finally {
    window.clearTimeout(timer);
  }
}

// ============================================================================
// Servers & SSH Operations (Admin Only)
// ============================================================================

export function getServers(): Promise<ServerNodeDTO[]> {
  return request<ServerNodeDTO[]>(`${API_BASE}/servers`, { method: 'GET' });
}

export function createServer(data: CreateServerInput): Promise<ServerNodeDTO> {
  return request<ServerNodeDTO>(`${API_BASE}/servers`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateServer(
  id: string,
  data: UpdateServerInput,
): Promise<ServerNodeDTO> {
  return request<ServerNodeDTO>(
    `${API_BASE}/servers/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(data),
    },
  );
}

export async function deleteServer(id: string): Promise<void> {
  await request<unknown>(`${API_BASE}/servers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function testServer(id: string): Promise<TestServerResult> {
  return request<TestServerResult>(
    `${API_BASE}/servers/${encodeURIComponent(id)}/test`,
    { method: 'POST' },
  );
}

export function refreshServer(id: string): Promise<ServerNodeDTO> {
  return request<ServerNodeDTO>(
    `${API_BASE}/servers/${encodeURIComponent(id)}/refresh`,
    { method: 'POST' },
  );
}

export function refreshAllServers(): Promise<ServerNodeDTO[]> {
  return request<ServerNodeDTO[]>(`${API_BASE}/servers/refresh-all`, {
    method: 'POST',
  });
}

export function execServerCommand(
  id: string,
  command: string,
): Promise<SshExecResultDTO> {
  return request<SshExecResultDTO>(
    `${API_BASE}/servers/${encodeURIComponent(id)}/exec`,
    {
      method: 'POST',
      body: JSON.stringify({ command }),
    },
  );
}

export function batchExecCommand(
  serverIds: string[],
  command: string,
): Promise<SshExecResultDTO[]> {
  return request<SshExecResultDTO[]>(`${API_BASE}/servers/batch-exec`, {
    method: 'POST',
    body: JSON.stringify({ serverIds, command }),
  });
}

export function getSshSnippets(): Promise<SshSnippetDTO[]> {
  return request<SshSnippetDTO[]>(`${API_BASE}/ssh-snippets`, {
    method: 'GET',
  });
}

export function createSshSnippet(
  data: CreateSshSnippetInput,
): Promise<SshSnippetDTO> {
  return request<SshSnippetDTO>(`${API_BASE}/ssh-snippets`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function deleteSshSnippet(id: string): Promise<void> {
  await request<unknown>(
    `${API_BASE}/ssh-snippets/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
}

export function getSshAuditLogs(): Promise<SshAuditLogDTO[]> {
  return request<SshAuditLogDTO[]>(`${API_BASE}/ssh-audit`, {
    method: 'GET',
  });
}

// ============================================================================
// Server Docker Management (Admin Only)
// ============================================================================

export function getServerDockerContainers(
  serverId: string,
): Promise<ServerDockerListDTO> {
  return request<ServerDockerListDTO>(
    `${API_BASE}/servers/${encodeURIComponent(serverId)}/docker/containers`,
    { method: 'GET' },
  );
}

export function controlDockerContainer(
  serverId: string,
  containerId: string,
  action: DockerContainerAction,
): Promise<DockerActionResultDTO> {
  return request<DockerActionResultDTO>(
    `${API_BASE}/servers/${encodeURIComponent(serverId)}/docker/containers/${encodeURIComponent(containerId)}/action`,
    {
      method: 'POST',
      body: JSON.stringify({ action }),
    },
  );
}

export function getDockerContainerLogs(
  serverId: string,
  containerId: string,
  tail = 200,
): Promise<DockerLogsDTO> {
  const qs = new URLSearchParams({ tail: String(tail) }).toString();
  return request<DockerLogsDTO>(
    `${API_BASE}/servers/${encodeURIComponent(serverId)}/docker/containers/${encodeURIComponent(containerId)}/logs?${qs}`,
    { method: 'GET' },
  );
}

export const api = {
  getAuthStatus,
  setupAdmin,
  login,
  logout,
  changePassword,
  getGroups,
  createGroup,
  updateGroup,
  deleteGroup,
  reorderGroups,
  getLinks,
  createLink,
  updateLink,
  deleteLink,
  batchLinks,
  reorderLinks,
  recordClick,
  fetchSiteMeta,
  uploadIcon,
  uploadBackground,
  getBackgrounds,
  deleteBackground,
  getApiKeys,
  createApiKey,
  revokeApiKey,
  deleteApiKey,
  syncDeclarative,
  importSunPanel,
  exportAll,
  getHealthMap,
  triggerHealthCheck,
  getSystemMetrics,
  getSettings,
  updateSettings,
  ping,
  getServers,
  createServer,
  updateServer,
  deleteServer,
  testServer,
  refreshServer,
  refreshAllServers,
  execServerCommand,
  batchExecCommand,
  getSshSnippets,
  createSshSnippet,
  deleteSshSnippet,
  getSshAuditLogs,
  getServerDockerContainers,
  controlDockerContainer,
  getDockerContainerLogs,
};
