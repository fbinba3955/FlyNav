import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  Eraser,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal as TerminalIcon,
  WifiOff,
} from 'lucide-react';
import type { ServerNodeDTO } from '../../../../shared/types';
import { cn } from '../../lib/utils';

export interface XTermCommandTrigger {
  seq: number;
  command: string;
}

export interface XTermPanelProps {
  server: ServerNodeDTO;
  commandTrigger?: XTermCommandTrigger | null;
  onSessionEnded?: () => void;
  /** Optional visibility hint when multiple terminal tabs stay mounted */
  active?: boolean;
}

type TunnelStatus = 'connecting' | 'connected' | 'closed';

type ServerWsMessage =
  | {
      type: 'status';
      status: TunnelStatus;
      message?: string;
    }
  | {
      type: 'output';
      data: string;
    }
  | {
      type: 'error';
      message: string;
    };

const OBSIDIAN_XTERM_THEME = {
  background: '#06080C',
  foreground: '#E2E8F0',
  cursor: '#34D399',
  cursorAccent: '#06080C',
  selectionBackground: 'rgba(129, 140, 248, 0.34)',
  selectionForeground: '#F8FAFC',
  black: '#0F172A',
  red: '#FB7185',
  green: '#34D399',
  yellow: '#FBBF24',
  blue: '#818CF8',
  magenta: '#C084FC',
  cyan: '#38BDF8',
  white: '#E2E8F0',
  brightBlack: '#475569',
  brightRed: '#FDA4AF',
  brightGreen: '#6EE7B7',
  brightYellow: '#FDE68A',
  brightBlue: '#A5B4FC',
  brightMagenta: '#D8B4FE',
  brightCyan: '#7DD3FC',
  brightWhite: '#F8FAFC',
};

const PING_INTERVAL_MS = 25_000;

