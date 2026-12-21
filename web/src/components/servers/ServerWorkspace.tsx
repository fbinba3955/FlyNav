import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Box,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Globe,
  HardDrive,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  MemoryStick,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal as TerminalIcon,
  Thermometer,
  Trash2,
  Wifi,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AuthStatusDTO,
  ServerNodeDTO,
  SshAuditLogDTO,
  SshExecResultDTO,
  SshSnippetDTO,
} from '../../../../shared/types';
import { api } from '../../lib/api';
import { cn, formatUptime } from '../../lib/utils';
import { AppearancePopover } from '../AppearancePopover';
import { useToast } from '../Toast';
import { DockerManager } from './DockerManager';
import { ServerModal } from './ServerModal';
import { XTermPanel, type XTermCommandTrigger } from './XTermPanel';

export type ServerWorkspaceInitialTab = 'overview' | 'docker' | 'terminal';

export interface ServerWorkspaceProps {
  auth: AuthStatusDTO;
  servers: ServerNodeDTO[];
  initialServerId: string | null;
  initialTab?: ServerWorkspaceInitialTab;
  onRefreshServers: () => Promise<void>;
  onNavigateHome: () => void;
  onNavigateAdmin: () => void;
  onLogout: () => Promise<void>;
}

type WorkspaceTab = 'overview' | 'docker' | 'terminal' | 'batch' | 'audit';

interface ExecutionBatchState {
  command: string;
  executedAt: string;
  mode: 'single' | 'batch';
  results: SshExecResultDTO[];
}

const SNIPPET_CATEGORIES = ['系统', 'Docker', '网络', '日志', '维护'] as const;

function getMetricTone(percent: number): {
  bar: string;
  text: string;
  pill: string;
} {
  if (percent >= 85) {
    return {
      bar: 'from-rose-500 to-rose-400',
      text: 'text-rose-300',
      pill: 'border-rose-400/25 bg-rose-500/10 text-rose-300',
    };
  }
  if (percent >= 65) {
    return {
      bar: 'from-amber-500 to-amber-300',
      text: 'text-amber-300',
      pill: 'border-amber-400/25 bg-amber-500/10 text-amber-300',
    };
  }
  return {
    bar: 'from-emerald-500 to-teal-300',
    text: 'text-emerald-300',
    pill: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
  };
}

function formatMemGB(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0';
  const gb = mb / 1024;
  return gb >= 100 ? gb.toFixed(0) : gb.toFixed(1);
}

