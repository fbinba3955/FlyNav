import { eq, inArray } from 'drizzle-orm';
import { Client, type ConnectConfig } from 'ssh2';
import type {
  ServerMetricsSnapshot,
  ServerNodeDTO,
  SshAuditLogDTO,
  SshExecResultDTO,
} from '../../../shared/types.js';
import { db } from '../db/index.js';
import { toServerNodeDTO } from '../db/mappers.js';
import { servers, sshAuditLogs, type ServerRow } from '../db/schema.js';
import { genId } from './crypto.js';
import { decryptSecret } from './sshCrypto.js';

const SSH_READY_TIMEOUT_MS = 8_000;
const SSH_EXEC_TIMEOUT_MS = 20_000;
const SSH_MAX_OUTPUT_BYTES = 64 * 1024;
const BATCH_CONCURRENCY = 5;
const MONITOR_INTERVAL_MS = 60_000;
const MONITOR_INITIAL_DELAY_MS = 8_000;

let monitorStartupTimer: ReturnType<typeof setTimeout> | null = null;
let monitorIntervalTimer: ReturnType<typeof setInterval> | null = null;
let isMonitorRunning = false;

const METRICS_POSIX_SCRIPT = [
  "sh -s <<'__FLYNAV_METRICS_EOF__'",
  'echo "FLYNAV_OS=$(uname -sr 2>/dev/null || echo Unknown)"',
  'echo "FLYNAV_HOST=$(hostname 2>/dev/null || uname -n 2>/dev/null || echo unknown)"',
  'UP=$(awk \'{print int($1)}\' /proc/uptime 2>/dev/null || echo 0)',
  'echo "FLYNAV_UPTIME=$UP"',
  'CORES=$(nproc 2>/dev/null || grep -c "^processor" /proc/cpuinfo 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)',
  'echo "FLYNAV_CORES=$CORES"',
  'LOAD=$(awk \'{print $1,$2,$3}\' /proc/loadavg 2>/dev/null || echo "0 0 0")',
  'echo "FLYNAV_LOAD=$LOAD"',
  'if [ -r /proc/stat ]; then',
  '  S1=$(head -n 1 /proc/stat)',
  '  sleep 0.3 2>/dev/null || sleep 1',
  '  S2=$(head -n 1 /proc/stat)',
  '  CPU=$(printf "%s\\n%s\\n" "$S1" "$S2" | awk \'NR==1{i1=$5+$6;t1=0;for(i=2;i<=NF;i++)t1+=$i} NR==2{i2=$5+$6;t2=0;for(i=2;i<=NF;i++)t2+=$i;dt=t2-t1;di=i2-i1;if(dt>0)printf "%.1f",((dt-di)*100)/dt;else print "0"}\')',
  'else',
  '  CPU="0"',
  'fi',
  'echo "FLYNAV_CPU=$CPU"',
  'TEMP=""',
  'for z in /sys/class/thermal/thermal_zone*/temp; do',
  '  if [ -r "$z" ]; then',
  '    v=$(cat "$z" 2>/dev/null)',
  '    if [ -n "$v" ] && [ "$v" -gt 0 ] 2>/dev/null; then',
  '      TEMP="$v"',
  '      break',
  '    fi',
  '  fi',
  'done',
  'echo "FLYNAV_TEMP=$TEMP"',
  'if [ -r /proc/meminfo ]; then',
  '  MEM=$(awk \'/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} /^MemFree:/{f=$2} /^Buffers:/{b=$2} /^Cached:/{c=$2} END{avail=(a>0?a:(f+b+c));used=t-avail;if(used<0)used=0;printf "%d %d",int(used/1024),int(t/1024)}\' /proc/meminfo)',
  'else',
  '  MEM="0 0"',
  'fi',
  'echo "FLYNAV_MEM=$MEM"',
  'DISK=$(df -kP / 2>/dev/null | awk \'NR==2{printf "%.2f %.2f",$3/1048576,$2/1048576}\' || df -k / 2>/dev/null | awk \'NR==2{printf "%.2f %.2f",$3/1048576,$2/1048576}\' || echo "0 0")',
  'echo "FLYNAV_DISK=$DISK"',
  'DOCKER_CMD=""',
  'if command -v docker >/dev/null 2>&1; then',
  '  if docker info >/dev/null 2>&1; then',
  '    DOCKER_CMD="docker"',
  '  elif sudo -n docker info >/dev/null 2>&1; then',
  '    DOCKER_CMD="sudo -n docker"',
  '  fi',
  'fi',
  'if [ -n "$DOCKER_CMD" ]; then',
  '  DR=$($DOCKER_CMD ps -q 2>/dev/null | wc -l | tr -d " ")',
  '  DT=$($DOCKER_CMD ps -aq 2>/dev/null | wc -l | tr -d " ")',
  '  echo "FLYNAV_DOCKER=$DR $DT"',
  'fi',
  '__FLYNAV_METRICS_EOF__',
].join('\n');

