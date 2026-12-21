import { eq } from 'drizzle-orm';
import type { Client } from 'ssh2';
import type {
  DockerActionResultDTO,
  DockerContainerAction,
  DockerContainerDTO,
  DockerContainerState,
  DockerLogsDTO,
  ServerDockerListDTO,
  ServerMetricsSnapshot,
  SshAuditLogDTO,
} from '../../../shared/types.js';
import { db } from '../db/index.js';
import { parseServerMetrics } from '../db/mappers.js';
import { servers, type ServerRow } from '../db/schema.js';
import {
  createSshClient,
  recordSshAudit,
  runRemoteCommand,
  safeCloseClient,
} from './sshManager.js';

const CONTAINER_REF_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

const VALID_DOCKER_ACTIONS = new Set<DockerContainerAction>([
  'start',
  'stop',
  'restart',
]);

const VALID_CONTAINER_STATES = new Set<DockerContainerState>([
  'running',
  'exited',
  'paused',
  'restarting',
  'created',
  'dead',
  'unknown',
]);

const DOCKER_LIST_TIMEOUT_MS = 20_000;
const DOCKER_LIST_MAX_BYTES = 512 * 1024;
const DOCKER_ACTION_TIMEOUT_MS = 25_000;
const DOCKER_ACTION_MAX_BYTES = 64 * 1024;
const DOCKER_LOGS_TIMEOUT_MS = 15_000;
const DOCKER_LOGS_MAX_BYTES = 128 * 1024;

const PS_START_MARKER = '___FLYNAV_PS_START___';
const PS_END_MARKER = '___FLYNAV_PS_END___';
const STATS_START_MARKER = '___FLYNAV_STATS_START___';
const STATS_END_MARKER = '___FLYNAV_STATS_END___';

export const DOCKER_LIST_SCRIPT = [
  "sh -s <<'__FLYNAV_DOCKER_LIST_EOF__'",
  'DOCKER_CMD=""',
  'if command -v docker >/dev/null 2>&1; then',
  '  if docker info >/dev/null 2>&1; then',
  '    DOCKER_CMD="docker"',
  '  elif sudo -n docker info >/dev/null 2>&1; then',
  '    DOCKER_CMD="sudo -n docker"',
  '  fi',
  'fi',
  'if [ -z "$DOCKER_CMD" ]; then',
  '  echo "FLYNAV_DOCKER_UNAVAILABLE"',
  '  exit 0',
  'fi',
  'echo "FLYNAV_DOCKER_CMD=$DOCKER_CMD"',
  `echo "${PS_START_MARKER}"`,
  '$DOCKER_CMD ps -a --no-trunc --format \'{{json .}}\' 2>/dev/null',
  `echo "${PS_END_MARKER}"`,
  'RUNNING_COUNT=$($DOCKER_CMD ps -q 2>/dev/null | wc -l | tr -d \'[:space:]\')',
  'if [ "${RUNNING_COUNT:-0}" -gt 0 ] 2>/dev/null; then',
  `  echo "${STATS_START_MARKER}"`,
  '  $DOCKER_CMD stats --no-stream --format \'{{json .}}\' 2>/dev/null',
  `  echo "${STATS_END_MARKER}"`,
  'fi',
  '__FLYNAV_DOCKER_LIST_EOF__',
].join('\n');

export function isValidContainerRef(ref: string): boolean {
  return CONTAINER_REF_REGEX.test(ref);
}

function assertValidContainerRef(ref: string): string {
  if (!isValidContainerRef(ref)) {
    throw new Error('Invalid Docker container ID or name');
  }
  return ref;
}

function assertValidDockerAction(action: string): DockerContainerAction {
  if (!VALID_DOCKER_ACTIONS.has(action as DockerContainerAction)) {
    throw new Error('Invalid Docker container action');
  }
  return action as DockerContainerAction;
}

