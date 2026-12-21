export type GroupViewMode = 'dock' | 'card' | 'bento' | 'compact';
export type VisibilityMode = 'public' | 'auth' | 'internal';
export type CardSize = '1x1' | '2x1';
export type HealthStatus = 'up' | 'degraded' | 'down' | 'unknown';
export type ApiKeyScope = 'read' | 'write' | 'sync' | 'admin';

export interface GroupDTO {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  viewMode: GroupViewMode;
  visibility: VisibilityMode;
  sortOrder: number;
  namespace: string | null;
  externalId: string | null;
  createdAt: string;
  updatedAt: string;
  links?: LinkDTO[];
}

export interface LinkHealthDTO {
  status: HealthStatus;
  latencyMs: number | null;
  httpStatus: number | null;
  errorMessage: string | null;
  checkedAt: string | null;
}

export interface LinkDTO {
  id: string;
  groupId: string;
  title: string;
  description: string;
  externalUrl: string;
  internalUrl: string;
  icon: string;
  cardSize: CardSize;
  visibility: VisibilityMode;
  openTarget: '_blank' | '_self';
  tags: string[];
  sortOrder: number;
  clickCount: number;
  healthEnabled: boolean;
  namespace: string | null;
  externalId: string | null;
  createdAt: string;
  updatedAt: string;
  health?: LinkHealthDTO;
}

export interface ApiKeyDTO {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: ApiKeyScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface SearchEngineItem {
  id: string;
  name: string;
  prefix: string;
  urlTemplate: string;
}

export type ThemeId =
  | 'obsidian'
  | 'porcelain'
  | 'linen'
  | 'blackgold'
  | 'pixel'
  | 'sapphire'
  | 'emerald';

export type BackgroundType = 'none' | 'image' | 'gradient';

export interface AppearanceConfigDTO {
  theme: ThemeId;
  backgroundType: BackgroundType;
  backgroundValue: string;
  backgroundBlur: number;
  backgroundDim: number;
  cardOpacity: number;
}

export interface UploadedBackgroundDTO {
  filename: string;
  url: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface SiteSettingsDTO {
  siteTitle: string;
  siteSubtitle: string;
  defaultNetworkMode: 'auto' | 'lan' | 'wan';
  lanProbeUrl: string;
  defaultSearchEngine: string;
  searchEngines: SearchEngineItem[];
  showClock: boolean;
  showHealthMetrics: boolean;
  requireLoginForHome?: boolean;
  appearance?: AppearanceConfigDTO;
}

export interface AuthStatusDTO {
  initialized: boolean;
  authenticated: boolean;
  user: {
    id: string;
    username: string;
    createdAt: string;
  } | null;
}

export interface FetchMetaResultDTO {
  url: string;
  title: string;
  description: string;
  icon: string;
  isInternalGuess: boolean;
}

export interface SystemMetricsDTO {
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpu: {
    cores: number;
    model: string;
    usagePercent: number;
    loadAvg: [number, number, number];
    temperatureC: number | null;
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usagePercent: number;
  };
  disk: {
    path: string;
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usagePercent: number;
  } | null;
  docker: {
    available: boolean;
    running: number;
    total: number;
  };
  services: {
    total: number;
    monitored: number;
    online: number;
    avgLatencyMs: number | null;
  };
  collectedAt: string;
}

export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
}

export type ServerAuthType = 'password' | 'privateKey';
export type ServerStatus = 'online' | 'offline' | 'unknown';

export interface ServerMetricsSnapshot {
  os: string;
  hostname: string;
  uptimeSeconds: number;
  cpuPercent: number;
  cpuCores: number;
  loadAvg: [number, number, number];
  temperatureC: number | null;
  memUsedMB: number;
  memTotalMB: number;
  memPercent: number;
  diskUsedGB: number;
  diskTotalGB: number;
  diskPercent: number;
  dockerRunning: number | null;
  dockerTotal: number | null;
  rttMs: number;
  collectedAt: string;
}

export interface ServerNodeDTO {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  region: string;
  authType: ServerAuthType;
  hasSecret: boolean;
  tags: string[];
  sortOrder: number;
  monitorEnabled: boolean;
  lastStatus: ServerStatus;
  lastMetrics: ServerMetricsSnapshot | null;
  lastError: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SshSnippetDTO {
  id: string;
  name: string;
  description: string;
  command: string;
  category: string;
  sortOrder: number;
  createdAt: string;
}

export interface SshAuditLogDTO {
  id: string;
  serverId: string;
  serverName: string;
  username: string;
  action:
    | 'test'
    | 'exec'
    | 'batch_exec'
    | 'terminal_open'
    | 'terminal_close'
    | 'docker_start'
    | 'docker_stop'
    | 'docker_restart';
  command: string;
  exitCode: number | null;
  createdAt: string;
}

export type DockerContainerState =
  | 'running'
  | 'exited'
  | 'paused'
  | 'restarting'
  | 'created'
  | 'dead'
  | 'unknown';

export type DockerContainerAction = 'start' | 'stop' | 'restart';

export interface DockerContainerDTO {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: DockerContainerState;
  status: string;
  ports: string;
  createdAt: string;
  composeProject: string;
  cpuPercent: number | null;
  memUsage: string;
  memPercent: number | null;
  netIO: string;
  blockIO: string;
  pids: number | null;
}

export interface ServerDockerListDTO {
  available: boolean;
  dockerCmd: string | null;
  error?: string;
  containers: DockerContainerDTO[];
  running: number;
  stopped: number;
  total: number;
  collectedAt: string;
}

export interface DockerActionResultDTO {
  ok: boolean;
  containerId: string;
  action: DockerContainerAction;
  stdout: string;
  stderr: string;
  durationMs: number;
  error?: string;
}

export interface DockerLogsDTO {
  containerId: string;
  tail: number;
  logs: string;
  collectedAt: string;
}

export interface SshExecResultDTO {
  serverId: string;
  serverName: string;
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  error?: string;
}