export function recordSshAudit(entry: {
  serverId: string;
  serverName: string;
  username: string;
  action: SshAuditLogDTO['action'];
  command: string;
  exitCode: number | null;
}): void {
  try {
    db.insert(sshAuditLogs)
      .values({
        id: genId('aud'),
        serverId: entry.serverId,
        serverName: entry.serverName,
        username: entry.username,
        action: entry.action,
        command: entry.command.slice(0, 2000),
        exitCode: entry.exitCode,
        createdAt: new Date().toISOString(),
      })
      .run();
  } catch (err) {
    console.error('[FlyNav SSH] Failed to write audit log:', err);
  }
}

export function buildSshConnectConfig(serverRow: ServerRow): ConnectConfig {
  if (!serverRow.secretEncrypted) {
    throw new Error('Server SSH credentials are not configured');
  }

  const secret = decryptSecret(serverRow.secretEncrypted);
  const config: ConnectConfig = {
    host: serverRow.host,
    port: serverRow.port || 22,
    username: serverRow.username || 'root',
    readyTimeout: SSH_READY_TIMEOUT_MS,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 3,
  };

  if (serverRow.authType === 'privateKey') {
    config.privateKey = secret;
    if (serverRow.passphraseEncrypted) {
      config.passphrase = decryptSecret(serverRow.passphraseEncrypted);
    }
  } else {
    config.password = secret;
  }

  return config;
}

export function createSshClient(
  serverRow: ServerRow
): Promise<{ client: Client; rttMs: number }> {
  return new Promise((resolve, reject) => {
    let config: ConnectConfig;
    try {
      config = buildSshConnectConfig(serverRow);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to decrypt credentials'));
      return;
    }

    const client = new Client();
    const start = Date.now();
    let settled = false;

    const hardTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      client.destroy();
      reject(new Error(`SSH connection timed out after ${SSH_READY_TIMEOUT_MS}ms`));
    }, SSH_READY_TIMEOUT_MS + 1500);

    const cleanupListeners = () => {
      clearTimeout(hardTimer);
      client.removeListener('ready', onReady);
      client.removeListener('error', onError);
      client.removeListener('close', onClose);
    };

    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      // Keep a no-op error listener after ready so async socket errors never crash Node
      client.on('error', () => undefined);
      resolve({
        client,
        rttMs: Math.max(1, Date.now() - start),
      });
    };

    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      client.destroy();
      reject(err);
    };

    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      reject(new Error('SSH connection closed before handshake completed'));
    };

    client.on('ready', onReady);
    client.on('error', onError);
    client.on('close', onClose);

    try {
      client.connect(config);
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanupListeners();
        client.destroy();
        reject(err instanceof Error ? err : new Error('SSH connect failed'));
      }
    }
  });
}