export function buildDockerActionScript(
  action: DockerContainerAction,
  containerId: string
): string {
  const safeAction = assertValidDockerAction(action);
  const safeContainerId = assertValidContainerRef(containerId);

  return [
    "sh -s <<'__FLYNAV_DOCKER_ACTION_EOF__'",
    'DOCKER_CMD=""',
    'if command -v docker >/dev/null 2>&1; then',
    '  if docker info >/dev/null 2>&1; then',
    '    DOCKER_CMD="docker"',
    '  elif sudo -n docker info >/dev/null 2>&1; then',
    '    DOCKER_CMD="sudo -n docker"',
    '  fi',
    'fi',
    'if [ -z "$DOCKER_CMD" ]; then',
    '  echo "Docker is not available on this server" >&2',
    '  exit 127',
    'fi',
    `$DOCKER_CMD ${safeAction} -- '${safeContainerId}'`,
    '__FLYNAV_DOCKER_ACTION_EOF__',
  ].join('\n');
}

export function buildDockerLogsScript(
  containerId: string,
  safeTail: number
): string {
  const safeContainerId = assertValidContainerRef(containerId);
  const clampedTail = Math.max(10, Math.min(1000, Math.trunc(safeTail)));

  return [
    "sh -s <<'__FLYNAV_DOCKER_LOGS_EOF__'",
    'DOCKER_CMD=""',
    'if command -v docker >/dev/null 2>&1; then',
    '  if docker info >/dev/null 2>&1; then',
    '    DOCKER_CMD="docker"',
    '  elif sudo -n docker info >/dev/null 2>&1; then',
    '    DOCKER_CMD="sudo -n docker"',
    '  fi',
    'fi',
    'if [ -z "$DOCKER_CMD" ]; then',
    '  echo "Docker is not available on this server" >&2',
    '  exit 127',
    'fi',
    `$DOCKER_CMD logs --tail ${clampedTail} --timestamps -- '${safeContainerId}' 2>&1`,
    '__FLYNAV_DOCKER_LOGS_EOF__',
  ].join('\n');
}

function readStringField(
  record: Record<string, unknown>,
  ...keys: string[]
): string {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.length > 0) {
      return val;
    }
  }
  return '';
}

function stripLeadingSlash(name: string): string {
  return name.replace(/^\/+/, '');
}

function extractSectionLines(
  stdout: string,
  startMarker: string,
  endMarker: string
): string[] {
  const lines = stdout.split(/\r?\n/);
  const result: string[] = [];
  let inSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === startMarker) {
      inSection = true;
      continue;
    }
    if (trimmed === endMarker) {
      inSection = false;
      continue;
    }
    if (inSection && trimmed.length > 0) {
      result.push(trimmed);
    }
  }

  return result;
}

function parseJsonLines(lines: string[]): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  for (const line of lines) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        records.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore non-JSON or malformed output lines
    }
  }
  return records;
}

function normalizeContainerState(
  rawState: string,
  rawStatus: string
): DockerContainerState {
  const loweredState = rawState.trim().toLowerCase();
  if (VALID_CONTAINER_STATES.has(loweredState as DockerContainerState)) {
    return loweredState as DockerContainerState;
  }

  const loweredStatus = rawStatus.trim().toLowerCase();
  if (loweredStatus.includes('(paused)') || loweredStatus.startsWith('paused')) {
    return 'paused';
  }
  if (loweredStatus.startsWith('restarting')) {
    return 'restarting';
  }
  if (loweredStatus.startsWith('up')) {
    return 'running';
  }
  if (loweredStatus.startsWith('exited')) {
    return 'exited';
  }
  if (loweredStatus.startsWith('created')) {
    return 'created';
  }
  if (loweredStatus.startsWith('dead')) {
    return 'dead';
  }

  return 'unknown';
}

function extractComposeProject(labelsRaw: string): string {
  if (!labelsRaw) return '';
  const prefix = 'com.docker.compose.project=';
  for (const part of labelsRaw.split(',')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
  }
  return '';
}

