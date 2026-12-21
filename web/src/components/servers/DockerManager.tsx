import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Box,
  Check,
  Clock,
  Copy,
  Cpu,
  FileText,
  Filter,
  HardDrive,
  Layers,
  Loader2,
  MemoryStick,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type {
  DockerContainerAction,
  DockerContainerDTO,
  DockerContainerState,
  ServerDockerListDTO,
  ServerNodeDTO,
} from '../../../../shared/types';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { useToast } from '../Toast';

export interface DockerManagerProps {
  server: ServerNodeDTO;
  onEnterShell: (containerName: string) => void;
  onMutated?: () => void;
}

type StateFilter = 'all' | 'running' | 'stopped';
type LogTailOption = 100 | 300 | 500;

const LOG_TAIL_OPTIONS: LogTailOption[] = [100, 300, 500];

function getStateMeta(state: DockerContainerState): {
  label: string;
  dot: string;
  badge: string;
} {
  switch (state) {
    case 'running':
      return {
        label: '运行中',
        dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
        badge: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
      };
    case 'restarting':
      return {
        label: '重启中',
        dot: 'bg-amber-400 animate-pulse shadow-[0_0_8px_rgba(251,191,36,0.8)]',
        badge: 'border-amber-400/25 bg-amber-500/10 text-amber-300',
      };
    case 'paused':
      return {
        label: '已暂停',
        dot: 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.75)]',
        badge: 'border-sky-400/25 bg-sky-500/10 text-sky-300',
      };
    case 'exited':
      return {
        label: '已停止',
        dot: 'bg-slate-500',
        badge: 'border-white/[0.08] bg-white/[0.04] text-slate-400',
      };
    case 'created':
      return {
        label: '已创建',
        dot: 'bg-slate-400',
        badge: 'border-white/[0.08] bg-white/[0.04] text-slate-400',
      };
    case 'dead':
      return {
        label: '已失效',
        dot: 'bg-rose-400',
        badge: 'border-rose-400/25 bg-rose-500/10 text-rose-300',
      };
    default:
      return {
        label: '未知',
        dot: 'bg-slate-500',
        badge: 'border-white/[0.08] bg-white/[0.04] text-slate-400',
      };
  }
}

function getUsageTone(percent: number): { bar: string; text: string } {
  if (percent >= 85) {
    return { bar: 'from-rose-500 to-rose-400', text: 'text-rose-300' };
  }
  if (percent >= 60) {
    return { bar: 'from-amber-500 to-amber-300', text: 'text-amber-300' };
  }
  return { bar: 'from-emerald-500 to-teal-300', text: 'text-emerald-300' };
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function parsePortChips(ports: string): string[] {
  if (!ports || !ports.trim()) return [];
  return ports
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
}

function renderHighlightedLine(line: string, keyword: string): React.ReactNode {
  const needle = keyword.trim();
  if (!needle) return line || '\u00A0';

  const lowerLine = line.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerLine.indexOf(lowerNeedle, cursor);
  let keyCounter = 0;

  if (matchIdx === -1) return line || '\u00A0';

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(line.slice(cursor, matchIdx));
    }
    const matchedText = line.slice(matchIdx, matchIdx + needle.length);
    parts.push(
      <mark
        key={`m-${keyCounter++}`}
        className="rounded bg-amber-400/30 px-0.5 text-amber-200 ring-1 ring-amber-400/40"
      >
        {matchedText}
      </mark>,
    );
    cursor = matchIdx + needle.length;
    matchIdx = lowerLine.indexOf(lowerNeedle, cursor);
  }

  if (cursor < line.length) {
    parts.push(line.slice(cursor));
  }

  return parts;
}

const ACTION_LABELS: Record<DockerContainerAction, string> = {
  start: '启动',
  stop: '停止',
  restart: '重启',
};