export function runRemoteCommand(
  client: Client,
  command: string,
  timeoutMs = SSH_EXEC_TIMEOUT_MS,
  maxBytes = SSH_MAX_OUTPUT_BYTES
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        client.end();
      } catch {
        // ignore
      }
      reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    client.exec(command, (err, stream) => {
      if (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
        return;
      }

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutLen = 0;
      let stderrLen = 0;
      let stdoutTruncated = false;
      let stderrTruncated = false;

      stream.on('data', (chunk: Buffer) => {
        if (stdoutLen >= maxBytes) {
          stdoutTruncated = true;
          return;
        }
        const remaining = maxBytes - stdoutLen;
        if (chunk.length > remaining) {
          stdoutChunks.push(chunk.subarray(0, remaining));
          stdoutLen += remaining;
          stdoutTruncated = true;
        } else {
          stdoutChunks.push(chunk);
          stdoutLen += chunk.length;
        }
      });

      stream.stderr.on('data', (chunk: Buffer) => {
        if (stderrLen >= maxBytes) {
          stderrTruncated = true;
          return;
        }
        const remaining = maxBytes - stderrLen;
        if (chunk.length > remaining) {
          stderrChunks.push(chunk.subarray(0, remaining));
          stderrLen += remaining;
          stderrTruncated = true;
        } else {
          stderrChunks.push(chunk);
          stderrLen += chunk.length;
        }
      });

      stream.on('error', (streamErr: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(streamErr);
      });

      stream.on('close', (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        let stdout = Buffer.concat(stdoutChunks).toString('utf-8');
        let stderr = Buffer.concat(stderrChunks).toString('utf-8');
        if (stdoutTruncated) {
          stdout += '\n...[output truncated at 64KB]';
        }
        if (stderrTruncated) {
          stderr += '\n...[stderr truncated at 64KB]';
        }
        resolve({
          stdout,
          stderr,
          exitCode: typeof code === 'number' ? code : null,
        });
      });
    });
  });
}

export function safeCloseClient(client: Client | null): void {
  if (!client) return;
  try {
    client.end();
  } catch {
    // ignore
  }
  try {
    client.destroy();
  } catch {
    // ignore
  }
}

