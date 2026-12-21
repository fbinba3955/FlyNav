import { eq } from 'drizzle-orm';
import type { HealthStatus, LinkHealthDTO } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { healthChecks, links, type LinkRow } from '../db/schema.js';
import { isInternalHostname } from './meta.js';

const PROBE_TIMEOUT_MS = 3500;
const PROBE_CONCURRENCY = 6;
const INTERVAL_MS = 90_000;
const INITIAL_DELAY_MS = 3_000;

let startupTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;
let isRunningAll = false;

interface ProbeOutcome {
  status: HealthStatus;
  latencyMs: number | null;
  httpStatus: number | null;
  errorMessage: string | null;
}

function classifyHttpStatus(httpStatus: number, latencyMs: number): HealthStatus {
  if ((httpStatus >= 200 && httpStatus < 400) || httpStatus === 401 || httpStatus === 403) {
    return latencyMs > 2200 ? 'degraded' : 'up';
  }
  if (httpStatus >= 400 && httpStatus < 500) {
    return 'degraded';
  }
  return 'down';
}

async function probeUrl(targetUrl: string): Promise<ProbeOutcome> {
  const start = Date.now();
  const headers = {
    'User-Agent': 'FlyNav-HealthCheck/1.0',
    Accept: '*/*',
  };

  const attempt = async (method: 'HEAD' | 'GET'): Promise<Response> => {
    const res = await fetch(targetUrl, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers,
    });
    if (method === 'GET') {
      res.body?.cancel().catch(() => undefined);
    }
    return res;
  };

  try {
    let res: Response;
    try {
      res = await attempt('HEAD');
      if (res.status === 405 || res.status === 501 || res.status === 403) {
        res = await attempt('GET');
      }
    } catch {
      res = await attempt('GET');
    }

    const latencyMs = Math.max(1, Date.now() - start);
    const status = classifyHttpStatus(res.status, latencyMs);
    return {
      status,
      latencyMs,
      httpStatus: res.status,
      errorMessage: status === 'down' ? `HTTP ${res.status}` : null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    return {
      status: 'down',
      latencyMs: null,
      httpStatus: null,
      errorMessage: message.slice(0, 180),
    };
  }
}

async function probeLinkRow(row: LinkRow): Promise<LinkHealthDTO> {
  const allowPrivate = process.env.ALLOW_PRIVATE_NETWORK_FETCH !== 'false';
  const candidates = [row.externalUrl.trim(), row.internalUrl.trim()].filter((u) => {
    if (!u) return false;
    try {
      const parsed = new URL(u);
      if (!allowPrivate && isInternalHostname(parsed.hostname)) {
        return false;
      }
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  });

  const checkedAt = new Date().toISOString();
  if (candidates.length === 0) {
    const result: LinkHealthDTO = {
      status: 'unknown',
      latencyMs: null,
      httpStatus: null,
      errorMessage: 'No probeable URL',
      checkedAt,
    };
    upsertHealthCheck(row.id, result);
    return result;
  }

  let outcome = await probeUrl(candidates[0]);
  if (outcome.status === 'down' && candidates.length > 1) {
    const fallbackOutcome = await probeUrl(candidates[1]);
    if (fallbackOutcome.status !== 'down') {
      outcome = fallbackOutcome;
    }
  }

  const dto: LinkHealthDTO = {
    status: outcome.status,
    latencyMs: outcome.latencyMs,
    httpStatus: outcome.httpStatus,
    errorMessage: outcome.errorMessage,
    checkedAt,
  };

  upsertHealthCheck(row.id, dto);
  return dto;
}

function upsertHealthCheck(linkId: string, dto: LinkHealthDTO): void {
  const checkedAt = dto.checkedAt || new Date().toISOString();
  db.insert(healthChecks)
    .values({
      linkId,
      status: dto.status,
      latencyMs: dto.latencyMs,
      httpStatus: dto.httpStatus,
      errorMessage: dto.errorMessage,
      checkedAt,
    })
    .onConflictDoUpdate({
      target: healthChecks.linkId,
      set: {
        status: dto.status,
        latencyMs: dto.latencyMs,
        httpStatus: dto.httpStatus,
        errorMessage: dto.errorMessage,
        checkedAt,
      },
    })
    .run();
}

export async function checkSingleLink(linkId: string): Promise<LinkHealthDTO | null> {
  const row = db.select().from(links).where(eq(links.id, linkId)).get();
  if (!row) return null;
  return probeLinkRow(row);
}

export async function checkAllLinks(): Promise<Record<string, LinkHealthDTO>> {
  const monitored = db
    .select()
    .from(links)
    .where(eq(links.healthEnabled, 1))
    .all();

  const results: Record<string, LinkHealthDTO> = {};
  if (monitored.length === 0) return results;

  let cursor = 0;
  const workerCount = Math.min(PROBE_CONCURRENCY, monitored.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < monitored.length) {
      const idx = cursor++;
      const row = monitored[idx];
      if (!row) break;
      try {
        results[row.id] = await probeLinkRow(row);
      } catch {
        // never crash worker loop
      }
    }
  });

  await Promise.all(workers);
  return results;
}

export function startHealthScheduler(): void {
  if (startupTimer || intervalTimer) return;

  const runSafely = async () => {
    if (isRunningAll) return;
    isRunningAll = true;
    try {
      await checkAllLinks();
    } catch (err) {
      console.error('[FlyNav] Health check sweep error:', err);
    } finally {
      isRunningAll = false;
    }
  };

  startupTimer = setTimeout(() => {
    void runSafely();
  }, INITIAL_DELAY_MS);
  startupTimer.unref();

  intervalTimer = setInterval(() => {
    void runSafely();
  }, INTERVAL_MS);
  intervalTimer.unref();
}

export function stopHealthScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (intervalTimer) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
}