export const XTermPanel: React.FC<XTermPanelProps> = ({
  server,
  commandTrigger = null,
  onSessionEnded,
  active = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastSeqRef = useRef<number>(0);
  const onSessionEndedRef = useRef(onSessionEnded);
  const mountedRef = useRef(true);

  const [status, setStatus] = useState<TunnelStatus>('connecting');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [dimensions, setDimensions] = useState<{ cols: number; rows: number }>({
    cols: 120,
    rows: 32,
  });

  useEffect(() => {
    onSessionEndedRef.current = onSessionEnded;
  }, [onSessionEnded]);

  const sendWsPayload = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  const teardownSocket = useCallback(() => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        try {
          ws.close(1000, 'client_teardown');
        } catch {
          // Ignore close errors during teardown
        }
      }
    }
  }, []);

  const fitAndSyncSize = useCallback(() => {
    const container = containerRef.current;
    const term = termRef.current;
    const fitAddon = fitAddonRef.current;
    if (!container || !term || !fitAddon) return;
    if (container.clientWidth <= 0 || container.clientHeight <= 0) return;

    try {
      fitAddon.fit();
      const cols = Math.max(20, term.cols);
      const rows = Math.max(8, term.rows);
      setDimensions({ cols, rows });
      sendWsPayload({ type: 'resize', cols, rows });
    } catch {
      // Ignore transient layout measurements while hidden
    }
  }, [sendWsPayload]);

  const connectSocket = useCallback(
    (isReconnect = false) => {
      teardownSocket();

      const term = termRef.current;
      const fitAddon = fitAddonRef.current;
      const container = containerRef.current;

      if (
        fitAddon &&
        container &&
        container.clientWidth > 0 &&
        container.clientHeight > 0
      ) {
        try {
          fitAddon.fit();
        } catch {
          // ignore
        }
      }

      const cols = Math.max(20, term?.cols ?? 120);
      const rows = Math.max(8, term?.rows ?? 32);
      setDimensions({ cols, rows });
      setStatus('connecting');
      setStatusMessage('');

      if (term) {
        if (isReconnect) {
          term.writeln('');
          term.writeln(
            `\x1b[38;2;129;140;248m[FlyNav]\x1b[0m 正在重新建立 SSH 加密隧道 -> \x1b[1m${server.username}@${server.host}:${server.port}\x1b[0m ...`,
          );
        } else {
          term.writeln(
            `\x1b[38;2;52;211;153m[FlyNav]\x1b[0m 正在建立 SSH 加密隧道 -> \x1b[1m${server.username}@${server.host}:${server.port}\x1b[0m ...`,
          );
        }
      }

      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${protocol}://${window.location.host}/api/v1/ws/ssh?serverId=${encodeURIComponent(
        server.id,
      )}&cols=${cols}&rows=${rows}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '无法初始化 WebSocket';
        setStatus('closed');
        setStatusMessage(msg);
        term?.writeln(`\x1b[38;2;251;113;133m[错误]\x1b[0m ${msg}`);
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current || wsRef.current !== ws) return;
        // Start keepalive ping so reverse proxies do not drop idle SSH sessions
        pingTimerRef.current = window.setInterval(() => {
          sendWsPayload({ type: 'ping' });
        }, PING_INTERVAL_MS);

        // Sync latest terminal geometry immediately after open
        const currentTerm = termRef.current;
        if (currentTerm) {
          sendWsPayload({
            type: 'resize',
            cols: Math.max(20, currentTerm.cols),
            rows: Math.max(8, currentTerm.rows),
          });
        }
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current || wsRef.current !== ws) return;
        const currentTerm = termRef.current;
        if (!currentTerm) return;

        if (typeof event.data !== 'string') return;

        let parsed: ServerWsMessage | null = null;
        try {
          parsed = JSON.parse(event.data) as ServerWsMessage;
        } catch {
          currentTerm.write(event.data);
          return;
        }

        if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) return;

        if (parsed.type === 'output') {
          if (typeof parsed.data === 'string') {
            currentTerm.write(parsed.data);
          }
          return;
        }

        if (parsed.type === 'status') {
          setStatus(parsed.status);
          if (parsed.message) {
            setStatusMessage(parsed.message);
          }
          if (parsed.status === 'connected') {
            currentTerm.focus();
            fitAndSyncSize();
          } else if (parsed.status === 'closed') {
            currentTerm.writeln(
              `\r\n\x1b[38;2;148;163;184m[FlyNav] SSH 会话已结束${
                parsed.message ? `：${parsed.message}` : ''
              }\x1b[0m`,
            );
            onSessionEndedRef.current?.();
          }
          return;
        }

        if (parsed.type === 'error') {
          const msg = parsed.message || 'SSH 连接发生错误';
          setStatusMessage(msg);
          currentTerm.writeln(
            `\r\n\x1b[38;2;251;113;133m[SSH 错误]\x1b[0m ${msg}`,
          );
        }
      };

      ws.onerror = () => {
        if (!mountedRef.current || wsRef.current !== ws) return;
        setStatusMessage('WebSocket 传输异常');
      };

      ws.onclose = (event) => {
        if (!mountedRef.current || wsRef.current !== ws) return;
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        setStatus('closed');
        const reason = event.reason ? ` (${event.reason})` : '';
        setStatusMessage((prev) => prev || `连接已关闭${reason}`);
        onSessionEndedRef.current?.();
      };
    },
    [
      fitAndSyncSize,
      sendWsPayload,
      server.host,
      server.id,
      server.port,
      server.username,
      teardownSocket,
    ],
  );

  // Initialize Terminal + FitAddon + ResizeObserver + WebSocket lifecycle
  useEffect(() => {
    mountedRef.current = true;
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontSize: 13,
      lineHeight: 1.38,
      letterSpacing: 0.2,
      fontFamily:
        "'JetBrains Mono', 'Fira Code', 'SF Mono', Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
      scrollback: 5000,
      smoothScrollDuration: 90,
      allowProposedApi: false,
      theme: OBSIDIAN_XTERM_THEME,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    const dataDisposable = term.onData((data) => {
      sendWsPayload({ type: 'input', data });
    });

    const resizeDisposable = term.onResize(({ cols, rows }) => {
      setDimensions({ cols, rows });
      sendWsPayload({ type: 'resize', cols, rows });
    });

    const scheduleFit = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        fitAndSyncSize();
      });
    };

    const resizeObserver = new ResizeObserver(() => {
      scheduleFit();
    });
    resizeObserver.observe(container);

    // Initial fit before opening WebSocket so initial cols/rows are accurate
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      try {
        fitAddon.fit();
      } catch {
        // ignore
      }
    }

    connectSocket(false);

    return () => {
      mountedRef.current = false;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      resizeObserver.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      teardownSocket();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [connectSocket, fitAndSyncSize, sendWsPayload, server.id, teardownSocket]);

  // Refit & focus when tab becomes visible
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      fitAndSyncSize();
      termRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [active, fitAndSyncSize]);

  // Inject quick snippet commands directly into the active PTY tunnel
  useEffect(() => {
    if (!commandTrigger || commandTrigger.seq === lastSeqRef.current) return;
    lastSeqRef.current = commandTrigger.seq;

    const cmd = commandTrigger.command;
    if (!cmd) return;

    const sent = sendWsPayload({
      type: 'input',
      data: cmd.endsWith('\n') ? cmd : `${cmd}\n`,
    });

    if (sent) {
      termRef.current?.focus();
    } else {
      termRef.current?.writeln(
        '\r\n\x1b[38;2;251;191;36m[FlyNav]\x1b[0m 当前 SSH 隧道未连接，请点击右上角「重连」后再发送命令。',
      );
    }
  }, [commandTrigger, sendWsPayload]);

  const handleClear = useCallback(() => {
    termRef.current?.clear();
    termRef.current?.focus();
  }, []);

  const handleReconnect = useCallback(() => {
    connectSocket(true);
    termRef.current?.focus();
  }, [connectSocket]);

  return (
    <div className="xterm-preserve-dark flex h-full min-h-[460px] flex-col overflow-hidden bg-[#06080C]">
      {/* Compact Obsidian Terminal Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0B0E16]/95 px-3.5 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {/* Status Indicator */}
          <div
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
              status === 'connected' &&
                'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
              status === 'connecting' &&
                'border-amber-400/25 bg-amber-500/10 text-amber-300',
              status === 'closed' &&
                'border-rose-400/25 bg-rose-500/10 text-rose-300',
            )}
            title={statusMessage || undefined}
          >
            {status === 'connected' && (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
                <ShieldCheck className="h-3 w-3 text-emerald-400" />
                <span>已通过 SSH 加密隧道连接</span>
              </>
            )}
            {status === 'connecting' && (
              <>
                <Loader2 className="h-3 w-3 animate-spin text-amber-300" />
                <span>正在建立 SSH 隧道...</span>
              </>
            )}
            {status === 'closed' && (
              <>
                <WifiOff className="h-3 w-3 text-rose-400" />
                <span>已断开</span>
              </>
            )}
          </div>

          {/* Monospace Host Target */}
          <div className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2 py-0.5 font-mono text-[11px] text-slate-300">
            <TerminalIcon className="h-3 w-3 shrink-0 text-indigo-400" />
            <span className="truncate">
              {server.username}@{server.host}:{server.port}
            </span>
          </div>

          {server.region && (
            <span className="hidden rounded-md border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 text-[10px] font-medium text-slate-400 sm:inline-block">
              {server.region}
            </span>
          )}

          {status === 'closed' && statusMessage && (
            <span className="hidden max-w-[220px] truncate text-[11px] text-rose-300/80 xl:inline-block">
              {statusMessage}
            </span>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          <span className="hidden font-mono text-[10px] text-slate-500 tabular-nums md:inline-block">
            {dimensions.cols}×{dimensions.rows}
          </span>
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-white/[0.14] hover:bg-white/[0.07] hover:text-white"
            title="清空终端缓冲区"
          >
            <Eraser className="h-3 w-3 text-slate-400" />
            <span>清屏</span>
          </button>
          <button
            type="button"
            onClick={handleReconnect}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
              status === 'closed'
                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : 'border-indigo-400/25 bg-indigo-500/10 text-indigo-200 hover:border-indigo-400/40 hover:bg-indigo-500/20',
            )}
            title="重新建立 WebSocket SSH 隧道"
          >
            <RefreshCw
              className={cn(
                'h-3 w-3',
                status === 'connecting' && 'animate-spin',
              )}
            />
            <span>重连</span>
          </button>
        </div>
      </div>

      {/* Deep Obsidian XTerm Canvas */}
      <div
        className="xterm-preserve-dark relative flex-1 cursor-text bg-[#06080C] p-2.5"
        onClick={() => termRef.current?.focus()}
      >
        <div
          ref={containerRef}
          className="h-full min-h-[420px] w-full overflow-hidden"
        />
      </div>
    </div>
  );
};

export default XTermPanel;