export async function testServerConnection(
  serverRow: ServerRow,
  adminUsername = 'admin'
): Promise<{ ok: boolean; rttMs: number; os: string; error?: string }> {
  const start = Date.now();
  let client: Client | null = null;

  try {
    const conn = await createSshClient(serverRow);
    client = conn.client;
    const res = await runRemoteCommand(client, 'uname -srm', 8_000, 4096);
    const osText = res.stdout.trim() || 'Unknown';
    const now = new Date().toISOString();

    db.update(servers)
      .set({
        lastStatus: 'online',
        lastError: null,
        lastCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(servers.id, serverRow.id))
      .run();

    recordSshAudit({
      serverId: serverRow.id,
      serverName: serverRow.name,
      username: adminUsername,
      action: 'test',
      command: 'uname -srm',
      exitCode: res.exitCode ?? 0,
    });

    return {
      ok: true,
      rttMs: conn.rttMs,
      os: osText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'SSH connection failed';
    const now = new Date().toISOString();

    db.update(servers)
      .set({
        lastStatus: 'offline',
        lastError: message.slice(0, 300),
        lastCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(servers.id, serverRow.id))
      .run();

    recordSshAudit({
      serverId: serverRow.id,
      serverName: serverRow.name,
      username: adminUsername,
      action: 'test',
      command: 'uname -srm',
      exitCode: -1,
    });

    return {
      ok: false,
      rttMs: Math.max(1, Date.now() - start),
      os: '',
      error: message.slice(0, 300),
    };
  } finally {
    safeCloseClient(client);
  }
}

function parseMetricsOutput(
  stdout: string,
  rttMs: number,
  collectedAt: string
): ServerMetricsSnapshot {
  const kv = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0 && line.startsWith('FLYNAV_')) {
      kv.set(line.slice(0, idx), line.slice(idx + 1).trim());
    }
  }

  const os = kv.get('FLYNAV_OS') || 'Unknown';
  const hostname = kv.get('FLYNAV_HOST') || 'unknown';
  const uptimeSeconds = Math.max(0, Number.parseInt(kv.get('FLYNAV_UPTIME') || '0', 10) || 0);
  const cpuCores = Math.max(1, Number.parseInt(kv.get('FLYNAV_CORES') || '1', 10) || 1);

  const loadParts = (kv.get('FLYNAV_LOAD') || '0 0 0')
    .split(/\s+/)
    .map((v) => Number.parseFloat(v) || 0);
  const loadAvg: [number, number, number] = [
    Math.round((loadParts[0] || 0) * 100) / 100,
    Math.round((loadParts[1] || 0) * 100) / 100,
    Math.round((loadParts[2] || 0) * 100) / 100,
  ];

  const rawCpu = Number.parseFloat(kv.get('FLYNAV_CPU') || '0');
  const cpuPercent = Number.isFinite(rawCpu)
    ? Math.max(0, Math.min(100, Math.round(rawCpu * 10) / 10))
    : 0;

  let temperatureC: number | null = null;
  const rawTempStr = kv.get('FLYNAV_TEMP') || '';
  if (rawTempStr) {
    const rawTemp = Number.parseFloat(rawTempStr);
    if (Number.isFinite(rawTemp) && rawTemp > 0) {
      const celsius = rawTemp > 1000 ? rawTemp / 1000 : rawTemp;
      if (celsius > 0 && celsius < 150) {
        temperatureC = Math.round(celsius * 10) / 10;
      }
    }
  }

  const memParts = (kv.get('FLYNAV_MEM') || '0 0').split(/\s+/);
  const memUsedMB = Math.max(0, Number.parseInt(memParts[0] || '0', 10) || 0);
  const memTotalMB = Math.max(0, Number.parseInt(memParts[1] || '0', 10) || 0);
  const memPercent =
    memTotalMB > 0
      ? Math.max(0, Math.min(100, Math.round((memUsedMB / memTotalMB) * 1000) / 10))
      : 0;

  const diskParts = (kv.get('FLYNAV_DISK') || '0 0').split(/\s+/);
  const diskUsedGB = Math.max(0, Math.round((Number.parseFloat(diskParts[0] || '0') || 0) * 100) / 100);
  const diskTotalGB = Math.max(0, Math.round((Number.parseFloat(diskParts[1] || '0') || 0) * 100) / 100);
  const diskPercent =
    diskTotalGB > 0
      ? Math.max(0, Math.min(100, Math.round((diskUsedGB / diskTotalGB) * 1000) / 10))
      : 0;

  let dockerRunning: number | null = null;
  let dockerTotal: number | null = null;
  const dockerRaw = kv.get('FLYNAV_DOCKER');
  if (dockerRaw) {
    const dParts = dockerRaw.split(/\s+/);
    const dr = Number.parseInt(dParts[0] || '', 10);
    const dt = Number.parseInt(dParts[1] || '', 10);
    if (Number.isFinite(dr) && Number.isFinite(dt)) {
      dockerRunning = Math.max(0, dr);
      dockerTotal = Math.max(0, dt);
    }
  }

  return {
    os,
    hostname,
    uptimeSeconds,
    cpuPercent,
    cpuCores,
    loadAvg,
    temperatureC,
    memUsedMB,
    memTotalMB,
    memPercent,
    diskUsedGB,
    diskTotalGB,
    diskPercent,
    dockerRunning,
    dockerTotal,
    rttMs,
    collectedAt,
  };
}

export async function collectServerMetrics(
  serverRow: ServerRow
): Promise<ServerNodeDTO> {
  let client: Client | null = null;
  const now = new Date().toISOString();

  try {
    const conn = await createSshClient(serverRow);
    client = conn.client;
    const res = await runRemoteCommand(client, METRICS_POSIX_SCRIPT, 12_000, 16 * 1024);
    if (!res.stdout.includes('FLYNAV_OS=')) {
      throw new Error(
        (res.stderr || res.stdout || `Metrics script exited with code ${res.exitCode ?? 'unknown'}`).trim()
      );
    }
    const snapshot = parseMetricsOutput(res.stdout, conn.rttMs, now);

    db.update(servers)
      .set({
        lastStatus: 'online',
        lastMetricsJson: JSON.stringify(snapshot),
        lastError: null,
        lastCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(servers.id, serverRow.id))
      .run();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to collect metrics';
    db.update(servers)
      .set({
        lastStatus: 'offline',
        lastError: message.slice(0, 300),
        lastCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(servers.id, serverRow.id))
      .run();
  } finally {
    safeCloseClient(client);
  }

  const updated = db
    .select()
    .from(servers)
    .where(eq(servers.id, serverRow.id))
    .get();
  return toServerNodeDTO(updated ?? serverRow);
}

export async function collectAllMonitoredServers(): Promise<ServerNodeDTO[]> {
  const rows = db
    .select()
    .from(servers)
    .where(eq(servers.monitorEnabled, 1))
    .all();

  if (rows.length === 0) return [];

  const results: ServerNodeDTO[] = new Array(rows.length);
  let cursor = 0;
  const workerCount = Math.min(BATCH_CONCURRENCY, rows.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < rows.length) {
      const idx = cursor++;
      const row = rows[idx];
      if (!row) break;
      try {
        results[idx] = await collectServerMetrics(row);
      } catch {
        results[idx] = toServerNodeDTO(row);
      }
    }
  });

  await Promise.all(workers);
  return results;
}

export async function execCommandOnServer(
  serverRow: ServerRow,
  command: string,
  adminUsername: string,
  action: 'exec' | 'batch_exec' = 'exec'
): Promise<SshExecResultDTO> {
  const start = Date.now();
  let client: Client | null = null;

  try {
    const conn = await createSshClient(serverRow);
    client = conn.client;
    const res = await runRemoteCommand(
      client,
      command,
      SSH_EXEC_TIMEOUT_MS,
      SSH_MAX_OUTPUT_BYTES
    );

    recordSshAudit({
      serverId: serverRow.id,
      serverName: serverRow.name,
      username: adminUsername,
      action,
      command,
      exitCode: res.exitCode,
    });

    return {
      serverId: serverRow.id,
      serverName: serverRow.name,
      ok: res.exitCode === 0,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: Math.max(1, Date.now() - start),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'SSH command execution failed';

    recordSshAudit({
      serverId: serverRow.id,
      serverName: serverRow.name,
      username: adminUsername,
      action,
      command,
      exitCode: -1,
    });

    return {
      serverId: serverRow.id,
      serverName: serverRow.name,
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '',
      durationMs: Math.max(1, Date.now() - start),
      error: message.slice(0, 300),
    };
  } finally {
    safeCloseClient(client);
  }
}

export async function execBatchCommand(
  serverIds: string[],
  command: string,
  adminUsername: string
): Promise<SshExecResultDTO[]> {
  const uniqueIds = Array.from(new Set(serverIds));
  if (uniqueIds.length === 0) return [];

  const foundRows = db
    .select()
    .from(servers)
    .where(inArray(servers.id, uniqueIds))
    .all();
  const rowById = new Map(foundRows.map((row) => [row.id, row]));

  const results: SshExecResultDTO[] = new Array(uniqueIds.length);
  let cursor = 0;
  const workerCount = Math.min(BATCH_CONCURRENCY, uniqueIds.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < uniqueIds.length) {
      const idx = cursor++;
      const serverId = uniqueIds[idx];
      if (!serverId) break;
      const row = rowById.get(serverId);
      if (!row) {
        results[idx] = {
          serverId,
          serverName: serverId,
          ok: false,
          exitCode: null,
          stdout: '',
          stderr: '',
          durationMs: 0,
          error: 'Server not found',
        };
        continue;
      }
      results[idx] = await execCommandOnServer(row, command, adminUsername, 'batch_exec');
    }
  });

  await Promise.all(workers);
  return results;
}

export function startServerMonitorScheduler(): void {
  if (monitorStartupTimer || monitorIntervalTimer) return;

  const runSafely = async () => {
    if (isMonitorRunning) return;
    isMonitorRunning = true;
    try {
      await collectAllMonitoredServers();
    } catch (err) {
      console.error('[FlyNav SSH] Server monitor sweep error:', err);
    } finally {
      isMonitorRunning = false;
    }
  };

  monitorStartupTimer = setTimeout(() => {
    void runSafely();
  }, MONITOR_INITIAL_DELAY_MS);
  monitorStartupTimer.unref();

  monitorIntervalTimer = setInterval(() => {
    void runSafely();
  }, MONITOR_INTERVAL_MS);
  monitorIntervalTimer.unref();
}

export function stopServerMonitorScheduler(): void {
  if (monitorStartupTimer) {
    clearTimeout(monitorStartupTimer);
    monitorStartupTimer = null;
  }
  if (monitorIntervalTimer) {
    clearInterval(monitorIntervalTimer);
    monitorIntervalTimer = null;
  }
}
