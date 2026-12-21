import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import type { ServerType } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { Client, type ClientChannel, type ConnectConfig } from 'ssh2';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../db/index.js';
import { servers, users, type ServerRow, type UserRow } from '../db/schema.js';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { verifyJwt } from './crypto.js';
import { buildSshConnectConfig, recordSshAudit } from './sshManager.js';

const SSH_WS_PATH = '/api/v1/ws/ssh';
const HEARTBEAT_INTERVAL_MS = 30_000;

interface TerminalClientMessage {
  type?: string;
  data?: unknown;
  cols?: unknown;
  rows?: unknown;
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function authenticateUpgradeRequest(req: IncomingMessage): UserRow | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const verified = verifyJwt<{ sub: string; username?: string }>(token);
  if (!verified || !verified.sub) return null;

  const user = db.select().from(users).where(eq(users.id, verified.sub)).get();
  return user ?? null;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore send errors on closing socket
    }
  }
}

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore write failure
  }
  try {
    socket.destroy();
  } catch {
    // ignore
  }
}

function startSshTerminalSession(
  ws: WebSocket,
  adminUser: UserRow,
  serverRow: ServerRow,
  initialCols: number,
  initialRows: number
): void {
  let sshClient: Client | null = null;
  let shellStream: ClientChannel | null = null;
  let openedLogged = false;
  let cleanedUp = false;
  let alive = true;

  const heartbeat = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) {
      cleanup('WebSocket closed');
      return;
    }
    if (!alive) {
      cleanup('Terminal heartbeat timeout');
      return;
    }
    alive = false;
    try {
      ws.ping();
    } catch {
      cleanup('WebSocket ping failed');
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  ws.on('pong', () => {
    alive = true;
  });

  const cleanup = (reason?: string) => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(heartbeat);

    if (openedLogged) {
      recordSshAudit({
        serverId: serverRow.id,
        serverName: serverRow.name,
        username: adminUser.username,
        action: 'terminal_close',
        command: reason || 'session closed',
        exitCode: 0,
      });
    }

    if (shellStream) {
      try {
        shellStream.end();
      } catch {
        // ignore
      }
      try {
        shellStream.close();
      } catch {
        // ignore
      }
      shellStream = null;
    }

    if (sshClient) {
      try {
        sshClient.end();
      } catch {
        // ignore
      }
      try {
        sshClient.destroy();
      } catch {
        // ignore
      }
      sshClient = null;
    }

    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      sendJson(ws, {
        type: 'status',
        status: 'closed',
        message: reason || 'Disconnected',
      });
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  };

  sendJson(ws, {
    type: 'status',
    status: 'connecting',
    message: `Connecting to ${serverRow.name} (${serverRow.host}:${serverRow.port})...`,
  });

  let config: ConnectConfig;
  try {
    config = buildSshConnectConfig(serverRow);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to decrypt SSH credentials';
    sendJson(ws, { type: 'error', message });
    cleanup(message);
    return;
  }

  sshClient = new Client();

  sshClient.on('ready', () => {
    if (cleanedUp || !sshClient) return;

    sshClient.shell(
      {
        term: 'xterm-256color',
        cols: initialCols,
        rows: initialRows,
      },
      (err, stream) => {
        if (err) {
          sendJson(ws, {
            type: 'error',
            message: err.message || 'Failed to open PTY shell',
          });
          cleanup('PTY shell open failed');
          return;
        }

        if (cleanedUp) {
          try {
            stream.end();
          } catch {
            // ignore
          }
          return;
        }

        shellStream = stream;
        openedLogged = true;
        recordSshAudit({
          serverId: serverRow.id,
          serverName: serverRow.name,
          username: adminUser.username,
          action: 'terminal_open',
          command: `pty ${initialCols}x${initialRows}`,
          exitCode: null,
        });

        sendJson(ws, {
          type: 'status',
          status: 'connected',
          message: `Connected to ${serverRow.name}`,
        });

        stream.on('data', (chunk: Buffer) => {
          sendJson(ws, { type: 'output', data: chunk.toString('utf-8') });
        });

        stream.stderr.on('data', (chunk: Buffer) => {
          sendJson(ws, { type: 'output', data: chunk.toString('utf-8') });
        });

        stream.on('error', (streamErr: Error) => {
          sendJson(ws, {
            type: 'error',
            message: streamErr.message || 'SSH stream error',
          });
          cleanup('SSH stream error');
        });

        stream.on('close', () => {
          cleanup('Remote shell closed');
        });
      }
    );
  });

  sshClient.on('error', (err: Error) => {
    sendJson(ws, {
      type: 'error',
      message: err.message || 'SSH connection error',
    });
    cleanup('SSH connection error');
  });

  sshClient.on('close', () => {
    cleanup('SSH connection closed');
  });

  ws.on('message', (raw) => {
    alive = true;
    const text =
      typeof raw === 'string'
        ? raw
        : Buffer.isBuffer(raw)
          ? raw.toString('utf-8')
          : Array.isArray(raw)
            ? Buffer.concat(raw).toString('utf-8')
            : Buffer.from(raw).toString('utf-8');

    let msg: TerminalClientMessage;
    try {
      msg = JSON.parse(text) as TerminalClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong' });
      return;
    }

    if (msg.type === 'input' && typeof msg.data === 'string') {
      if (shellStream && shellStream.writable) {
        shellStream.write(msg.data);
      }
      return;
    }

    if (msg.type === 'resize') {
      const cols = clampInt(msg.cols, 20, 400, initialCols);
      const rows = clampInt(msg.rows, 5, 200, initialRows);
      if (shellStream) {
        try {
          shellStream.setWindow(rows, cols, 0, 0);
        } catch {
          // ignore window resize errors on closing stream
        }
      }
    }
  });

  ws.on('close', () => {
    cleanup('Client disconnected');
  });

  ws.on('error', () => {
    cleanup('WebSocket error');
  });

  try {
    sshClient.connect(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to initiate SSH connection';
    sendJson(ws, { type: 'error', message });
    cleanup(message);
  }
}

export function attachSshTerminalWebSocket(httpServer: ServerType): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const nodeServer = httpServer as unknown as HttpServer;

  nodeServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url || '/', 'http://localhost');
    } catch {
      rejectUpgrade(socket, '400 Bad Request');
      return;
    }

    if (parsedUrl.pathname !== SSH_WS_PATH) {
      return;
    }

    const adminUser = authenticateUpgradeRequest(req);
    if (!adminUser) {
      rejectUpgrade(socket, '401 Unauthorized');
      return;
    }

    const serverId = parsedUrl.searchParams.get('serverId')?.trim() || '';
    const cols = clampInt(parsedUrl.searchParams.get('cols'), 20, 400, 80);
    const rows = clampInt(parsedUrl.searchParams.get('rows'), 5, 200, 24);

    wss.handleUpgrade(req, socket, head, (ws) => {
      if (!serverId) {
        sendJson(ws, { type: 'error', message: 'Missing serverId query parameter' });
        sendJson(ws, { type: 'status', status: 'closed', message: 'Missing serverId' });
        ws.close();
        return;
      }

      const serverRow = db
        .select()
        .from(servers)
        .where(eq(servers.id, serverId))
        .get();

      if (!serverRow) {
        sendJson(ws, { type: 'error', message: 'Server not found' });
        sendJson(ws, { type: 'status', status: 'closed', message: 'Server not found' });
        ws.close();
        return;
      }

      startSshTerminalSession(ws, adminUser, serverRow, cols, rows);
    });
  });

  return wss;
}