function formatDiskGB(gb: number): string {
  if (!Number.isFinite(gb) || gb <= 0) return '0';
  if (gb >= 1000) return `${(gb / 1024).toFixed(2)} TB`;
  return `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} GB`;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function shellQuoteContainerName(name: string): string {
  if (/^[a-zA-Z0-9_.-]+$/.test(name)) {
    return name;
  }
  return `'${name.replace(/'/g, "'\\''")}'`;
}

function getAuditActionMeta(action: SshAuditLogDTO['action']): {
  label: string;
  className: string;
} {
  switch (action) {
    case 'test':
      return {
        label: '握手测试',
        className: 'border-sky-400/25 bg-sky-500/10 text-sky-300',
      };
    case 'exec':
      return {
        label: '命令执行',
        className: 'border-indigo-400/25 bg-indigo-500/10 text-indigo-300',
      };
    case 'batch_exec':
      return {
        label: '批量执行',
        className: 'border-purple-400/25 bg-purple-500/10 text-purple-300',
      };
    case 'terminal_open':
      return {
        label: '打开终端',
        className: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
      };
    case 'terminal_close':
      return {
        label: '关闭终端',
        className: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
      };
    case 'docker_start':
      return {
        label: '启动容器',
        className: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
      };
    case 'docker_stop':
      return {
        label: '停止容器',
        className: 'border-rose-400/25 bg-rose-500/10 text-rose-300',
      };
    case 'docker_restart':
      return {
        label: '重启容器',
        className: 'border-indigo-400/25 bg-indigo-500/10 text-indigo-300',
      };
    default:
      return {
        label: action,
        className: 'border-white/10 bg-white/5 text-slate-300',
      };
  }
}

export const ServerWorkspace: React.FC<ServerWorkspaceProps> = ({
  auth,
  servers,
  initialServerId,
  initialTab = 'overview',
  onRefreshServers,
  onNavigateHome,
  onNavigateAdmin,
  onLogout,
}) => {
  const toast = useToast();

  const resolveStartServerId = useCallback((): string | null => {
    if (initialServerId && servers.some((s) => s.id === initialServerId)) {
      return initialServerId;
    }
    return servers[0]?.id ?? null;
  }, [initialServerId, servers]);

  // Selection & On-Demand Multi-Tab Terminal State (NEVER auto-connects PTY unless initialTab === 'terminal')
  const [selectedServerId, setSelectedServerId] = useState<string | null>(() =>
    resolveStartServerId(),
  );
  const [openTerminalIds, setOpenTerminalIds] = useState<string[]>(() => {
    if (initialTab !== 'terminal') return [];
    const startId = resolveStartServerId();
    return startId ? [startId] : [];
  });
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(() => {
    if (initialTab !== 'terminal') return null;
    return resolveStartServerId();
  });
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(
    () => initialTab ?? 'overview',
  );
  const [sidebarQuery, setSidebarQuery] = useState('');

  // Terminal command injection per serverId
  const commandSeqRef = useRef(0);
  const pendingTimersRef = useRef<number[]>([]);
  const [terminalTriggers, setTerminalTriggers] = useState<
    Record<string, XTermCommandTrigger>
  >({});

  // Server Modal & CRUD states
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<ServerNodeDTO | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingNodeId, setRefreshingNodeId] = useState<string | null>(null);
  const [testingNodeId, setTestingNodeId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingNodeId, setDeletingNodeId] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  // Quick Snippets State
  const [snippets, setSnippets] = useState<SshSnippetDTO[]>([]);
  const [loadingSnippets, setLoadingSnippets] = useState(false);
  const [snippetCategoryFilter, setSnippetCategoryFilter] = useState<string>('ALL');
  const [showAddSnippet, setShowAddSnippet] = useState(false);
  const [newSnippet, setNewSnippet] = useState({
    name: '',
    command: '',
    category: '系统',
    description: '',
  });
  const [creatingSnippet, setCreatingSnippet] = useState(false);
  const [deletingSnippetId, setDeletingSnippetId] = useState<string | null>(null);
  const [runningSnippetId, setRunningSnippetId] = useState<string | null>(null);

  // Execution Results State (single silent exec or multi-node batch)
  const [execBatch, setExecBatch] = useState<ExecutionBatchState | null>(null);
  const [copiedResultKey, setCopiedResultKey] = useState<string | null>(null);

  // Batch Execution Modal State
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [batchCommand, setBatchCommand] = useState('');
  const [runningBatch, setRunningBatch] = useState(false);

  // Audit Logs State
  const [auditLogs, setAuditLogs] = useState<SshAuditLogDTO[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Cleanup any delayed PTY command timers on unmount
  useEffect(() => {
    const timers = pendingTimersRef.current;
    return () => {
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  // Sync initialServerId & initialTab when navigated from dashboard
  const appliedInitRef = useRef<string>('');
  useEffect(() => {
    const key = `${initialServerId ?? ''}::${initialTab ?? 'overview'}`;
    const hasTarget =
      initialServerId && servers.some((s) => s.id === initialServerId);

    if (appliedInitRef.current === key) return;
    // Wait until servers load if an explicit initialServerId was requested
    if (initialServerId && servers.length === 0) return;

    appliedInitRef.current = key;

    const targetId = hasTarget
      ? initialServerId
      : servers[0]?.id ?? null;

    if (hasTarget) {
      setSelectedServerId(initialServerId);
    }
    setWorkspaceTab(initialTab ?? 'overview');

    if (initialTab === 'terminal' && targetId) {
      setOpenTerminalIds((prev) =>
        prev.includes(targetId) ? prev : [...prev, targetId],
      );
      setActiveTerminalId(targetId);
    }
  }, [initialServerId, initialTab, servers]);

  // Keep selectedServerId & openTerminalIds valid when server list changes (NEVER auto-populate openTerminalIds)
  useEffect(() => {
    const validIds = new Set(servers.map((s) => s.id));

    setOpenTerminalIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });

    setSelectedServerId((prev) => {
      if (prev && validIds.has(prev)) return prev;
      return servers[0]?.id ?? null;
    });

    setActiveTerminalId((prev) => {
      if (prev && validIds.has(prev)) return prev;
      return null;
    });
  }, [servers]);

  // Clear inline delete confirmation automatically after 4s
  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  // Load snippets on mount
  const loadSnippets = useCallback(async () => {
    setLoadingSnippets(true);
    try {
      const list = await api.getSshSnippets();
      setSnippets(list);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : '加载快捷运维命令失败',
      );
    } finally {
      setLoadingSnippets(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadSnippets();
  }, [loadSnippets]);

  // Load audit logs when audit tab is active
  const loadAuditLogs = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const list = await api.getSshAuditLogs();
      setAuditLogs(list.slice(0, 50));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载 SSH 审计日志失败');
    } finally {
      setLoadingAudit(false);
    }
  }, [toast]);

  useEffect(() => {
    if (workspaceTab === 'audit') {
      void loadAuditLogs();
    }
  }, [workspaceTab, loadAuditLogs]);

  // Derived stats & selections
  const onlineCount = useMemo(
    () => servers.filter((s) => s.lastStatus === 'online').length,
    [servers],
  );

  const serverMap = useMemo(() => {
    const map = new Map<string, ServerNodeDTO>();
    for (const s of servers) {
      map.set(s.id, s);
    }
    return map;
  }, [servers]);

  const selectedServer = useMemo(
    () => (selectedServerId ? serverMap.get(selectedServerId) ?? null : null),
    [selectedServerId, serverMap],
  );

  const filteredServers = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return servers;
    return servers.filter((s) => {
      const hay = [s.name, s.host, s.region, s.username, ...(s.tags || [])]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [servers, sidebarQuery]);

  const snippetCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of snippets) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [snippets]);

  const filteredSnippets = useMemo(() => {
    if (snippetCategoryFilter === 'ALL') return snippets;
    return snippets.filter((s) => s.category === snippetCategoryFilter);
  }, [snippets, snippetCategoryFilter]);

  const activeTerminalServer = useMemo(
    () => (activeTerminalId ? serverMap.get(activeTerminalId) ?? null : null),
    [activeTerminalId, serverMap],
  );

  // Dispatch a command into an open terminal (optionally delayed while PTY connects)
  const dispatchTerminalCommand = useCallback(
    (serverId: string, command: string, delayMs = 0) => {
      const fire = () => {
        commandSeqRef.current += 1;
        const seq = commandSeqRef.current;
        setTerminalTriggers((prev) => ({
          ...prev,
          [serverId]: { seq, command },
        }));
      };

      if (delayMs > 0) {
        const timerId = window.setTimeout(() => {
          pendingTimersRef.current = pendingTimersRef.current.filter(
            (id) => id !== timerId,
          );
          fire();
        }, delayMs);
        pendingTimersRef.current.push(timerId);
      } else {
        fire();
      }
    },
    [],
  );

  // Handlers
  const openCreateModal = useCallback(() => {
    setEditingServer(null);
    setServerModalOpen(true);
  }, []);

  const openEditModal = useCallback((server: ServerNodeDTO) => {
    setEditingServer(server);
    setServerModalOpen(true);
  }, []);

  const handleOpenTerminalTab = useCallback((serverId: string) => {
    setSelectedServerId(serverId);
    setOpenTerminalIds((prev) =>
      prev.includes(serverId) ? prev : [...prev, serverId],
    );
    setActiveTerminalId(serverId);
    setWorkspaceTab('terminal');
  }, []);

  const handleCloseTerminalTab = useCallback(
    (serverId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setOpenTerminalIds((prev) => {
        const idx = prev.indexOf(serverId);
        const next = prev.filter((id) => id !== serverId);
        if (activeTerminalId === serverId) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveTerminalId(fallback);
        }
        return next;
      });
    },
    [activeTerminalId],
  );

  // Switching server node NEVER opens a new SSH PTY WebSocket
  const handleSelectServer = useCallback(
    (serverId: string) => {
      setSelectedServerId(serverId);
      if (openTerminalIds.includes(serverId)) {
        setActiveTerminalId(serverId);
      }
    },
    [openTerminalIds],
  );

  // Enter Docker container interactive shell via host Web SSH terminal
  const handleEnterContainerShell = useCallback(
    (containerName: string) => {
      if (!selectedServer) return;
      const targetId = selectedServer.id;
      const safeName = shellQuoteContainerName(containerName);
      const execCmd = `docker exec -it ${safeName} sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'`;

      setOpenTerminalIds((prev) =>
        prev.includes(targetId) ? prev : [...prev, targetId],
      );
      setActiveTerminalId(targetId);
      setWorkspaceTab('terminal');
      toast.info(`正在为「${selectedServer.name}」建立终端并进入容器 ${containerName}...`);
      dispatchTerminalCommand(targetId, execCmd, 1200);
    },
    [dispatchTerminalCommand, selectedServer, toast],
  );

  // Refresh server telemetry quietly after Docker container mutations
  const handleDockerMutated = useCallback(() => {
    if (!selectedServer) return;
    void api
      .refreshServer(selectedServer.id)
      .then(() => onRefreshServers())
      .catch(() => {});
  }, [onRefreshServers, selectedServer]);

  const handleRefreshAll = useCallback(async () => {
    if (refreshingAll) return;
    setRefreshingAll(true);
    try {
      await api.refreshAllServers();
      await onRefreshServers();
      toast.success('已完成全部节点遥测刷新');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '全量刷新失败');
    } finally {
      setRefreshingAll(false);
    }
  }, [onRefreshServers, refreshingAll, toast]);

  const handleRefreshNode = useCallback(
    async (server: ServerNodeDTO) => {
      if (refreshingNodeId === server.id) return;
      setRefreshingNodeId(server.id);
      try {
        await api.refreshServer(server.id);
        await onRefreshServers();
        toast.success(`已刷新「${server.name}」遥测状态`);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : `刷新「${server.name}」失败`,
        );
      } finally {
        setRefreshingNodeId(null);
      }
    },
    [onRefreshServers, refreshingNodeId, toast],
  );

  const handleTestNode = useCallback(
    async (server: ServerNodeDTO) => {
      if (testingNodeId === server.id) return;
      setTestingNodeId(server.id);
      try {
        const res = await api.testServer(server.id);
        if (res.ok) {
          toast.success(
            `SSH 握手成功 · ${server.name} (${res.rttMs}ms${
              res.os ? ` · ${res.os}` : ''
            })`,
          );
          await onRefreshServers();
        } else {
          toast.error(
            `SSH 握手失败 · ${server.name}：${res.error || '无法建立连接'}`,
          );
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : `测试「${server.name}」失败`,
        );
      } finally {
        setTestingNodeId(null);
      }
    },
    [onRefreshServers, testingNodeId, toast],
  );

  const handleDeleteNode = useCallback(
    async (server: ServerNodeDTO) => {
      if (confirmDeleteId !== server.id) {
        setConfirmDeleteId(server.id);
        return;
      }
      setDeletingNodeId(server.id);
      try {
        await api.deleteServer(server.id);
        setConfirmDeleteId(null);
        toast.success(`已移除服务器「${server.name}」`);
        await onRefreshServers();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '删除服务器失败');
      } finally {
        setDeletingNodeId(null);
      }
    },
    [confirmDeleteId, onRefreshServers, toast],
  );

  const handleLogoutClick = useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }, [loggingOut, onLogout]);

  // Snippet actions
  const handleCreateSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newSnippet.name.trim();
    const command = newSnippet.command.trim();
    if (!name || !command) {
      toast.error('请填写命令名称与 Shell 指令');
      return;
    }
    setCreatingSnippet(true);
    try {
      await api.createSshSnippet({
        name,
        command,
        category: newSnippet.category.trim() || '系统',
        description: newSnippet.description.trim(),
      });
      setNewSnippet({ name: '', command: '', category: '系统', description: '' });
      setShowAddSnippet(false);
      await loadSnippets();
      toast.success(`已添加快捷命令「${name}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建快捷命令失败');
    } finally {
      setCreatingSnippet(false);
    }
  };

  const handleDeleteSnippet = async (snippet: SshSnippetDTO) => {
    if (deletingSnippetId === snippet.id) return;
    setDeletingSnippetId(snippet.id);
    try {
      await api.deleteSshSnippet(snippet.id);
      setSnippets((prev) => prev.filter((item) => item.id !== snippet.id));
      toast.success(`已删除命令「${snippet.name}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除命令失败');
    } finally {
      setDeletingSnippetId(null);
    }
  };

  const handleSendSnippetToTerminal = useCallback(
    (snippet: SshSnippetDTO) => {
      const targetId =
        workspaceTab === 'terminal'
          ? activeTerminalId ?? selectedServerId
          : selectedServerId ?? activeTerminalId;
      if (!targetId) {
        toast.error('请先选择一台服务器');
        return;
      }
      const targetServer = serverMap.get(targetId);
      const alreadyOpen = openTerminalIds.includes(targetId);

      if (!alreadyOpen) {
        setOpenTerminalIds((prev) => [...prev, targetId]);
        setActiveTerminalId(targetId);
        setWorkspaceTab('terminal');
        toast.info(
          `正在连接「${targetServer?.name ?? '节点'}」终端并自动执行命令...`,
        );
        dispatchTerminalCommand(targetId, snippet.command, 1200);
        return;
      }

      setActiveTerminalId(targetId);
      setWorkspaceTab('terminal');
      dispatchTerminalCommand(targetId, snippet.command, 0);
      toast.info(`已发送到终端 · ${targetServer?.name ?? ''}`);
    },
    [
      activeTerminalId,
      dispatchTerminalCommand,
      openTerminalIds,
      selectedServerId,
      serverMap,
      toast,
      workspaceTab,
    ],
  );

  const handleSilentExecSnippet = useCallback(
    async (snippet: SshSnippetDTO) => {
      if (!selectedServer) {
        toast.error('请先在左侧选择目标服务器');
        return;
      }
      if (runningSnippetId) return;
      setRunningSnippetId(snippet.id);
      try {
        const result = await api.execServerCommand(
          selectedServer.id,
          snippet.command,
        );
        setExecBatch({
          command: snippet.command,
          executedAt: new Date().toISOString(),
          mode: 'single',
          results: [result],
        });
        setWorkspaceTab('batch');
        if (result.ok) {
          toast.success(
            `执行完成 · ${selectedServer.name} (${result.durationMs}ms)`,
          );
        } else {
          toast.error(
            `执行异常 · ${selectedServer.name} (exit ${
              result.exitCode ?? 'err'
            })`,
          );
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '命令执行失败');
      } finally {
        setRunningSnippetId(null);
      }
    },
    [runningSnippetId, selectedServer, toast],
  );

  // Batch Execution Modal Handlers
  const openBatchModal = useCallback(() => {
    const onlineIds = servers
      .filter((s) => s.lastStatus === 'online')
      .map((s) => s.id);
    setBatchSelectedIds(
      onlineIds.length > 0 ? onlineIds : servers.map((s) => s.id),
    );
    setBatchModalOpen(true);
  }, [servers]);

  const toggleBatchServer = (id: string) => {
    setBatchSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleRunBatchCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = batchCommand.trim();
    if (batchSelectedIds.length === 0) {
      toast.error('请至少勾选一台目标服务器');
      return;
    }
    if (!cmd) {
      toast.error('请输入或选择要批量执行的命令');
      return;
    }
    setRunningBatch(true);
    try {
      const results = await api.batchExecCommand(batchSelectedIds, cmd);
      setExecBatch({
        command: cmd,
        executedAt: new Date().toISOString(),
        mode: 'batch',
        results,
      });
      setBatchModalOpen(false);
      setWorkspaceTab('batch');
      const okCount = results.filter((r: SshExecResultDTO) => r.ok).length;
      if (okCount === results.length) {
        toast.success(`批量执行完成：${okCount}/${results.length} 台成功`);
      } else {
        toast.info(
          `批量执行完成：${okCount} 台成功，${results.length - okCount} 台失败`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '批量执行失败');
    } finally {
      setRunningBatch(false);
    }
  };

  const handleCopyOutput = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedResultKey(key);
      window.setTimeout(() => setCopiedResultKey(null), 1600);
      toast.success('已复制终端输出');
    } catch {
      toast.error('复制失败，请检查剪贴板权限');
    }
  };

  const metrics = selectedServer?.lastMetrics ?? null;
  const cpuTone = getMetricTone(metrics?.cpuPercent ?? 0);
  const memTone = getMetricTone(metrics?.memPercent ?? 0);
  const diskTone = getMetricTone(metrics?.diskPercent ?? 0);

  return (
    <div className="obsidian-canvas relative z-10 min-h-screen text-slate-100">
      {/* Top Sticky Obsidian Studio Navigation Bar */}
      <header className="bento-glass sticky top-0 z-40 border-x-0 border-t-0">
        <div className="mx-auto flex max-w-[1720px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand Logo */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onNavigateHome}
              className="group flex items-center gap-2.5 text-left"
              title="返回 FlyNav 导航面板"
            >
              <div className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.1] bg-[#121622] shadow-[0_0_24px_-6px_rgba(99,102,241,0.55)] transition-transform group-hover:scale-105">
                <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true">
                  <defs>
                    <linearGradient
                      id="flynav-ssh-brand"
                      x1="0"
                      y1="0"
                      x2="1"
                      y2="1"
                    >
                      <stop offset="0%" stopColor="#34D399" />
                      <stop offset="100%" stopColor="#818CF8" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M16 4l11 9-11 15L5 13l11-9z"
                    fill="url(#flynav-ssh-brand)"
                    fillOpacity="0.24"
                    stroke="url(#flynav-ssh-brand)"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold tracking-tight text-white">
                    FlyNav
                  </span>
                  <span className="rounded-md border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-200">
                    Server Ops
                  </span>
                </div>
                <p className="hidden text-[11px] text-slate-500 sm:block">
                  多服务器概览 · Docker · Web SSH 中控
                </p>
              </div>
            </button>
          </div>

          {/* Center Segmented Navigation */}
          <nav
            aria-label="主视图切换"
            className="bento-inset order-3 flex w-full items-center justify-center gap-1 rounded-2xl p-1 sm:order-2 sm:w-auto"
          >
            <button
              type="button"
              onClick={onNavigateHome}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-slate-100 sm:flex-none"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>导航面板</span>
            </button>

            <button
              type="button"
              aria-current="page"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-indigo-400/30 bg-gradient-to-r from-indigo-500/20 to-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] sm:flex-none"
            >
              <Server className="h-3.5 w-3.5 text-emerald-300" />
              <span>服务器中控</span>
              <span className="rounded-full border border-emerald-400/25 bg-emerald-500/15 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-emerald-200 tabular-nums">
                {onlineCount}/{servers.length}
              </span>
            </button>

            <button
              type="button"
              onClick={onNavigateAdmin}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-slate-100 sm:flex-none"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>管理后台</span>
            </button>
          </nav>

          {/* Right Security Badge + Primary Actions */}
          <div className="order-2 flex items-center gap-2 sm:order-3">
            <div
              className="hidden items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/[0.08] px-3 py-1.5 text-[11px] font-medium text-emerald-300 xl:inline-flex"
              title="所有 SSH 私钥与密码在服务端经 AES-256-GCM 加密存储"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>AES-256-GCM 已加密</span>
            </div>

            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={refreshingAll || servers.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.16] hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-50"
              title="立即通过 SSH 采集全部服务器最新遥测"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5 text-slate-300', refreshingAll && 'animate-spin')}
              />
              <span className="hidden md:inline">全量刷新</span>
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/35 bg-gradient-to-r from-indigo-500/90 to-emerald-500/80 px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_8px_24px_-8px_rgba(99,102,241,0.72)] transition-all hover:brightness-110"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加服务器</span>
            </button>

            <AppearancePopover compact />

            <button
              type="button"
              onClick={handleLogoutClick}
              disabled={loggingOut}
              title={`退出登录 (${auth.user?.username ?? '管理员'})`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-2.5 py-1.5 text-xs text-slate-400 transition-colors hover:border-rose-400/30 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-50"
            >
              {loggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span className="hidden lg:inline">退出</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="mx-auto max-w-[1720px] px-4 py-5 sm:px-6">
        {servers.length === 0 ? (
          /* Elegant Empty-State Onboarding Card */
          <section className="animate-flynav-in mx-auto max-w-4xl py-8">
            <div className="bento-card overflow-hidden rounded-3xl p-8 text-center sm:p-10">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-indigo-400/30 bg-gradient-to-br from-indigo-500/20 via-slate-900 to-emerald-500/20 shadow-[0_0_40px_-8px_rgba(99,102,241,0.55)]">
                <Server className="h-8 w-8 text-emerald-300" />
              </div>

              <h1 className="mt-5 text-xl font-semibold tracking-tight text-white sm:text-2xl">
                接入你的第一台受管服务器
              </h1>
              <p className="mx-auto mt-2.5 max-w-xl text-sm leading-relaxed text-slate-400">
                集中掌控家庭 NAS、旁路由与海外云主机：全景监控 CPU / 内存 / 磁盘遥测、可视化管理 Docker 容器与日志、按需开启多标签 Web SSH 终端与多节点批量巡检。
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 rounded-2xl border border-indigo-400/40 bg-gradient-to-r from-indigo-500 to-emerald-500 px-6 py-2.5 text-sm font-semibold text-white shadow-[0_12px_32px_-8px_rgba(99,102,241,0.7)] transition-all hover:brightness-110"
                >
                  <Plus className="h-4 w-4" />
                  <span>添加第一台服务器</span>
                </button>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-500/[0.07] px-3.5 py-2 text-xs text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  服务端 AES-256-GCM 加密存库
                </span>
              </div>

              {/* Common Homelab / VPS Setup Hints */}
              <div className="mt-9 grid grid-cols-1 gap-3.5 text-left md:grid-cols-3">
                <div className="bento-tile rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      飞牛 NAS / fnOS
                    </span>
                    <span className="rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      LAN
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-slate-400">
                    192.168.x.x : 22 · root / admin
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    在 fnOS 系统设置中开启 SSH 后接入，实时查看 CPU 温度、存储池占用并一键启停 Docker 容器。
                  </p>
                </div>

                <div className="bento-tile rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      HomeWrt / OpenWrt
                    </span>
                    <span className="rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      LAN
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-slate-400">
                    192.168.x.1 : 22 · root
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    随时在浏览器排查旁路由 DNS / 代理日志，按需进入 Web SSH 或执行快捷运维脚本。
                  </p>
                </div>

                <div className="bento-tile rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      阿里云 / 1Panel VPS
                    </span>
                    <span className="rounded-md border border-indigo-400/25 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                      上海 / 东京
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-slate-400">
                    推荐使用 SSH 私钥认证
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    统一管理多台公网云主机，支持跨地域并发执行批量巡检指令、容器日志排查与完整审计记录。
                  </p>
                </div>
              </div>
            </div>
          </section>
        ) : (
          /* Full Multi-Server Command Center Layout */
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[292px_minmax(0,1fr)]">
            {/* Left Managed Server Sidebar */}
            <aside className="bento-card flex flex-col overflow-hidden rounded-2xl lg:sticky lg:top-[74px] lg:max-h-[calc(100vh-96px)]">
              <div className="border-b border-white/[0.06] px-4 py-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold tracking-wide text-slate-200 uppercase">
                      受管节点
                    </span>
                    <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                      {onlineCount}/{servers.length} 在线
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-slate-300 transition-colors hover:border-indigo-400/35 hover:bg-indigo-500/15 hover:text-white"
                    title="添加服务器节点"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {servers.length > 3 && (
                  <div className="relative mt-2.5">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={sidebarQuery}
                      onChange={(e) => setSidebarQuery(e.target.value)}
                      placeholder="筛选节点名 / IP / 地区..."
                      className="bento-inset w-full rounded-xl py-1.5 pr-3 pl-8 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-indigo-400/45"
                    />
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {filteredServers.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    无匹配节点
                  </div>
                ) : (
                  filteredServers.map((server) => {
                    const isSelected = server.id === selectedServerId;
                    const hasTermOpen = openTerminalIds.includes(server.id);
                    const m = server.lastMetrics;
                    const sCpu = m?.cpuPercent ?? 0;
                    const sMem = m?.memPercent ?? 0;
                    const sCpuTone = getMetricTone(sCpu);
                    const sMemTone = getMetricTone(sMem);
                    const isTesting = testingNodeId === server.id;
                    const isDeleting = deletingNodeId === server.id;
                    const isConfirmDelete = confirmDeleteId === server.id;

                    return (
                      <div
                        key={server.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectServer(server.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectServer(server.id);
                          }
                        }}
                        className={cn(
                          'group relative cursor-pointer rounded-2xl border p-3 transition-all outline-none',
                          isSelected
                            ? 'border-indigo-400/45 bg-gradient-to-b from-indigo-500/[0.12] to-slate-900/75 shadow-[0_0_0_1px_rgba(129,140,248,0.22),0_12px_28px_-14px_rgba(79,70,229,0.5)]'
                            : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.04]',
                        )}
                      >
                        {/* Top row: status dot + name + region */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={cn(
                                'mt-0.5 h-2 w-2 shrink-0 rounded-full',
                                server.lastStatus === 'online' &&
                                  'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]',
                                server.lastStatus === 'offline' &&
                                  'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]',
                                server.lastStatus === 'unknown' && 'bg-slate-500',
                              )}
                            />
                            <span className="truncate text-sm font-semibold text-white">
                              {server.name}
                            </span>
                          </div>
                          {server.region && (
                            <span
                              className={cn(
                                'shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium',
                                server.region.toUpperCase() === 'LAN'
                                  ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                                  : 'border-indigo-400/25 bg-indigo-500/10 text-indigo-300',
                              )}
                            >
                              {server.region}
                            </span>
                          )}
                        </div>

                        {/* IP & Badges */}
                        <div className="mt-1 flex items-center justify-between gap-2 pl-4 font-mono text-[11px] text-slate-400">
                          <span className="truncate">
                            {server.host}
                            {server.port !== 22 ? `:${server.port}` : ''}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {hasTermOpen && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] text-emerald-300"
                                title="终端会话已打开"
                              >
                                <TerminalIcon className="h-2.5 w-2.5" />
                                PTY
                              </span>
                            )}
                            {m?.dockerTotal != null && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded bg-cyan-500/12 px-1 py-0.5 text-[9px] text-cyan-300 tabular-nums"
                                title={`Docker 容器 ${m.dockerRunning ?? 0}/${m.dockerTotal} 运行中`}
                              >
                                <Box className="h-2.5 w-2.5" />
                                {m.dockerRunning ?? 0}/{m.dockerTotal}
                              </span>
                            )}
                            {m && (
                              <span className="text-[10px] text-slate-500 tabular-nums">
                                {m.rttMs}ms
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Micro CPU & RAM bars */}
                        <div className="mt-2.5 grid grid-cols-2 gap-2 pl-4">
                          <div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-slate-500">CPU</span>
                              <span
                                className={cn(
                                  'font-mono tabular-nums',
                                  m ? sCpuTone.text : 'text-slate-500',
                                )}
                              >
                                {m ? `${Math.round(sCpu)}%` : '—'}
                              </span>
                            </div>
                            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                              <div
                                className={cn(
                                  'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                                  m ? sCpuTone.bar : 'from-slate-600 to-slate-600',
                                )}
                                style={{
                                  width: `${m ? Math.min(100, Math.max(3, sCpu)) : 0}%`,
                                }}
                              />
                            </div>
                          </div>

                          <div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-slate-500">RAM</span>
                              <span
                                className={cn(
                                  'font-mono tabular-nums',
                                  m ? sMemTone.text : 'text-slate-500',
                                )}
                              >
                                {m ? `${Math.round(sMem)}%` : '—'}
                              </span>
                            </div>
                            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                              <div
                                className={cn(
                                  'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                                  m ? sMemTone.bar : 'from-slate-600 to-slate-600',
                                )}
                                style={{
                                  width: `${m ? Math.min(100, Math.max(3, sMem)) : 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Quick Hover / Selected Actions */}
                        <div
                          className={cn(
                            'mt-2.5 flex items-center justify-between gap-1 border-t border-white/[0.05] pt-2 transition-opacity',
                            isSelected || isConfirmDelete
                              ? 'opacity-100'
                              : 'opacity-75 group-hover:opacity-100',
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleTestNode(server)}
                              disabled={isTesting}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2 py-1 text-[10px] font-medium text-slate-300 transition-colors hover:border-emerald-400/35 hover:bg-emerald-500/10 hover:text-emerald-200 disabled:opacity-50"
                              title="测试 SSH 握手"
                            >
                              {isTesting ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <Wifi className="h-2.5 w-2.5" />
                              )}
                              <span>测试</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedServerId(server.id);
                                setWorkspaceTab('docker');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2 py-1 text-[10px] font-medium text-slate-300 transition-colors hover:border-cyan-400/35 hover:bg-cyan-500/12 hover:text-cyan-200"
                              title="管理此节点 Docker 容器"
                            >
                              <Box className="h-2.5 w-2.5" />
                              <span>容器</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleOpenTerminalTab(server.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2 py-1 text-[10px] font-medium text-slate-300 transition-colors hover:border-indigo-400/35 hover:bg-indigo-500/15 hover:text-indigo-200"
                              title="按需打开此节点 Web SSH 终端标签页"
                            >
                              <TerminalIcon className="h-2.5 w-2.5" />
                              <span>终端</span>
                            </button>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(server)}
                              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-white"
                              title="编辑节点"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteNode(server)}
                              disabled={isDeleting}
                              className={cn(
                                'rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors',
                                isConfirmDelete
                                  ? 'border border-rose-400/40 bg-rose-500/20 text-rose-200'
                                  : 'text-slate-400 hover:bg-rose-500/10 hover:text-rose-300',
                              )}
                              title={isConfirmDelete ? '再次点击确认删除' : '删除节点'}
                            >
                              {isDeleting ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : isConfirmDelete ? (
                                '确认?'
                              ) : (
                                <Trash2 className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Right Main Operations Workspace */}
            <div className="min-w-0 space-y-4">
              {/* Compact Selected Node Identity Bar */}
              {selectedServer && (
                <section className="bento-card rounded-2xl px-4 py-3.5 sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                      <span
                        className={cn(
                          'h-2.5 w-2.5 shrink-0 rounded-full',
                          selectedServer.lastStatus === 'online' &&
                            'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]',
                          selectedServer.lastStatus === 'offline' &&
                            'bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.8)]',
                          selectedServer.lastStatus === 'unknown' && 'bg-slate-500',
                        )}
                      />
                      <h2 className="truncate text-base font-semibold tracking-tight text-white">
                        {selectedServer.name}
                      </h2>
                      <span className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-xs text-slate-300">
                        {selectedServer.username}@{selectedServer.host}:
                        {selectedServer.port}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.07] bg-white/[0.025] px-2 py-0.5 text-[11px] text-slate-400">
                        {selectedServer.authType === 'privateKey' ? (
                          <>
                            <KeyRound className="h-3 w-3 text-emerald-400" />
                            <span>私钥</span>
                          </>
                        ) : (
                          <>
                            <Lock className="h-3 w-3 text-indigo-400" />
                            <span>密码</span>
                          </>
                        )}
                      </span>
                      {selectedServer.region && (
                        <span className="rounded-md border border-indigo-400/20 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                          {selectedServer.region}
                        </span>
                      )}
                      {selectedServer.tags.map((tag) => (
                        <span
                          key={tag}
                          className="hidden rounded-md border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 text-[10px] text-slate-400 sm:inline-block"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>

                    {/* Top-right Quick Node Actions */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleTestNode(selectedServer)}
                        disabled={testingNodeId === selectedServer.id}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
                      >
                        {testingNodeId === selectedServer.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Wifi className="h-3.5 w-3.5" />
                        )}
                        <span>测试握手</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRefreshNode(selectedServer)}
                        disabled={refreshingNodeId === selectedServer.id}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.16] hover:bg-white/[0.07] disabled:opacity-50"
                      >
                        <RefreshCw
                          className={cn(
                            'h-3.5 w-3.5',
                            refreshingNodeId === selectedServer.id && 'animate-spin',
                          )}
                        />
                        <span>刷新指标</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(selectedServer)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-indigo-400/35 hover:bg-indigo-500/10 hover:text-indigo-200"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>编辑节点</span>
                      </button>
                    </div>
                  </div>

                  {/* Compact Live Telemetry Ribbon when working in non-overview tabs */}
                  {workspaceTab !== 'overview' && metrics && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5 font-mono text-[11px] tabular-nums">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5',
                          cpuTone.pill,
                        )}
                      >
                        <Cpu className="h-3 w-3" />
                        CPU {metrics.cpuPercent.toFixed(1)}%
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5',
                          memTone.pill,
                        )}
                      >
                        <MemoryStick className="h-3 w-3" />
                        RAM {metrics.memPercent.toFixed(1)}% ({formatMemGB(metrics.memUsedMB)}/{formatMemGB(metrics.memTotalMB)}G)
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5',
                          diskTone.pill,
                        )}
                      >
                        <HardDrive className="h-3 w-3" />
                        磁盘 {metrics.diskPercent.toFixed(1)}%
                      </span>
                      {metrics.dockerTotal != null && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/25 bg-cyan-500/10 px-2 py-0.5 text-cyan-300">
                          <Box className="h-3 w-3" />
                          Docker {metrics.dockerRunning ?? 0}/{metrics.dockerTotal}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-slate-400">
                        <Activity className="h-3 w-3" />
                        负载 {metrics.loadAvg[0].toFixed(2)} · {metrics.rttMs}ms
                      </span>
                    </div>
                  )}

                  {selectedServer.lastError &&
                    selectedServer.lastStatus === 'offline' && (
                      <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
                        <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                        <span className="truncate">
                          最近采集异常：{selectedServer.lastError}
                        </span>
                      </div>
                    )}
                </section>
              )}

              {/* Lower Split Pane: Left 5-Tab Ops Workspace + Right Quick Snippets */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_328px] 2xl:grid-cols-[minmax(0,1fr)_356px]">
                {/* Left Wide Pane: Overview / Docker / Web SSH Terminal / Batch Results / Audit */}
                <section className="bento-card flex min-h-[600px] flex-col overflow-hidden rounded-2xl">
                  {/* Primary 5 Workspace Mode Tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* 1. Server Overview (Default) */}
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('overview')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all',
                          workspaceTab === 'overview'
                            ? 'border-indigo-400/35 bg-indigo-500/15 text-white shadow-sm'
                            : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                        )}
                      >
                        <LayoutDashboard className="h-3.5 w-3.5 text-emerald-400" />
                        <span>服务器概览</span>
                      </button>

                      {/* 2. Docker Containers */}
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('docker')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all',
                          workspaceTab === 'docker'
                            ? 'border-cyan-400/35 bg-cyan-500/15 text-white shadow-sm'
                            : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                        )}
                      >
                        <Box className="h-3.5 w-3.5 text-cyan-400" />
                        <span>Docker 容器</span>
                        {metrics?.dockerTotal != null && (
                          <span className="rounded-full bg-cyan-500/18 px-1.5 py-0.2 font-mono text-[10px] text-cyan-200 tabular-nums">
                            {metrics.dockerRunning ?? 0}
                          </span>
                        )}
                      </button>

                      {/* 3. Web SSH Terminal (On-Demand) */}
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('terminal')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all',
                          workspaceTab === 'terminal'
                            ? 'border-emerald-400/35 bg-emerald-500/15 text-white shadow-sm'
                            : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                        )}
                      >
                        <TerminalIcon className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Web SSH 终端</span>
                        {openTerminalIds.length > 0 && (
                          <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[10px] text-emerald-200 tabular-nums">
                            {openTerminalIds.length}
                          </span>
                        )}
                      </button>

                      {/* 4. Batch Execution Results */}
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('batch')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all',
                          workspaceTab === 'batch'
                            ? 'border-indigo-400/35 bg-indigo-500/15 text-white shadow-sm'
                            : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                        )}
                      >
                        <Layers className="h-3.5 w-3.5 text-indigo-400" />
                        <span>批量执行结果</span>
                        {execBatch && (
                          <span className="rounded-full bg-indigo-500/20 px-1.5 py-0.2 font-mono text-[10px] text-indigo-200 tabular-nums">
                            {execBatch.results.length}
                          </span>
                        )}
                      </button>

                      {/* 5. Audit Logs */}
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('audit')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all',
                          workspaceTab === 'audit'
                            ? 'border-amber-400/35 bg-amber-500/15 text-white shadow-sm'
                            : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                        )}
                      >
                        <History className="h-3.5 w-3.5 text-amber-400" />
                        <span>操作审计日志</span>
                      </button>
                    </div>

                    {workspaceTab === 'audit' && (
                      <button
                        type="button"
                        onClick={() => void loadAuditLogs()}
                        disabled={loadingAudit}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-white/[0.15] hover:text-white disabled:opacity-50"
                      >
                        <RefreshCw
                          className={cn('h-3 w-3', loadingAudit && 'animate-spin')}
                        />
                        <span>刷新日志</span>
                      </button>
                    )}

                    {workspaceTab === 'batch' && (
                      <button
                        type="button"
                        onClick={openBatchModal}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                      >
                        <Layers className="h-3 w-3" />
                        <span>发起批量执行</span>
                      </button>
                    )}
                  </div>

                  {/* ======================================================= */}
                  {/* TAB 1: SERVER OVERVIEW (Default Landing View)           */}
                  {/* ======================================================= */}
                  {workspaceTab === 'overview' && selectedServer && (
                    <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
                      {/* Multi-Node Cluster Status Matrix (when > 1 server) */}
                      {servers.length > 1 && (
                        <div>
                          <div className="mb-2.5 flex items-center justify-between px-0.5">
                            <div className="flex items-center gap-2">
                              <Globe className="h-3.5 w-3.5 text-indigo-400" />
                              <h3 className="text-xs font-semibold tracking-wide text-slate-200">
                                集群节点状态矩阵
                              </h3>
                              <span className="rounded-full bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                {onlineCount}/{servers.length} 在线
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-500">
                              点击任意节点卡片快速切换聚焦
                            </span>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 2xl:grid-cols-3">
                            {servers.map((node) => {
                              const active = node.id === selectedServer.id;
                              const nm = node.lastMetrics;
                              const nCpuTone = getMetricTone(nm?.cpuPercent ?? 0);
                              const nMemTone = getMetricTone(nm?.memPercent ?? 0);
                              const nDiskTone = getMetricTone(nm?.diskPercent ?? 0);

                              return (
                                <button
                                  key={node.id}
                                  type="button"
                                  onClick={() => handleSelectServer(node.id)}
                                  className={cn(
                                    'bento-tile flex flex-col justify-between rounded-2xl p-3 text-left transition-all',
                                    active
                                      ? 'border-indigo-400/45 ring-1 ring-indigo-400/30'
                                      : 'border-white/[0.07]',
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span
                                        className={cn(
                                          'h-2 w-2 shrink-0 rounded-full',
                                          node.lastStatus === 'online' &&
                                            'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
                                          node.lastStatus === 'offline' &&
                                            'bg-rose-400',
                                          node.lastStatus === 'unknown' &&
                                            'bg-slate-500',
                                        )}
                                      />
                                      <span className="truncate text-xs font-semibold text-white">
                                        {node.name}
                                      </span>
                                      {node.region && (
                                        <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400">
                                          {node.region}
                                        </span>
                                      )}
                                    </div>
                                    <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                                      {nm ? `${nm.rttMs}ms` : node.lastStatus === 'offline' ? '离线' : '—'}
                                    </span>
                                  </div>

                                  <div className="mt-2.5 grid grid-cols-4 gap-1.5 font-mono text-[10px] tabular-nums">
                                    <div className="bento-inset rounded-lg px-2 py-1">
                                      <div className="text-[9px] text-slate-500">CPU</div>
                                      <div className={cn('font-semibold', nm ? nCpuTone.text : 'text-slate-500')}>
                                        {nm ? `${Math.round(nm.cpuPercent)}%` : '—'}
                                      </div>
                                    </div>
                                    <div className="bento-inset rounded-lg px-2 py-1">
                                      <div className="text-[9px] text-slate-500">RAM</div>
                                      <div className={cn('font-semibold', nm ? nMemTone.text : 'text-slate-500')}>
                                        {nm ? `${Math.round(nm.memPercent)}%` : '—'}
                                      </div>
                                    </div>
                                    <div className="bento-inset rounded-lg px-2 py-1">
                                      <div className="text-[9px] text-slate-500">磁盘</div>
                                      <div className={cn('font-semibold', nm ? nDiskTone.text : 'text-slate-500')}>
                                        {nm ? `${Math.round(nm.diskPercent)}%` : '—'}
                                      </div>
                                    </div>
                                    <div className="bento-inset rounded-lg px-2 py-1">
                                      <div className="text-[9px] text-slate-500">Docker</div>
                                      <div className="font-semibold text-cyan-300">
                                        {nm?.dockerTotal != null
                                          ? `${nm.dockerRunning ?? 0}/${nm.dockerTotal}`
                                          : '—'}
                                      </div>
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Middle Detailed 2-Column Bento: Specs + Live Resource Health */}
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        {/* Left Card: System & Network Specifications */}
                        <div className="bento-inset flex flex-col justify-between rounded-2xl p-4">
                          <div>
                            <div className="mb-3 flex items-center justify-between">
                              <h3 className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                                <Server className="h-3.5 w-3.5 text-indigo-400" />
                                <span>系统与网络规格</span>
                              </h3>
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium',
                                  selectedServer.lastStatus === 'online'
                                    ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                                    : selectedServer.lastStatus === 'offline'
                                      ? 'border-rose-400/25 bg-rose-500/10 text-rose-300'
                                      : 'border-white/[0.08] bg-white/[0.04] text-slate-400',
                                )}
                              >
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 rounded-full',
                                    selectedServer.lastStatus === 'online'
                                      ? 'bg-emerald-400'
                                      : selectedServer.lastStatus === 'offline'
                                        ? 'bg-rose-400'
                                        : 'bg-slate-500',
                                  )}
                                />
                                {selectedServer.lastStatus === 'online'
                                  ? '在线正常'
                                  : selectedServer.lastStatus === 'offline'
                                    ? '连接离线'
                                    : '等待检测'}
                              </span>
                            </div>

                            <dl className="divide-y divide-white/[0.05] text-xs">
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">主机名</dt>
                                <dd className="truncate font-mono text-slate-100">
                                  {metrics?.hostname || '—'}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">系统与内核</dt>
                                <dd
                                  className="truncate text-right font-mono text-slate-100"
                                  title={metrics?.os || undefined}
                                >
                                  {metrics?.os || '等待采集'}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">连接地址</dt>
                                <dd className="truncate font-mono text-slate-200">
                                  {selectedServer.username}@{selectedServer.host}:
                                  {selectedServer.port}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">地区 / 标签</dt>
                                <dd className="flex flex-wrap items-center justify-end gap-1">
                                  {selectedServer.region ? (
                                    <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                                      {selectedServer.region}
                                    </span>
                                  ) : null}
                                  {selectedServer.tags.length > 0 ? (
                                    selectedServer.tags.map((tag) => (
                                      <span
                                        key={tag}
                                        className="rounded border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-slate-300"
                                      >
                                        #{tag}
                                      </span>
                                    ))
                                  ) : !selectedServer.region ? (
                                    <span className="text-slate-500">—</span>
                                  ) : null}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">认证方式</dt>
                                <dd className="inline-flex items-center gap-1.5 text-emerald-300">
                                  {selectedServer.authType === 'privateKey' ? (
                                    <KeyRound className="h-3 w-3" />
                                  ) : (
                                    <Lock className="h-3 w-3" />
                                  )}
                                  <span>
                                    {selectedServer.authType === 'privateKey'
                                      ? 'SSH 私钥'
                                      : 'SSH 密码'}{' '}
                                    · AES-256-GCM
                                  </span>
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">SSH 延迟 RTT</dt>
                                <dd className="font-mono text-emerald-300 tabular-nums">
                                  {metrics ? `${metrics.rttMs} ms` : '—'}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">
                                  系统负载 (1m/5m/15m)
                                </dt>
                                <dd className="font-mono text-slate-100 tabular-nums">
                                  {metrics
                                    ? metrics.loadAvg
                                        .map((n) => n.toFixed(2))
                                        .join(' / ')
                                    : '—'}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-slate-400">持续运行时间</dt>
                                <dd className="font-mono text-slate-200 tabular-nums">
                                  {metrics
                                    ? formatUptime(metrics.uptimeSeconds)
                                    : '—'}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 pt-2">
                                <dt className="shrink-0 text-slate-400">最后采集时间</dt>
                                <dd className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 tabular-nums">
                                  <Clock className="h-3 w-3" />
                                  <span>
                                    {formatShortTime(
                                      metrics?.collectedAt ||
                                        selectedServer.lastCheckedAt,
                                    )}
                                  </span>
                                </dd>
                              </div>
                            </dl>
                          </div>
                        </div>

                        {/* Right Card: Real-Time Resource Health Details */}
                        <div className="bento-inset flex flex-col justify-between gap-3.5 rounded-2xl p-4">
                          <div className="flex items-center justify-between">
                            <h3 className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                              <Activity className="h-3.5 w-3.5 text-emerald-400" />
                              <span>实时资源健康详情</span>
                            </h3>
                            <span className="font-mono text-[10px] text-slate-400">
                              {metrics ? '实时遥测正常' : '点击刷新采集数据'}
                            </span>
                          </div>

                          <div className="space-y-3.5">
                            {/* CPU Detailed Block */}
                            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                                  <Cpu className="h-3.5 w-3.5 text-indigo-400" />
                                  <span>CPU 处理器</span>
                                  {metrics && (
                                    <span className="font-mono text-[11px] text-slate-400">
                                      ({metrics.cpuCores} 核)
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  {metrics?.temperatureC != null && (
                                    <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-400/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 tabular-nums">
                                      <Thermometer className="h-2.5 w-2.5" />
                                      {Math.round(metrics.temperatureC)}°C
                                    </span>
                                  )}
                                  <span
                                    className={cn(
                                      'font-mono text-sm font-semibold tabular-nums',
                                      metrics ? cpuTone.text : 'text-slate-500',
                                    )}
                                  >
                                    {metrics
                                      ? `${metrics.cpuPercent.toFixed(1)}%`
                                      : '—'}
                                  </span>
                                </div>
                              </div>
                              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={cn(
                                    'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                                    metrics
                                      ? cpuTone.bar
                                      : 'from-slate-600 to-slate-600',
                                  )}
                                  style={{
                                    width: `${
                                      metrics
                                        ? Math.min(100, Math.max(2, metrics.cpuPercent))
                                        : 0
                                    }%`,
                                  }}
                                />
                              </div>
                            </div>

                            {/* Memory Detailed Block */}
                            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                                  <MemoryStick className="h-3.5 w-3.5 text-emerald-400" />
                                  <span>内存占用</span>
                                </div>
                                <div className="flex items-baseline gap-2 font-mono tabular-nums">
                                  <span className="text-[11px] text-slate-400">
                                    {metrics
                                      ? `${formatMemGB(metrics.memUsedMB)} / ${formatMemGB(metrics.memTotalMB)} GB`
                                      : '待采集'}
                                  </span>
                                  <span
                                    className={cn(
                                      'text-sm font-semibold',
                                      metrics ? memTone.text : 'text-slate-500',
                                    )}
                                  >
                                    {metrics
                                      ? `${metrics.memPercent.toFixed(1)}%`
                                      : '—'}
                                  </span>
                                </div>
                              </div>
                              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={cn(
                                    'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                                    metrics
                                      ? memTone.bar
                                      : 'from-slate-600 to-slate-600',
                                  )}
                                  style={{
                                    width: `${
                                      metrics
                                        ? Math.min(100, Math.max(2, metrics.memPercent))
                                        : 0
                                    }%`,
                                  }}
                                />
                              </div>
                            </div>

                            {/* Root Disk Detailed Block */}
                            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                                  <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                                  <span>根分区磁盘</span>
                                </div>
                                <div className="flex items-baseline gap-2 font-mono tabular-nums">
                                  <span className="text-[11px] text-slate-400">
                                    {metrics
                                      ? `${formatDiskGB(metrics.diskUsedGB)} / ${formatDiskGB(metrics.diskTotalGB)}`
                                      : '待采集'}
                                  </span>
                                  <span
                                    className={cn(
                                      'text-sm font-semibold',
                                      metrics ? diskTone.text : 'text-slate-500',
                                    )}
                                  >
                                    {metrics
                                      ? `${metrics.diskPercent.toFixed(1)}%`
                                      : '—'}
                                  </span>
                                </div>
                              </div>
                              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={cn(
                                    'h-full rounded-full bg-gradient-to-r transition-all duration-500',
                                    metrics
                                      ? diskTone.bar
                                      : 'from-slate-600 to-slate-600',
                                  )}
                                  style={{
                                    width: `${
                                      metrics
                                        ? Math.min(100, Math.max(2, metrics.diskPercent))
                                        : 0
                                    }%`,
                                  }}
                                />
                              </div>
                            </div>

                            {/* Docker Containers Summary + Direct Link */}
                            <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/[0.05] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                                  <Box className="h-3.5 w-3.5 text-cyan-400" />
                                  <span>Docker 容器运行汇总</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setWorkspaceTab('docker')}
                                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 transition-colors hover:bg-cyan-500/25"
                                >
                                  <span>管理容器</span>
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              </div>

                              <div className="mt-2 flex items-baseline justify-between">
                                {metrics?.dockerTotal != null ? (
                                  <>
                                    <div className="font-mono text-lg font-semibold text-cyan-300 tabular-nums">
                                      {metrics.dockerRunning ?? 0}
                                      <span className="mx-1 text-xs text-slate-500">
                                        /
                                      </span>
                                      <span className="text-sm text-slate-300">
                                        {metrics.dockerTotal}
                                      </span>
                                      <span className="ml-1.5 font-sans text-[11px] font-normal text-slate-400">
                                        运行中
                                      </span>
                                    </div>
                                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                      已停止{' '}
                                      {Math.max(
                                        0,
                                        metrics.dockerTotal -
                                          (metrics.dockerRunning ?? 0),
                                      )}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-xs text-slate-400">
                                    {metrics
                                      ? '未在遥测中检测到 Docker（可点右侧进入检测）'
                                      : '等待遥测采集'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Bottom Quick Action Bar */}
                      <div className="bento-inset flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3.5">
                        <span className="text-xs font-medium text-slate-400">
                          快捷运维动作
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setWorkspaceTab('docker')}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/12 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/22"
                          >
                            <Box className="h-3.5 w-3.5" />
                            <span>管理 Docker 容器</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenTerminalTab(selectedServer.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/22"
                          >
                            <TerminalIcon className="h-3.5 w-3.5" />
                            <span>打开 Web SSH 终端</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleTestNode(selectedServer)}
                            disabled={testingNodeId === selectedServer.id}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.18] hover:bg-white/[0.07] disabled:opacity-50"
                          >
                            {testingNodeId === selectedServer.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Wifi className="h-3.5 w-3.5 text-sky-400" />
                            )}
                            <span>测试 SSH 握手</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRefreshNode(selectedServer)}
                            disabled={refreshingNodeId === selectedServer.id}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.18] hover:bg-white/[0.07] disabled:opacity-50"
                          >
                            <RefreshCw
                              className={cn(
                                'h-3.5 w-3.5 text-indigo-400',
                                refreshingNodeId === selectedServer.id &&
                                  'animate-spin',
                              )}
                            />
                            <span>刷新实时指标</span>
                          </button>

                          <button
                            type="button"
                            onClick={openBatchModal}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/30 bg-indigo-500/12 px-3 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/22"
                          >
                            <Layers className="h-3.5 w-3.5" />
                            <span>多节点批量巡检</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ======================================================= */}
                  {/* TAB 2: DOCKER CONTAINER MANAGEMENT                      */}
                  {/* ======================================================= */}
                  {workspaceTab === 'docker' && selectedServer && (
                    <DockerManager
                      server={selectedServer}
                      onEnterShell={handleEnterContainerShell}
                      onMutated={handleDockerMutated}
                    />
                  )}

                  {/* ======================================================= */}
                  {/* TAB 3: ON-DEMAND MULTI-TAB WEB SSH TERMINAL             */}
                  {/* (Stays mounted when switching tabs so active PTYs live) */}
                  {/* ======================================================= */}
                  <div
                    className={cn(
                      'flex flex-1 flex-col',
                      workspaceTab !== 'terminal' && 'hidden',
                    )}
                  >
                    {/* Multi-Server Terminal Session Tab Bar (only shown when at least 1 PTY session is open) */}
                    {openTerminalIds.length > 0 && (
                      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.06] bg-[#090C12] px-3 py-2">
                        {openTerminalIds.map((termServerId) => {
                          const s = serverMap.get(termServerId);
                          if (!s) return null;
                          const isActiveTab = activeTerminalId === termServerId;
                          return (
                            <div
                              key={termServerId}
                              role="tab"
                              aria-selected={isActiveTab}
                              tabIndex={0}
                              onClick={() => {
                                setActiveTerminalId(termServerId);
                                setSelectedServerId(termServerId);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setActiveTerminalId(termServerId);
                                  setSelectedServerId(termServerId);
                                }
                              }}
                              className={cn(
                                'group inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition-all',
                                isActiveTab
                                  ? 'border-emerald-400/35 bg-[#111723] font-medium text-white shadow-sm'
                                  : 'border-white/[0.05] bg-white/[0.02] text-slate-400 hover:border-white/[0.12] hover:text-slate-200',
                              )}
                            >
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 rounded-full',
                                  isActiveTab
                                    ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                                    : 'bg-slate-500',
                                )}
                              />
                              <span className="max-w-[140px] truncate">
                                {s.name}
                              </span>
                              <button
                                type="button"
                                onClick={(e) =>
                                  handleCloseTerminalTab(termServerId, e)
                                }
                                aria-label={`关闭 ${s.name} 终端`}
                                className="rounded p-0.5 text-slate-500 transition-colors hover:bg-white/[0.08] hover:text-rose-300"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}

                        {/* Instant pill to open currently selected server if it does not yet have a tab */}
                        {selectedServer &&
                          !openTerminalIds.includes(selectedServer.id) && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenTerminalTab(selectedServer.id)
                              }
                              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-dashed border-indigo-400/35 bg-indigo-500/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/20"
                            >
                              <Plus className="h-3 w-3" />
                              <span>连接 {selectedServer.name} 终端</span>
                            </button>
                          )}
                      </div>
                    )}

                    {/* Active & Background Mounted XTermPanels OR On-Demand Launch Card */}
                    {openTerminalIds.length === 0 ? (
                      <div className="flex flex-1 min-h-[480px] flex-col items-center justify-center p-8 text-center">
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-400/25 bg-emerald-500/10 shadow-[0_0_32px_-8px_rgba(52,211,153,0.45)]">
                          <TerminalIcon className="h-7 w-7 text-emerald-300" />
                        </div>
                        <h3 className="mt-4 text-base font-semibold text-white">
                          按需连接 Web SSH 终端
                        </h3>
                        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                          为节省服务器连接与 PTY 资源，切换节点默认不会自动建立 SSH 会话。点击下方按钮、左侧节点「终端」或 Docker 容器「进终端」即可按需建立加密终端隧道。
                        </p>
                        {selectedServer && (
                          <div className="mt-5 flex flex-col items-center gap-3">
                            <div className="bento-inset inline-flex items-center gap-2 rounded-xl px-3.5 py-2 font-mono text-xs text-slate-300">
                              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                              <span>
                                {selectedServer.username}@{selectedServer.host}:
                                {selectedServer.port}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenTerminalTab(selectedServer.id)
                              }
                              className="inline-flex items-center gap-2 rounded-2xl border border-emerald-400/40 bg-gradient-to-r from-emerald-500 to-indigo-500 px-5 py-2.5 text-xs font-semibold text-white shadow-[0_10px_28px_-8px_rgba(16,185,129,0.55)] transition-all hover:brightness-110"
                            >
                              <TerminalIcon className="h-4 w-4" />
                              <span>连接当前节点终端（{selectedServer.name}）</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="xterm-preserve-dark relative flex-1 bg-[#06080C]">
                        {openTerminalIds.map((termServerId) => {
                          const s = serverMap.get(termServerId);
                          if (!s) return null;
                          const isVisible =
                            workspaceTab === 'terminal' &&
                            activeTerminalId === termServerId;
                          return (
                            <div
                              key={termServerId}
                              className={cn(
                                'h-full w-full',
                                isVisible ? 'block' : 'hidden',
                              )}
                            >
                              <XTermPanel
                                server={s}
                                active={isVisible}
                                commandTrigger={
                                  terminalTriggers[termServerId] ?? null
                                }
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* ======================================================= */}
                  {/* TAB 4: BATCH / SILENT EXECUTION RESULTS                 */}
                  {/* ======================================================= */}
                  {workspaceTab === 'batch' && (
                    <div className="flex-1 overflow-y-auto p-4">
                      {!execBatch ? (
                        <div className="flex min-h-[440px] flex-col items-center justify-center text-center">
                          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-400/20 bg-indigo-500/10">
                            <Layers className="h-6 w-6 text-indigo-300" />
                          </div>
                          <p className="mt-3 text-sm font-medium text-slate-200">
                            暂无命令执行记录
                          </p>
                          <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                            点击右侧快捷命令的「后台静默执行」，或点击「多节点批量执行」即可在此查看每台服务器的结构化输出与退出码。
                          </p>
                          <button
                            type="button"
                            onClick={openBatchModal}
                            className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-4 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                          >
                            <Layers className="h-3.5 w-3.5" />
                            <span>发起多节点批量执行</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {/* Execution Summary Bar */}
                          <div className="bento-inset flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                                <span className="rounded-md border border-indigo-400/25 bg-indigo-500/10 px-1.5 py-0.5 font-medium text-indigo-200">
                                  {execBatch.mode === 'batch'
                                    ? '多节点并发'
                                    : '单节点静默执行'}
                                </span>
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <Clock className="h-3 w-3" />
                                  {formatShortTime(execBatch.executedAt)}
                                </span>
                              </div>
                              <div className="mt-1.5 truncate font-mono text-xs text-emerald-300">
                                $ {execBatch.command}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2 font-mono text-xs">
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                成功 {execBatch.results.filter((r) => r.ok).length}
                              </span>
                              {execBatch.results.some((r) => !r.ok) && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/25 bg-rose-500/10 px-2.5 py-1 text-rose-300">
                                  <XCircle className="h-3.5 w-3.5" />
                                  失败{' '}
                                  {execBatch.results.filter((r) => !r.ok).length}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Per-Server Structured Terminal Output Cards */}
                          <div className="space-y-3">
                            {execBatch.results.map((res, idx) => {
                              const copyKey = `${res.serverId}-${idx}`;
                              const combinedOut = [
                                res.stdout,
                                res.stderr,
                                res.error,
                              ]
                                .filter(Boolean)
                                .join('\n');

                              return (
                                <div
                                  key={copyKey}
                                  className="xterm-preserve-dark overflow-hidden rounded-2xl border border-white/[0.08] bg-[#06080C]"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0C1019] px-4 py-2.5">
                                    <div className="flex items-center gap-2">
                                      {res.ok ? (
                                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                                      ) : (
                                        <XCircle className="h-4 w-4 text-rose-400" />
                                      )}
                                      <span className="text-xs font-semibold text-white">
                                        {res.serverName}
                                      </span>
                                      <span
                                        className={cn(
                                          'rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums',
                                          res.ok
                                            ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                                            : 'border-rose-400/30 bg-rose-500/10 text-rose-300',
                                        )}
                                      >
                                        exit {res.exitCode ?? 'err'}
                                      </span>
                                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                        {res.durationMs}ms
                                      </span>
                                    </div>

                                    {combinedOut && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleCopyOutput(
                                            copyKey,
                                            combinedOut,
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-1 text-[11px] text-slate-300 transition-colors hover:border-white/[0.15] hover:text-white"
                                      >
                                        {copiedResultKey === copyKey ? (
                                          <>
                                            <Check className="h-3 w-3 text-emerald-400" />
                                            <span>已复制</span>
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="h-3 w-3" />
                                            <span>复制输出</span>
                                          </>
                                        )}
                                      </button>
                                    )}
                                  </div>

                                  <div className="xterm-preserve-dark max-h-72 overflow-auto p-3.5 font-mono text-xs leading-relaxed">
                                    {res.stdout ? (
                                      <pre className="xterm-preserve-dark whitespace-pre-wrap break-all text-slate-200">
                                        {res.stdout}
                                      </pre>
                                    ) : null}
                                    {res.stderr ? (
                                      <pre className="xterm-preserve-dark mt-2 whitespace-pre-wrap break-all rounded-lg border border-rose-500/20 bg-rose-500/[0.07] p-2.5 text-rose-300">
                                        {res.stderr}
                                      </pre>
                                    ) : null}
                                    {res.error ? (
                                      <pre className="xterm-preserve-dark mt-2 whitespace-pre-wrap break-all rounded-lg border border-rose-500/25 bg-rose-500/10 p-2.5 text-rose-200">
                                        [错误] {res.error}
                                      </pre>
                                    ) : null}
                                    {!res.stdout && !res.stderr && !res.error && (
                                      <span className="text-slate-500">
                                        （命令执行成功，无标准输出）
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ======================================================= */}
                  {/* TAB 5: SSH & DOCKER OPERATION AUDIT LOGS                */}
                  {/* ======================================================= */}
                  {workspaceTab === 'audit' && (
                    <div className="flex-1 overflow-y-auto p-4">
                      {loadingAudit && auditLogs.length === 0 ? (
                        <div className="flex min-h-[380px] items-center justify-center gap-2 text-xs text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                          <span>正在加载最近 50 条操作审计日志...</span>
                        </div>
                      ) : auditLogs.length === 0 ? (
                        <div className="flex min-h-[380px] flex-col items-center justify-center text-center">
                          <History className="h-8 w-8 text-slate-600" />
                          <p className="mt-3 text-sm text-slate-300">
                            暂无操作审计日志
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            所有握手测试、容器启停、终端会话与命令执行都将自动记录于此
                          </p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[#070A10]">
                          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-white/[0.07] bg-white/[0.02] text-[11px] font-medium text-slate-400">
                                <th className="px-3.5 py-2.5">时间</th>
                                <th className="px-3.5 py-2.5">目标节点</th>
                                <th className="px-3.5 py-2.5">操作类型</th>
                                <th className="px-3.5 py-2.5">命令 / 摘要</th>
                                <th className="px-3.5 py-2.5 text-right">
                                  状态
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.05]">
                              {auditLogs.map((log) => {
                                const actionMeta = getAuditActionMeta(log.action);
                                return (
                                  <tr
                                    key={log.id}
                                    className="transition-colors hover:bg-white/[0.025]"
                                  >
                                    <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] text-slate-400 tabular-nums">
                                      {formatShortTime(log.createdAt)}
                                    </td>
                                    <td className="px-3.5 py-2.5">
                                      <div className="font-medium text-slate-200">
                                        {log.serverName || log.serverId}
                                      </div>
                                      <div className="font-mono text-[10px] text-slate-500">
                                        {log.username}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-3.5 py-2.5">
                                      <span
                                        className={cn(
                                          'inline-flex rounded-md border px-2 py-0.5 text-[10px] font-medium',
                                          actionMeta.className,
                                        )}
                                      >
                                        {actionMeta.label}
                                      </span>
                                    </td>
                                    <td className="max-w-[280px] px-3.5 py-2.5">
                                      <div
                                        className="truncate font-mono text-[11px] text-slate-300"
                                        title={log.command || undefined}
                                      >
                                        {log.command || '—'}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono text-[11px] tabular-nums">
                                      {log.exitCode === null ? (
                                        <span className="text-slate-500">—</span>
                                      ) : log.exitCode === 0 ? (
                                        <span className="text-emerald-300">
                                          0
                                        </span>
                                      ) : (
                                        <span className="text-rose-300">
                                          {log.exitCode}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Right Narrow Pane: Quick Ops Snippets & Batch Execution */}
                <aside className="bento-card flex flex-col overflow-hidden rounded-2xl">
                  {/* Snippets Header */}
                  <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-amber-300" />
                      <h3 className="text-xs font-semibold tracking-wide text-white">
                        快捷运维命令
                      </h3>
                      <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                        {snippets.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddSnippet((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                        showAddSnippet
                          ? 'border-rose-400/30 bg-rose-500/10 text-rose-200'
                          : 'border-indigo-400/30 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25',
                      )}
                    >
                      {showAddSnippet ? (
                        <>
                          <X className="h-3 w-3" />
                          <span>收起</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-3 w-3" />
                          <span>新增命令</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Collapsible Add Snippet Mini-Form */}
                  {showAddSnippet && (
                    <form
                      onSubmit={handleCreateSnippet}
                      className="space-y-2.5 border-b border-white/[0.07] bg-[#0B0E16]/85 p-3.5"
                    >
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={newSnippet.name}
                          onChange={(e) =>
                            setNewSnippet((p) => ({ ...p, name: e.target.value }))
                          }
                          placeholder="命令名称"
                          className="bento-inset col-span-2 rounded-xl px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-400/50"
                        />
                        <select
                          value={newSnippet.category}
                          onChange={(e) =>
                            setNewSnippet((p) => ({
                              ...p,
                              category: e.target.value,
                            }))
                          }
                          className="bento-inset rounded-xl px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-400/50"
                        >
                          {SNIPPET_CATEGORIES.map((cat) => (
                            <option
                              key={cat}
                              value={cat}
                              className="bg-[#0B0E16] text-slate-200"
                            >
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <textarea
                        rows={2}
                        value={newSnippet.command}
                        onChange={(e) =>
                          setNewSnippet((p) => ({
                            ...p,
                            command: e.target.value,
                          }))
                        }
                        placeholder="Shell 指令，如 docker ps --format 'table {{.Names}}\t{{.Status}}'"
                        className="bento-inset w-full resize-none rounded-xl px-2.5 py-1.5 font-mono text-xs text-emerald-200 placeholder-slate-500 outline-none focus:border-emerald-400/45"
                      />

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newSnippet.description}
                          onChange={(e) =>
                            setNewSnippet((p) => ({
                              ...p,
                              description: e.target.value,
                            }))
                          }
                          placeholder="简短说明（可选）"
                          className="bento-inset flex-1 rounded-xl px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-indigo-400/50"
                        />
                        <button
                          type="submit"
                          disabled={creatingSnippet}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-emerald-400/35 bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/30 disabled:opacity-50"
                        >
                          {creatingSnippet && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          <span>保存</span>
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Category Filter Pills */}
                  {snippetCategories.length > 1 && (
                    <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.05] px-3.5 py-2">
                      <button
                        type="button"
                        onClick={() => setSnippetCategoryFilter('ALL')}
                        className={cn(
                          'shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors',
                          snippetCategoryFilter === 'ALL'
                            ? 'bg-indigo-500/20 text-indigo-200'
                            : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
                        )}
                      >
                        全部
                      </button>
                      {snippetCategories.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSnippetCategoryFilter(cat)}
                          className={cn(
                            'shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors',
                            snippetCategoryFilter === cat
                              ? 'bg-indigo-500/20 text-indigo-200'
                              : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
                          )}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Snippets List */}
                  <div className="max-h-[450px] flex-1 space-y-2.5 overflow-y-auto p-3.5">
                    {loadingSnippets && snippets.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                        <span>加载快捷命令...</span>
                      </div>
                    ) : filteredSnippets.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500">
                        暂无快捷运维命令，点击右上角「+ 新增命令」添加常用脚本
                      </div>
                    ) : (
                      filteredSnippets.map((snippet) => {
                        const isRunning = runningSnippetId === snippet.id;
                        const isDeleting = deletingSnippetId === snippet.id;
                        const sendTargetName =
                          (workspaceTab === 'terminal'
                            ? activeTerminalServer?.name
                            : selectedServer?.name) ??
                          selectedServer?.name ??
                          activeTerminalServer?.name;

                        return (
                          <div
                            key={snippet.id}
                            className="group rounded-2xl border border-white/[0.065] bg-white/[0.02] p-3 transition-all hover:border-white/[0.13] hover:bg-white/[0.04]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold text-slate-100">
                                    {snippet.name}
                                  </span>
                                  {snippet.category && (
                                    <span className="shrink-0 rounded border border-white/[0.07] bg-white/[0.04] px-1.5 py-0.2 text-[10px] text-slate-400">
                                      {snippet.category}
                                    </span>
                                  )}
                                </div>
                                {snippet.description && (
                                  <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                                    {snippet.description}
                                  </p>
                                )}
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSendSnippetToTerminal(snippet)
                                  }
                                  className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 p-1.5 text-emerald-300 transition-colors hover:bg-emerald-500/25"
                                  title={`发送到终端执行${
                                    sendTargetName ? ` (${sendTargetName})` : ''
                                  }`}
                                >
                                  <Play className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSilentExecSnippet(snippet)
                                  }
                                  disabled={Boolean(runningSnippetId)}
                                  className="rounded-lg border border-indigo-400/25 bg-indigo-500/10 p-1.5 text-indigo-300 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
                                  title={`在「${
                                    selectedServer?.name ?? '当前节点'
                                  }」后台静默执行并查看结果`}
                                >
                                  {isRunning ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Zap className="h-3 w-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDeleteSnippet(snippet)
                                  }
                                  disabled={isDeleting}
                                  className="rounded-lg p-1.5 text-slate-500 opacity-70 transition-colors hover:bg-rose-500/10 hover:text-rose-300 group-hover:opacity-100 disabled:opacity-40"
                                  title="删除该快捷命令"
                                >
                                  {isDeleting ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <div className="xterm-preserve-dark mt-2 truncate rounded-xl border border-white/[0.05] bg-[#06080C] px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
                              <span className="mr-1.5 text-emerald-400/70">$</span>
                              {snippet.command}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Bottom Prominent Multi-Node Batch Execution Button */}
                  <div className="border-t border-white/[0.07] bg-white/[0.015] p-3.5">
                    <button
                      type="button"
                      onClick={openBatchModal}
                      className="flex w-full items-center justify-between rounded-2xl border border-indigo-400/35 bg-gradient-to-r from-indigo-500/85 via-indigo-500/75 to-emerald-500/75 px-4 py-3 text-left text-white shadow-[0_10px_28px_-10px_rgba(99,102,241,0.75)] transition-all hover:brightness-110"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15">
                          <Layers className="h-4 w-4 text-white" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold">
                            多节点批量执行
                          </div>
                          <div className="text-[10px] text-indigo-100/80">
                            并发下发至多台服务器并汇总结果
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-white/80" />
                    </button>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Add / Edit Server Modal */}
      <ServerModal
        open={serverModalOpen}
        editing={editingServer}
        onClose={() => setServerModalOpen(false)}
        onSaved={onRefreshServers}
      />

      {/* Multi-Node Batch Execution Modal */}
      {batchModalOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !runningBatch) {
              setBatchModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="batch-exec-title"
            className="animate-flynav-modal bento-card flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/[0.11] shadow-[0_24px_80px_-16px_rgba(0,0,0,0.92)]"
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-2xl border border-indigo-400/30 bg-indigo-500/15">
                  <Layers className="h-4 w-4 text-indigo-300" />
                </div>
                <div>
                  <h2
                    id="batch-exec-title"
                    className="text-sm font-semibold text-white"
                  >
                    多节点并发批量执行
                  </h2>
                  <p className="text-xs text-slate-400">
                    勾选目标服务器并输入 Shell 指令，执行结果将自动汇总到「批量执行结果」
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                disabled={runningBatch}
                className="rounded-xl border border-white/[0.06] bg-white/[0.03] p-1.5 text-slate-400 hover:text-white disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleRunBatchCommand}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
                {/* Server Selector */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-300">
                      选择目标节点（已选 {batchSelectedIds.length} /{' '}
                      {servers.length}）
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setBatchSelectedIds(servers.map((s) => s.id))
                        }
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-slate-300 hover:text-white"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setBatchSelectedIds(
                            servers
                              .filter((s) => s.lastStatus === 'online')
                              .map((s) => s.id),
                          )
                        }
                        className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                      >
                        仅选在线
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatchSelectedIds([])}
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-slate-400 hover:text-slate-200"
                      >
                        清空
                      </button>
                    </div>
                  </div>

                  <div className="grid max-h-44 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                    {servers.map((s) => {
                      const checked = batchSelectedIds.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => toggleBatchServer(s.id)}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all',
                            checked
                              ? 'border-indigo-400/45 bg-indigo-500/15 text-white'
                              : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:border-white/[0.15] hover:text-slate-200',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={cn(
                                'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                                checked
                                  ? 'border-indigo-400 bg-indigo-500 text-white'
                                  : 'border-white/20 bg-transparent',
                              )}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium">
                                {s.name}
                              </div>
                              <div className="truncate font-mono text-[10px] text-slate-400">
                                {s.host}
                              </div>
                            </div>
                          </div>
                          <span
                            className={cn(
                              'h-2 w-2 shrink-0 rounded-full',
                              s.lastStatus === 'online'
                                ? 'bg-emerald-400'
                                : s.lastStatus === 'offline'
                                  ? 'bg-rose-400'
                                  : 'bg-slate-500',
                            )}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quick Pick from Snippets */}
                {snippets.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-400">
                      从快捷命令快速填入
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {snippets.slice(0, 8).map((sn) => (
                        <button
                          key={sn.id}
                          type="button"
                          onClick={() => setBatchCommand(sn.command)}
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-emerald-400/35 hover:bg-emerald-500/10 hover:text-emerald-200"
                        >
                          {sn.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Command Input */}
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">
                    批量执行的 Shell 命令 <span className="text-rose-400">*</span>
                  </span>
                  <textarea
                    rows={4}
                    value={batchCommand}
                    onChange={(e) => setBatchCommand(e.target.value)}
                    placeholder="例如：uptime && df -h / && docker ps --format '{{.Names}}: {{.Status}}'"
                    className="bento-inset w-full rounded-xl px-3.5 py-2.5 font-mono text-xs leading-relaxed text-emerald-200 placeholder-slate-500 outline-none focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.07] bg-white/[0.015] px-6 py-4">
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(false)}
                  disabled={runningBatch}
                  className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={runningBatch || batchSelectedIds.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/35 bg-gradient-to-r from-indigo-500 to-emerald-500 px-5 py-2 text-xs font-semibold text-white shadow-[0_8px_24px_-8px_rgba(99,102,241,0.7)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {runningBatch ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>正在并发执行...</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>并发执行（{batchSelectedIds.length} 台）</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ServerWorkspace;
