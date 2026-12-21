import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { execSync } from 'node:child_process';
import type { SystemMetricsDTO } from '../../../shared/types.js';
import { DATA_DIR, db } from '../db/index.js';
import { healthChecks, links } from '../db/schema.js';

interface CpuTotals {
  idle: number;
  total: number;
}

function readCpuTotals(): CpuTotals {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

let prevCpuSnapshot = readCpuTotals();
let prevCpuSampleTime = Date.now();
let lastCpuUsagePercent = 0;

async function sampleCpuUsagePercent(): Promise<number> {
  const now = Date.now();
  if (now - prevCpuSampleTime < 100) {
    await new Promise((resolve) => setTimeout(resolve, 120));
  }

  const current = readCpuTotals();
  const totalDelta = current.total - prevCpuSnapshot.total;
  const idleDelta = current.idle - prevCpuSnapshot.idle;

  prevCpuSnapshot = current;
  prevCpuSampleTime = Date.now();

  if (totalDelta <= 0) {
    return lastCpuUsagePercent;
  }

  const usage = ((totalDelta - idleDelta) / totalDelta) * 100;
  lastCpuUsagePercent = Math.round(Math.min(100, Math.max(0, usage)) * 10) / 10;
  return lastCpuUsagePercent;
}

function readCpuTemperatureC(): number | null {
  const candidates = [
    '/host/thermal/thermal_zone0/temp',
    '/sys/class/thermal/thermal_zone0/temp',
  ];

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, 'utf-8').trim();
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0) {
        const celsius = value > 1000 ? value / 1000 : value;
        return Math.round(celsius * 10) / 10;
      }
    } catch {
      // ignore permission/read error
    }
  }
  return null;
}

function readMemoryMetrics(): SystemMetricsDTO['memory'] {
  const totalBytes = os.totalmem();
  let freeBytes = os.freemem();

  if (process.platform === 'linux') {
    try {
      const meminfo = fs.readFileSync('/proc/meminfo', 'utf-8');
      const totalMatch = meminfo.match(/^MemTotal:\s+(\d+)\s+kB/m);
      const availMatch = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
      if (totalMatch && availMatch) {
        const procTotal = Number(totalMatch[1]) * 1024;
        const procAvail = Number(availMatch[1]) * 1024;
        if (procTotal > 0 && procAvail >= 0) {
          const procUsed = Math.max(0, procTotal - procAvail);
          return {
            totalBytes: procTotal,
            usedBytes: procUsed,
            freeBytes: procAvail,
            usagePercent: Math.round((procUsed / procTotal) * 1000) / 10,
          };
        }
      }
    } catch {
      // fallback to os module
    }
  } else if (process.platform === 'darwin') {
    try {
      const out = execSync('vm_stat', { encoding: 'utf-8', timeout: 800 });
      const pageSizeMatch = out.match(/page size of (\d+) bytes/i);
      const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384;
      const readPages = (label: string): number => {
        const m = out.match(new RegExp(`${label}:\\s+(\\d+)\\.`, 'i'));
        return m ? Number(m[1]) : 0;
      };
      const availPages =
        readPages('Pages free') +
        readPages('Pages inactive') +
        readPages('Pages speculative') +
        readPages('Pages purgeable');
      if (availPages > 0) {
        freeBytes = Math.min(totalBytes, availPages * pageSize);
      }
    } catch {
      // fallback to os module
    }
  }

  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usagePercent =
    totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    usagePercent,
  };
}

function readDiskMetrics(): SystemMetricsDTO['disk'] {
  const targetPath = process.env.HOST_ROOT_PATH?.trim() || DATA_DIR;
  try {
    const stat = fs.statfsSync(targetPath);
    const blockSize = Number(stat.bsize);
    const totalBytes = Number(stat.blocks) * blockSize;
    const freeBytes = Number(stat.bavail) * blockSize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usagePercent =
      totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

    return {
      path: targetPath,
      totalBytes,
      usedBytes,
      freeBytes,
      usagePercent,
    };
  } catch {
    return null;
  }
}

function readDockerMetrics(): Promise<SystemMetricsDTO['docker']> {
  const socketPath = '/var/run/docker.sock';
  if (!fs.existsSync(socketPath)) {
    return Promise.resolve({ available: false, running: 0, total: 0 });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: SystemMetricsDTO['docker']) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const req = http.request(
      {
        socketPath,
        path: '/containers/json?all=1',
        method: 'GET',
        timeout: 1500,
      },
      (res) => {
        if (!res.statusCode || res.statusCode >= 400) {
          res.resume();
          finish({ available: false, running: 0, total: 0 });
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(
              Buffer.concat(chunks).toString('utf-8')
            ) as Array<{ State?: string }>;
            if (!Array.isArray(parsed)) {
              finish({ available: false, running: 0, total: 0 });
              return;
            }
            const total = parsed.length;
            const running = parsed.filter((c) => c.State === 'running').length;
            finish({ available: true, running, total });
          } catch {
            finish({ available: false, running: 0, total: 0 });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      finish({ available: false, running: 0, total: 0 });
    });

    req.on('error', () => {
      finish({ available: false, running: 0, total: 0 });
    });

    req.end();
  });
}

function readServicesMetrics(): SystemMetricsDTO['services'] {
  const allLinks = db.select().from(links).all();
  const allHealth = db.select().from(healthChecks).all();
  const healthMap = new Map(allHealth.map((h) => [h.linkId, h]));

  const monitoredLinks = allLinks.filter((l) => l.healthEnabled === 1);
  let online = 0;
  let latencySum = 0;
  let latencyCount = 0;

  for (const link of monitoredLinks) {
    const h = healthMap.get(link.id);
    if (h && (h.status === 'up' || h.status === 'degraded')) {
      online += 1;
      if (typeof h.latencyMs === 'number') {
        latencySum += h.latencyMs;
        latencyCount += 1;
      }
    }
  }

  return {
    total: allLinks.length,
    monitored: monitoredLinks.length,
    online,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
  };
}

export async function getSystemMetrics(): Promise<SystemMetricsDTO> {
  const cpus = os.cpus();
  const [cpuUsagePercent, docker] = await Promise.all([
    sampleCpuUsagePercent(),
    readDockerMetrics(),
  ]);
  const load = os.loadavg();

  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpu: {
      cores: cpus.length,
      model: cpus[0]?.model?.trim() || 'Unknown CPU',
      usagePercent: cpuUsagePercent,
      loadAvg: [
        Math.round((load[0] ?? 0) * 100) / 100,
        Math.round((load[1] ?? 0) * 100) / 100,
        Math.round((load[2] ?? 0) * 100) / 100,
      ],
      temperatureC: readCpuTemperatureC(),
    },
    memory: readMemoryMetrics(),
    disk: readDiskMetrics(),
    docker,
    services: readServicesMetrics(),
    collectedAt: new Date().toISOString(),
  };
}