export const DockerManager: React.FC<DockerManagerProps> = ({
  server,
  onEnterShell,
  onMutated,
}) => {
  const toast = useToast();

  // Container list state
  const [data, setData] = useState<ServerDockerListDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  // Filter states
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [composeFilter, setComposeFilter] = useState<string>('ALL');

  // Container actions state
  const [busyActions, setBusyActions] = useState<
    Record<string, DockerContainerAction>
  >({});
  const [confirmStopId, setConfirmStopId] = useState<string | null>(null);

  // Logs modal state
  const [logContainer, setLogContainer] = useState<DockerContainerDTO | null>(
    null,
  );
  const [logTail, setLogTail] = useState<LogTailOption>(300);
  const [logText, setLogText] = useState('');
  const [logCollectedAt, setLogCollectedAt] = useState<string | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [logKeyword, setLogKeyword] = useState('');
  const [logOnlyMatches, setLogOnlyMatches] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const logSeqRef = useRef(0);
  const logViewportRef = useRef<HTMLDivElement | null>(null);

  // Fetch container list for active server
  const fetchContainers = useCallback(
    async (serverId: string, silent = false) => {
      const seq = ++fetchSeqRef.current;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setFetchError(null);

      try {
        const res = await api.getServerDockerContainers(serverId);
        if (fetchSeqRef.current !== seq) return;
        setData(res);
      } catch (err) {
        if (fetchSeqRef.current !== seq) return;
        const msg =
          err instanceof Error ? err.message : '获取 Docker 容器列表失败';
        setFetchError(msg);
      } finally {
        if (fetchSeqRef.current === seq) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  // Reset & auto-load when switching servers
  useEffect(() => {
    setData(null);
    setFetchError(null);
    setStateFilter('all');
    setSearchQuery('');
    setComposeFilter('ALL');
    setConfirmStopId(null);
    setBusyActions({});
    setLogContainer(null);
    void fetchContainers(server.id, false);
  }, [server.id, fetchContainers]);

  // Auto-clear lightweight stop confirmation after 4.5s
  useEffect(() => {
    if (!confirmStopId) return;
    const timer = window.setTimeout(() => setConfirmStopId(null), 4500);
    return () => window.clearTimeout(timer);
  }, [confirmStopId]);

  // Load container logs when modal opens or tail changes
  const fetchContainerLogs = useCallback(
    async (container: DockerContainerDTO, tail: LogTailOption) => {
      const seq = ++logSeqRef.current;
      setLogLoading(true);
      setLogError(null);
      try {
        const res = await api.getDockerContainerLogs(
          server.id,
          container.id,
          tail,
        );
        if (logSeqRef.current !== seq) return;
        setLogText(res.logs ?? '');
        setLogCollectedAt(res.collectedAt);
        // Auto-scroll to bottom to show latest log lines
        window.requestAnimationFrame(() => {
          if (logViewportRef.current) {
            logViewportRef.current.scrollTop =
              logViewportRef.current.scrollHeight;
          }
        });
      } catch (err) {
        if (logSeqRef.current !== seq) return;
        setLogError(
          err instanceof Error ? err.message : '拉取容器日志失败',
        );
      } finally {
        if (logSeqRef.current === seq) {
          setLogLoading(false);
        }
      }
    },
    [server.id],
  );

  useEffect(() => {
    if (!logContainer) return;
    void fetchContainerLogs(logContainer, logTail);
  }, [logContainer, logTail, fetchContainerLogs]);

  // Close logs modal on Escape
  useEffect(() => {
    if (!logContainer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLogContainer(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [logContainer]);

  // Derived compose projects & filtered container list
  const containers = useMemo(() => data?.containers ?? [], [data]);

  const composeProjects = useMemo(() => {
    const set = new Set<string>();
    for (const c of containers) {
      if (c.composeProject && c.composeProject.trim()) {
        set.add(c.composeProject.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [containers]);

  const counts = useMemo(() => {
    const running =
      data?.running ?? containers.filter((c) => c.state === 'running').length;
    const total = data?.total ?? containers.length;
    const stopped = data?.stopped ?? Math.max(0, total - running);
    return { total, running, stopped };
  }, [data, containers]);

  const filteredContainers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return containers.filter((c) => {
      if (stateFilter === 'running' && c.state !== 'running') return false;
      if (stateFilter === 'stopped' && c.state === 'running') return false;
      if (
        composeFilter !== 'ALL' &&
        (c.composeProject || '').trim() !== composeFilter
      ) {
        return false;
      }
      if (q) {
        const hay = [
          c.name,
          c.shortId,
          c.image,
          c.ports,
          c.composeProject,
          c.status,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [containers, stateFilter, composeFilter, searchQuery]);

  // Container control handler
  const handleControlContainer = useCallback(
    async (container: DockerContainerDTO, action: DockerContainerAction) => {
      if (busyActions[container.id]) return;

      if (action === 'stop' && confirmStopId !== container.id) {
        setConfirmStopId(container.id);
        return;
      }

      setConfirmStopId(null);
      setBusyActions((prev) => ({ ...prev, [container.id]: action }));

      try {
        const res = await api.controlDockerContainer(
          server.id,
          container.id,
          action,
        );
        if (res.ok) {
          toast.success(
            `已${ACTION_LABELS[action]}容器「${container.name}」(${res.durationMs}ms)`,
          );
          await fetchContainers(server.id, true);
          onMutated?.();
        } else {
          toast.error(
            `${ACTION_LABELS[action]}容器「${container.name}」失败：${
              res.error || res.stderr || '命令返回非零退出码'
            }`,
          );
        }
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : `${ACTION_LABELS[action]}容器失败`,
        );
      } finally {
        setBusyActions((prev) => {
          const next = { ...prev };
          delete next[container.id];
          return next;
        });
      }
    },
    [busyActions, confirmStopId, fetchContainers, onMutated, server.id, toast],
  );

  // Open logs modal
  const handleOpenLogs = useCallback((container: DockerContainerDTO) => {
    setLogKeyword('');
    setLogOnlyMatches(false);
    setLogText('');
    setLogError(null);
    setLogCollectedAt(null);
    setLogContainer(container);
  }, []);

  // Processed log lines for modal
  const logLines = useMemo(() => {
    if (!logText) return [];
    const normalized = logText.replace(/\r\n/g, '\n');
    const raw = normalized.split('\n');
    // Remove trailing empty element caused by final newline
    if (raw.length > 1 && raw[raw.length - 1] === '') {
      raw.pop();
    }
    return raw;
  }, [logText]);

  const { displayedLogRows, matchedLineCount } = useMemo(() => {
    const needle = logKeyword.trim().toLowerCase();
    if (!needle) {
      return {
        displayedLogRows: logLines.map((text, idx) => ({
          lineNo: idx + 1,
          text,
          matched: false,
        })),
        matchedLineCount: 0,
      };
    }

    let matchCount = 0;
    const rows: Array<{ lineNo: number; text: string; matched: boolean }> = [];
    for (let i = 0; i < logLines.length; i++) {
      const text = logLines[i];
      const matched = text.toLowerCase().includes(needle);
      if (matched) matchCount++;
      if (!logOnlyMatches || matched) {
        rows.push({ lineNo: i + 1, text, matched });
      }
    }
    return { displayedLogRows: rows, matchedLineCount: matchCount };
  }, [logLines, logKeyword, logOnlyMatches]);

  const handleCopyLogs = useCallback(async () => {
    const content = logOnlyMatches
      ? displayedLogRows.map((r) => r.text).join('\n')
      : logText;
    if (!content) {
      toast.info('当前没有可复制的日志内容');
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1800);
      toast.success('已复制容器日志到剪贴板');
    } catch {
      toast.error('复制失败，请检查浏览器剪贴板权限');
    }
  }, [displayedLogRows, logOnlyMatches, logText, toast]);

  return (
    <div className="flex flex-1 flex-col">
      {/* Top Filter & Resource Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.06] bg-white/[0.015] px-4 py-3">
        {/* Left: Status Filter Capsules */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setStateFilter('all')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
              stateFilter === 'all'
                ? 'border-indigo-400/35 bg-indigo-500/18 text-indigo-100'
                : 'border-white/[0.07] bg-white/[0.025] text-slate-400 hover:border-white/[0.14] hover:text-slate-200',
            )}
          >
            <span>全部</span>
            <span className="font-mono text-[10px] tabular-nums opacity-85">
              {counts.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStateFilter('running')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
              stateFilter === 'running'
                ? 'border-emerald-400/35 bg-emerald-500/16 text-emerald-200'
                : 'border-white/[0.07] bg-white/[0.025] text-slate-400 hover:border-white/[0.14] hover:text-slate-200',
            )}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>运行中</span>
            <span className="font-mono text-[10px] tabular-nums opacity-85">
              {counts.running}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStateFilter('stopped')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
              stateFilter === 'stopped'
                ? 'border-slate-400/35 bg-white/[0.1] text-slate-100'
                : 'border-white/[0.07] bg-white/[0.025] text-slate-400 hover:border-white/[0.14] hover:text-slate-200',
            )}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
            <span>已停止</span>
            <span className="font-mono text-[10px] tabular-nums opacity-85">
              {counts.stopped}
            </span>
          </button>

          {/* Compose Project Filter (only when multiple compose projects exist) */}
          {composeProjects.length > 1 && (
            <div className="relative ml-0.5 inline-flex items-center">
              <Layers className="pointer-events-none absolute left-2.5 h-3 w-3 text-indigo-400" />
              <select
                aria-label="按 Compose 项目筛选"
                value={composeFilter}
                onChange={(e) => setComposeFilter(e.target.value)}
                className="bento-inset rounded-full py-1 pr-6 pl-7 text-xs text-slate-200 outline-none focus:border-indigo-400/45"
              >
                <option value="ALL">全部项目 ({composeProjects.length})</option>
                {composeProjects.map((proj) => (
                  <option key={proj} value={proj}>
                    {proj}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Right: Search Input + Refresh Resources */}
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2 sm:flex-initial">
          <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索容器 / 镜像 / 端口 / 项目..."
              className="bento-inset w-full rounded-xl py-1.5 pr-7 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-400/45"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-500 hover:text-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => void fetchContainers(server.id, true)}
            disabled={loading || refreshing}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-indigo-400/25 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/20 disabled:opacity-50"
          >
            <RefreshCw
              className={cn(
                'h-3.5 w-3.5',
                (loading || refreshing) && 'animate-spin',
              )}
            />
            <span>刷新资源</span>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4">
        {loading && !data ? (
          /* Elegant Loading State */
          <div className="space-y-3">
            <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
              <span>
                正在通过 SSH 采集「{server.name}」的 Docker 容器列表与实时资源占用...
              </span>
            </div>
            <div className="space-y-2.5">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bento-inset h-28 animate-pulse rounded-2xl p-4"
                />
              ))}
            </div>
          </div>
        ) : fetchError ? (
          /* Network / SSH Fetch Error State */
          <div className="flex min-h-[380px] flex-col items-center justify-center p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/25 bg-rose-500/10">
              <AlertTriangle className="h-6 w-6 text-rose-400" />
            </div>
            <h4 className="mt-3 text-sm font-semibold text-slate-100">
              无法获取「{server.name}」的容器状态
            </h4>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
              {fetchError}
            </p>
            <button
              type="button"
              onClick={() => void fetchContainers(server.id, false)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-4 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>重试采集</span>
            </button>
          </div>
        ) : data && !data.available ? (
          /* Docker Unavailable / Permission Hint State */
          <div className="flex min-h-[380px] flex-col items-center justify-center p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-500/10">
              <Box className="h-7 w-7 text-amber-300" />
            </div>
            <h4 className="mt-4 text-sm font-semibold text-slate-100">
              未检测到 Docker 或当前 SSH 用户无权访问 Docker 守护进程
            </h4>
            <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-400">
              节点「{server.name}」（<span className="font-mono">{server.username}@{server.host}</span>）
              当前无法直接执行 <span className="font-mono">docker</span> 命令。你可以将当前 SSH 用户加入{' '}
              <span className="font-mono text-amber-300">docker</span> 用户组，或配置免密{' '}
              <span className="font-mono text-amber-300">sudo docker</span> 权限后重试。
            </p>
            {data.error && (
              <div className="mt-3 max-w-lg rounded-xl border border-rose-400/20 bg-rose-500/[0.07] px-3.5 py-2 font-mono text-[11px] text-rose-300">
                {data.error}
              </div>
            )}
            <div className="xterm-preserve-dark mt-4 w-full max-w-lg space-y-2 rounded-2xl border border-white/[0.08] p-3.5 text-left font-mono text-[11px]">
              <div className="text-[10px] text-slate-400">
                # 方式一：将用户加入 docker 组（推荐，重新登录后生效）
              </div>
              <div className="select-all text-emerald-300">
                sudo usermod -aG docker {server.username || '$USER'}
              </div>
              <div className="pt-1 text-[10px] text-slate-400">
                # 方式二：配置免密 sudo docker
              </div>
              <div className="select-all break-all text-sky-300">
                echo &quot;{server.username || '$USER'} ALL=(ALL) NOPASSWD: /usr/bin/docker&quot; | sudo tee /etc/sudoers.d/flynav-docker
              </div>
            </div>
            <button
              type="button"
              onClick={() => void fetchContainers(server.id, false)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-4 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>重新检测 Docker</span>
            </button>
          </div>
        ) : containers.length === 0 ? (
          /* Available but Zero Containers */
          <div className="flex min-h-[360px] flex-col items-center justify-center p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-400/25 bg-cyan-500/10">
              <Box className="h-6 w-6 text-cyan-300" />
            </div>
            <h4 className="mt-3 text-sm font-semibold text-slate-100">
              当前节点暂无 Docker 容器
            </h4>
            <p className="mt-1 text-xs text-slate-400">
              Docker 引擎运行正常（命令：{data?.dockerCmd || 'docker'}），但尚未创建任何容器。
            </p>
          </div>
        ) : filteredContainers.length === 0 ? (
          /* Filtered Empty State */
          <div className="flex min-h-[300px] flex-col items-center justify-center p-6 text-center">
            <Filter className="h-7 w-7 text-slate-500" />
            <p className="mt-3 text-sm font-medium text-slate-200">
              当前筛选条件下无匹配容器
            </p>
            <button
              type="button"
              onClick={() => {
                setStateFilter('all');
                setSearchQuery('');
                setComposeFilter('ALL');
              }}
              className="mt-3 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              重置筛选条件
            </button>
          </div>
        ) : (
          /* Container Cards List */
          <div className="space-y-3">
            {/* Subtle Telemetry Metadata Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-slate-500">
              <span>
                显示 {filteredContainers.length} / {counts.total} 个容器
                {data?.dockerCmd ? ` · ${data.dockerCmd}` : ''}
              </span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Clock className="h-3 w-3" />
                采集于 {formatClockTime(data?.collectedAt)}
              </span>
            </div>

            {filteredContainers.map((container) => {
              const stateMeta = getStateMeta(container.state);
              const isRunning = container.state === 'running';
              const busyAction = busyActions[container.id];
              const isConfirmingStop = confirmStopId === container.id;
              const portChips = parsePortChips(container.ports);
              const cpuVal = container.cpuPercent;
              const memVal = container.memPercent;
              const cpuTone = getUsageTone(cpuVal ?? 0);
              const memTone = getUsageTone(memVal ?? 0);

              return (
                <article
                  key={container.id}
                  className={cn(
                    'rounded-2xl border p-4 transition-all',
                    isRunning
                      ? 'border-white/[0.075] bg-white/[0.022] hover:border-white/[0.14]'
                      : 'border-white/[0.055] bg-white/[0.012] opacity-85 hover:opacity-100',
                  )}
                >
                  {/* Top Row: Identity + Quick Operations */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    {/* Left Identity Info */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'h-2.5 w-2.5 shrink-0 rounded-full',
                            stateMeta.dot,
                          )}
                          title={stateMeta.label}
                        />
                        <h4 className="truncate text-sm font-semibold text-white">
                          {container.name}
                        </h4>
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium',
                            stateMeta.badge,
                          )}
                        >
                          {stateMeta.label}
                        </span>
                        <span className="rounded-md border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          {container.shortId}
                        </span>
                        {container.composeProject && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-400/25 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                            <Layers className="h-2.5 w-2.5" />
                            <span>{container.composeProject}</span>
                          </span>
                        )}
                      </div>

                      {/* Image + Uptime Status + Ports */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-4 text-[11px] text-slate-400">
                        <span
                          className="inline-flex max-w-full items-center gap-1 truncate font-mono text-slate-300"
                          title={container.image}
                        >
                          <Box className="h-3 w-3 shrink-0 text-cyan-400/80" />
                          <span className="truncate">{container.image}</span>
                        </span>
                        {container.status && (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <Clock className="h-3 w-3 shrink-0 text-slate-500" />
                            <span>{container.status}</span>
                          </span>
                        )}
                      </div>

                      {portChips.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-4">
                          <Network className="h-3 w-3 shrink-0 text-slate-500" />
                          {portChips.slice(0, 4).map((port, i) => (
                            <span
                              key={`${container.id}-p-${i}`}
                              className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                            >
                              {port}
                            </span>
                          ))}
                          {portChips.length > 4 && (
                            <span
                              title={portChips.join(', ')}
                              className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                            >
                              +{portChips.length - 4} 端口
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right Actions Toolbar */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isRunning ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleControlContainer(container, 'start')
                          }
                          disabled={Boolean(busyAction)}
                          className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/22 disabled:opacity-50"
                        >
                          {busyAction === 'start' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          <span>启动</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void handleControlContainer(container, 'restart')
                            }
                            disabled={Boolean(busyAction)}
                            className="inline-flex items-center gap-1 rounded-xl border border-indigo-400/30 bg-indigo-500/12 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/22 disabled:opacity-50"
                          >
                            {busyAction === 'restart' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCw className="h-3.5 w-3.5" />
                            )}
                            <span>重启</span>
                          </button>

                          {isConfirmingStop ? (
                            <div className="inline-flex items-center gap-1 rounded-xl border border-rose-400/45 bg-rose-500/20 px-1.5 py-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleControlContainer(container, 'stop')
                                }
                                disabled={Boolean(busyAction)}
                                className="inline-flex items-center gap-1 rounded-lg bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-rose-600 disabled:opacity-50"
                              >
                                {busyAction === 'stop' ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Square className="h-3 w-3" />
                                )}
                                <span>确认停止</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmStopId(null)}
                                aria-label="取消停止"
                                className="rounded-lg p-0.5 text-rose-200 hover:bg-rose-500/30"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void handleControlContainer(container, 'stop')
                              }
                              disabled={Boolean(busyAction)}
                              className="inline-flex items-center gap-1 rounded-xl border border-rose-400/25 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/40 hover:bg-rose-500/20 disabled:opacity-50"
                            >
                              {busyAction === 'stop' ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Square className="h-3.5 w-3.5" />
                              )}
                              <span>停止</span>
                            </button>
                          )}
                        </>
                      )}

                      {/* Container Logs */}
                      <button
                        type="button"
                        onClick={() => handleOpenLogs(container)}
                        className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.18] hover:bg-white/[0.08]"
                      >
                        <FileText className="h-3.5 w-3.5 text-amber-300" />
                        <span>日志</span>
                      </button>

                      {/* Enter Container Shell >_ */}
                      <button
                        type="button"
                        onClick={() => onEnterShell(container.name)}
                        disabled={!isRunning}
                        title={
                          isRunning
                            ? `通过 Web SSH 进入容器 ${container.name} 交互终端`
                            : '仅运行中容器可进入终端'
                        }
                        className={cn(
                          'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors',
                          isRunning
                            ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/45 hover:bg-emerald-500/20'
                            : 'cursor-not-allowed border-white/[0.05] bg-white/[0.02] text-slate-500 opacity-50',
                        )}
                      >
                        <TerminalIcon className="h-3.5 w-3.5" />
                        <span>进终端</span>
                      </button>
                    </div>
                  </div>

                  {/* Bottom Real-Time Resource Telemetry Strip */}
                  <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-white/[0.05] pt-3 sm:grid-cols-3 lg:grid-cols-5">
                    {/* CPU % + Mini Bar */}
                    <div className="bento-inset rounded-xl px-2.5 py-2">
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Cpu className="h-3 w-3 text-indigo-400" />
                          CPU
                        </span>
                        <span
                          className={cn(
                            'font-mono font-semibold tabular-nums',
                            cpuVal != null ? cpuTone.text : 'text-slate-500',
                          )}
                        >
                          {cpuVal != null ? `${cpuVal.toFixed(1)}%` : '—'}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className={cn(
                            'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                            cpuVal != null
                              ? cpuTone.bar
                              : 'from-slate-600 to-slate-600',
                          )}
                          style={{
                            width: `${
                              cpuVal != null
                                ? Math.min(100, Math.max(2, cpuVal))
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>

                    {/* Memory Usage + Percent Bar */}
                    <div className="bento-inset rounded-xl px-2.5 py-2">
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <MemoryStick className="h-3 w-3 text-emerald-400" />
                          内存
                        </span>
                        <span
                          className={cn(
                            'font-mono font-semibold tabular-nums',
                            memVal != null ? memTone.text : 'text-slate-500',
                          )}
                        >
                          {memVal != null ? `${memVal.toFixed(1)}%` : '—'}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className={cn(
                            'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                            memVal != null
                              ? memTone.bar
                              : 'from-slate-600 to-slate-600',
                          )}
                          style={{
                            width: `${
                              memVal != null
                                ? Math.min(100, Math.max(2, memVal))
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                      <div
                        className="mt-1 truncate font-mono text-[10px] text-slate-400 tabular-nums"
                        title={container.memUsage || undefined}
                      >
                        {container.memUsage || '—'}
                      </div>
                    </div>

                    {/* Network I/O */}
                    <div className="bento-inset flex flex-col justify-between rounded-xl px-2.5 py-2">
                      <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                        <ArrowUpDown className="h-3 w-3 text-sky-400" />
                        网络 I/O
                      </span>
                      <div
                        className="mt-1.5 truncate font-mono text-[11px] font-medium text-slate-200 tabular-nums"
                        title={container.netIO || undefined}
                      >
                        {container.netIO || '—'}
                      </div>
                    </div>

                    {/* Block / Disk I/O */}
                    <div className="bento-inset flex flex-col justify-between rounded-xl px-2.5 py-2">
                      <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                        <HardDrive className="h-3 w-3 text-amber-400" />
                        磁盘 I/O
                      </span>
                      <div
                        className="mt-1.5 truncate font-mono text-[11px] font-medium text-slate-200 tabular-nums"
                        title={container.blockIO || undefined}
                      >
                        {container.blockIO || '—'}
                      </div>
                    </div>

                    {/* PIDs */}
                    <div className="bento-inset col-span-2 flex flex-col justify-between rounded-xl px-2.5 py-2 sm:col-span-1">
                      <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                        <Activity className="h-3 w-3 text-cyan-400" />
                        进程 PIDs
                      </span>
                      <div className="mt-1.5 font-mono text-xs font-semibold text-slate-200 tabular-nums">
                        {container.pids != null ? container.pids : '—'}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* Container Logs Modal (High-Contrast Dark Log Viewport)              */}
      {/* =================================================================== */}
      {logContainer && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setLogContainer(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="docker-logs-title"
            className="animate-flynav-modal bento-card flex h-[84vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-white/[0.12] shadow-[0_24px_80px_-16px_rgba(0,0,0,0.92)]"
          >
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-white/[0.02] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-500/12">
                  <FileText className="h-4 w-4 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3
                      id="docker-logs-title"
                      className="truncate text-sm font-semibold text-white"
                    >
                      容器日志 · {logContainer.name}
                    </h3>
                    <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      {logContainer.shortId}
                    </span>
                  </div>
                  <p className="truncate font-mono text-[11px] text-slate-400">
                    {server.name} · {logContainer.image}
                    {logCollectedAt
                      ? ` · 更新于 ${formatClockTime(logCollectedAt)}`
                      : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLogContainer(null)}
                aria-label="关闭日志弹窗"
                className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-1.5 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Logs Control Bar: Tail 100/300/500 + Keyword Filter + Refresh + Copy */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.06] bg-white/[0.015] px-5 py-2.5">
              {/* Tail Selector */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-400">显示行数</span>
                <div className="bento-inset inline-flex items-center rounded-xl p-0.5">
                  {LOG_TAIL_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setLogTail(opt)}
                      className={cn(
                        'rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition-colors',
                        logTail === opt
                          ? 'bg-indigo-500/25 text-indigo-100'
                          : 'text-slate-400 hover:text-slate-200',
                      )}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Keyword Filter + Actions */}
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={logKeyword}
                    onChange={(e) => setLogKeyword(e.target.value)}
                    placeholder="关键词过滤高亮（如 error / warn）..."
                    className="bento-inset w-full rounded-xl py-1.5 pr-7 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-amber-400/45"
                  />
                  {logKeyword && (
                    <button
                      type="button"
                      onClick={() => setLogKeyword('')}
                      aria-label="清空关键词"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-500 hover:text-slate-200"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {logKeyword.trim() && (
                  <button
                    type="button"
                    onClick={() => setLogOnlyMatches((v) => !v)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                      logOnlyMatches
                        ? 'border-amber-400/40 bg-amber-500/18 text-amber-200'
                        : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]',
                    )}
                  >
                    <span>仅看命中</span>
                    <span className="font-mono text-[10px] tabular-nums">
                      ({matchedLineCount})
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    void fetchContainerLogs(logContainer, logTail)
                  }
                  disabled={logLoading}
                  className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.18] hover:bg-white/[0.08] disabled:opacity-50"
                >
                  <RefreshCw
                    className={cn('h-3.5 w-3.5', logLoading && 'animate-spin')}
                  />
                  <span>刷新日志</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyLogs()}
                  disabled={!logText}
                  className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/22 disabled:opacity-45"
                >
                  {copiedLogs ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>一键复制</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Dark High-Contrast Log Body (xterm-preserve-dark) */}
            <div
              ref={logViewportRef}
              className="xterm-preserve-dark flex-1 overflow-auto bg-[#06080C] p-4 font-mono text-xs leading-relaxed text-slate-200"
            >
              {logLoading && !logText ? (
                <div className="flex h-full min-h-[260px] items-center justify-center gap-2 text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
                  <span>正在拉取最近 {logTail} 行日志...</span>
                </div>
              ) : logError ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-center">
                  <AlertTriangle className="h-6 w-6 text-rose-400" />
                  <p className="text-sm text-rose-300">{logError}</p>
                </div>
              ) : displayedLogRows.length === 0 ? (
                <div className="flex h-full min-h-[260px] items-center justify-center text-slate-500">
                  {logKeyword.trim()
                    ? `未在当前 ${logLines.length} 行日志中找到包含 “${logKeyword.trim()}” 的内容`
                    : '（该容器暂无标准输出日志）'}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {displayedLogRows.map((row) => (
                    <div
                      key={row.lineNo}
                      className={cn(
                        'flex gap-3 rounded px-1.5 py-0.5 hover:bg-white/[0.04]',
                        row.matched && 'bg-amber-500/[0.09]',
                      )}
                    >
                      <span className="w-10 shrink-0 select-none text-right text-[11px] text-slate-500 tabular-nums">
                        {row.lineNo}
                      </span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-slate-200">
                        {renderHighlightedLine(row.text, logKeyword)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-white/[0.06] bg-white/[0.015] px-5 py-2.5 text-[11px] text-slate-400">
              <span className="font-mono tabular-nums">
                共 {logLines.length} 行
                {logKeyword.trim()
                  ? ` · 匹配 ${matchedLineCount} 行`
                  : ''}
              </span>
              <div className="flex items-center gap-2">
                {logContainer.state === 'running' && (
                  <button
                    type="button"
                    onClick={() => {
                      const name = logContainer.name;
                      setLogContainer(null);
                      onEnterShell(name);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20"
                  >
                    <TerminalIcon className="h-3 w-3" />
                    <span>进入容器终端</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLogContainer(null)}
                  className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1 text-[11px] text-slate-300 hover:bg-white/[0.08] hover:text-white"
                >
                  关闭
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DockerManager;