function parsePercentValue(raw: string): number | null {
  const cleaned = raw.trim().replace(/%$/, '').trim();
  if (!cleaned || cleaned === '--' || cleaned.toUpperCase() === 'N/A') {
    return null;
  }
  const value = Number.parseFloat(cleaned);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

function parsePidsValue(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return Number.isFinite(value) ? value : null;
}

function syncServerDockerMetrics(
  serverId: string,
  dockerRunning: number,
  dockerTotal: number
): void {
  try {
    const latest = db
      .select({ lastMetricsJson: servers.lastMetricsJson })
      .from(servers)
      .where(eq(servers.id, serverId))
      .get();

    const existingMetrics: ServerMetricsSnapshot | null = parseServerMetrics(
      latest?.lastMetricsJson ?? null
    );
    if (!existingMetrics) return;

    const updatedMetrics: ServerMetricsSnapshot = {
      ...existingMetrics,
      dockerRunning,
      dockerTotal,
    };

    db.update(servers)
      .set({
        lastMetricsJson: JSON.stringify(updatedMetrics),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(servers.id, serverId))
      .run();
  } catch (err) {
    console.error('[FlyNav Docker] Failed to sync docker metrics snapshot:', err);
  }
}

export function parseDockerListOutput(
  stdout: string,
  collectedAt: string
): ServerDockerListDTO {
  const lines = stdout.split(/\r?\n/);

  let unavailable = false;
  let dockerCmd: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === 'FLYNAV_DOCKER_UNAVAILABLE') {
      unavailable = true;
      break;
    }
    if (trimmed.startsWith('FLYNAV_DOCKER_CMD=')) {
      const cmd = trimmed.slice('FLYNAV_DOCKER_CMD='.length).trim();
      dockerCmd = cmd || null;
    }
  }

  if (unavailable || !dockerCmd) {
    return {
      available: false,
      dockerCmd: null,
      error: unavailable
        ? 'Docker is not installed or inaccessible for this SSH user'
        : 'Failed to detect Docker daemon on remote server',
      containers: [],
      running: 0,
      stopped: 0,
      total: 0,
      collectedAt,
    };
  }

  const psRecords = parseJsonLines(
    extractSectionLines(stdout, PS_START_MARKER, PS_END_MARKER)
  );
  const statRecords = parseJsonLines(
    extractSectionLines(stdout, STATS_START_MARKER, STATS_END_MARKER)
  );

  const statsMap = new Map<string, Record<string, unknown>>();
  for (const stat of statRecords) {
    const statId = readStringField(stat, 'ID', 'Container').trim();
    if (statId) {
      statsMap.set(statId, stat);
      if (statId.length >= 12) {
        statsMap.set(statId.slice(0, 12), stat);
      }
    }
    const statName = stripLeadingSlash(readStringField(stat, 'Name').trim());
    if (statName) {
      statsMap.set(`name:${statName}`, stat);
    }
  }

  const containers: DockerContainerDTO[] = [];
  for (const ps of psRecords) {
    const id = readStringField(ps, 'ID').trim();
    if (!id) continue;

    const shortId = id.slice(0, 12);
    const rawNames = readStringField(ps, 'Names', 'Name').trim();
    const firstName = rawNames.split(',')[0]?.trim() ?? '';
    const name = stripLeadingSlash(firstName) || shortId;

    const stat =
      statsMap.get(id) ??
      statsMap.get(shortId) ??
      statsMap.get(`name:${name}`);

    const status = readStringField(ps, 'Status').trim();
    const state = normalizeContainerState(readStringField(ps, 'State'), status);

    containers.push({
      id,
      shortId,
      name,
      image: readStringField(ps, 'Image').trim(),
      state,
      status,
      ports: readStringField(ps, 'Ports').trim(),
      createdAt: readStringField(ps, 'CreatedAt', 'RunningFor').trim(),
      composeProject: extractComposeProject(readStringField(ps, 'Labels')),
      cpuPercent: stat ? parsePercentValue(readStringField(stat, 'CPUPerc')) : null,
      memUsage: stat ? readStringField(stat, 'MemUsage').trim() : '',
      memPercent: stat ? parsePercentValue(readStringField(stat, 'MemPerc')) : null,
      netIO: stat ? readStringField(stat, 'NetIO').trim() : '',
      blockIO: stat ? readStringField(stat, 'BlockIO').trim() : '',
      pids: stat ? parsePidsValue(readStringField(stat, 'PIDs')) : null,
    });
  }

  containers.sort((a, b) => {
    const aActive = a.state === 'running' || a.state === 'restarting' ? 0 : 1;
    const bActive = b.state === 'running' || b.state === 'restarting' ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return a.name.localeCompare(b.name);
  });

  const total = containers.length;
  const running = containers.filter(
    (c) => c.state === 'running' || c.state === 'restarting'
  ).length;
  const stopped = total - running;

  return {
    available: true,
    dockerCmd,
    containers,
    running,
    stopped,
    total,
    collectedAt,
  };
}

export async function listServerDockerContainers(
  serverRow: ServerRow
): Promise<ServerDockerListDTO> {
  const collectedAt = new Date().toISOString();
  let client: Client | null = null;

  try {
    const conn = await createSshClient(serverRow);
    client = conn.client;

    const res = await runRemoteCommand(
      client,
      DOCKER_LIST_SCRIPT,
      DOCKER_LIST_TIMEOUT_MS,
      DOCKER_LIST_MAX_BYTES
    );

    const parsed = parseDockerListOutput(res.stdout, collectedAt);
    if (parsed.available) {
      syncServerDockerMetrics(serverRow.id, parsed.running, parsed.total);
    }

    return parsed;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to list Docker containers';
    return {
      available: false,
      dockerCmd: null,
      error: message.slice(0, 300),
      containers: [],
      running: 0,
      stopped: 0,
      total: 0,
      collectedAt,
    };
  } finally {
    safeCloseClient(client);
  }
}

export async function controlServerDockerContainer(
  serverRow: ServerRow,
  containerId: string,
  action: DockerContainerAction,
  adminUsername: string
): Promise<DockerActionResultDTO> {
  const safeContainerId = assertValidContainerRef(containerId);
  const safeAction = assertValidDockerAction(action);

  const auditAction = `docker_${safeAction}` as SshAuditLogDTO['action'];
  const auditCommand = `docker ${safeAction} ${safeContainerId}`;
  const script = buildDockerActionScript(safeAction, safeContainerId);
  const start = Date.now();
  let client: Client | null = null;

  try {
    const conn = await createSshClient(serverRow);
    client = conn.client;

    const res = await runRemoteCommand(
      client,
      script,
      DOCKER_ACTION_TIMEOUT_MS,
      DOCKER_ACTION_MAX_BYTES
    );

    recordSshAudit({
      serverId: serverRow.id,
      serverName: serverRow.name,
      username: adminUsername,
      action: auditAction,
      command: auditCommand,
      exitCode: res.exitCode,
    });

    const isSuccess = res.exitCode === 0;
    const result: DockerActionResultDTO = {
      ok: isSuccess,
      containerId: safeContainerId,
      action: safeAction,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: Math.max(1, Date.now() - start),
    };

    if (!isSuccess) {
      result.error = (
        res.stderr ||
        res.stdout ||
        `Docker ${safeAction} exited with code ${res.exitCode ?? 'unknown'}`
      )
        .trim()
        .slice(0, 300);
    }

    return result;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : `Failed to ${safeAction} container`;

    recordSshAudit({
      serverId: serverRow.id,
      serverName: serverRow.name,
      username: adminUsername,
      action: auditAction,
      command: auditCommand,
      exitCode: -1,
    });

    return {
      ok: false,
      containerId: safeContainerId,
      action: safeAction,
      stdout: '',
      stderr: '',
      durationMs: Math.max(1, Date.now() - start),
      error: message.slice(0, 300),
    };
  } finally {
    safeCloseClient(client);
  }
}

export async function getServerDockerLogs(
  serverRow: ServerRow,
  containerId: string,
  tail = 200
): Promise<DockerLogsDTO> {
  const safeContainerId = assertValidContainerRef(containerId);
  const parsedTail = Number.isFinite(tail) ? Math.trunc(tail) : 200;
  const safeTail = Math.max(10, Math.min(1000, parsedTail));

  const script = buildDockerLogsScript(safeContainerId, safeTail);
  let client: Client | null = null;

  try {
    const conn = await createSshClient(serverRow);
    client = conn.client;

    const res = await runRemoteCommand(
      client,
      script,
      DOCKER_LOGS_TIMEOUT_MS,
      DOCKER_LOGS_MAX_BYTES
    );

    if (res.exitCode !== 0) {
      const errMsg = (
        res.stderr ||
        res.stdout ||
        `Failed to fetch container logs (exit code ${res.exitCode ?? 'unknown'})`
      )
        .trim()
        .slice(0, 300);
      throw new Error(errMsg);
    }

    return {
      containerId: safeContainerId,
      tail: safeTail,
      logs: res.stdout,
      collectedAt: new Date().toISOString(),
    };
  } finally {
    safeCloseClient(client);
  }
}
