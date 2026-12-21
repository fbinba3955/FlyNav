import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Box,
  Command,
  Compass,
  Cpu,
  ExternalLink,
  Globe,
  HardDrive,
  Layers,
  Lock,
  LogIn,
  MemoryStick,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AuthStatusDTO,
  GroupDTO,
  LinkDTO,
  LinkHealthDTO,
  SearchEngineItem,
  ServerNodeDTO,
  SiteSettingsDTO,
  SystemMetricsDTO,
} from '../../../shared/types';
import type { NetworkModePreference } from '../hooks/useNetworkMode';
import {
  cn,
  extractHost,
  formatBytes,
  formatUptime,
  resolveLinkUrl,
  type NetworkChannel,
} from '../lib/utils';
import { AppearancePopover } from './AppearancePopover';
import { ServiceIcon } from './ServiceIcon';

export interface BentoDashboardProps {
  auth: AuthStatusDTO;
  groups: GroupDTO[];
  healthMap: Record<string, LinkHealthDTO>;
  metrics: SystemMetricsDTO | null;
  servers: ServerNodeDTO[];
  settings: SiteSettingsDTO;
  loading: boolean;
  refreshingHealth: boolean;
  networkMode: NetworkModePreference;
  effectiveMode: NetworkChannel;
  probingNetwork: boolean;
  onChangeNetworkMode: (mode: NetworkModePreference) => void;
  onOpenCommandPalette: () => void;
  onRefreshHealth: () => void;
  onOpenAdmin: () => void;
  onOpenServers: (
    serverId?: string,
    tab?: 'overview' | 'docker' | 'terminal',
  ) => void;
  onOpenLink: (link: LinkDTO) => void;
}

type SearchScopeId = 'local' | string;

const FALLBACK_ENGINES: SearchEngineItem[] = [
  {
    id: 'google',
    name: 'Google',
    prefix: 'g',
    urlTemplate: 'https://www.google.com/search?q={query}',
  },
  {
    id: 'baidu',
    name: '百度',
    prefix: 'b',
    urlTemplate: 'https://www.baidu.com/s?wd={query}',
  },
  {
    id: 'github',
    name: 'GitHub',
    prefix: 'gh',
    urlTemplate: 'https://github.com/search?q={query}',
  },
];

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function buildEngineUrl(engine: SearchEngineItem, query: string): string {
  const encoded = encodeURIComponent(query.trim());
  if (engine.urlTemplate.includes('{query}')) {
    return engine.urlTemplate.replace('{query}', encoded);
  }
  if (engine.urlTemplate.includes('%s')) {
    return engine.urlTemplate.replace('%s', encoded);
  }
  return `${engine.urlTemplate}${encoded}`;
}

function getGaugeTone(percent: number): {
  bar: string;
  text: string;
} {
  if (percent >= 85) {
    return {
      bar: 'from-rose-500 to-rose-400',
      text: 'text-rose-300',
    };
  }
  if (percent >= 65) {
    return {
      bar: 'from-amber-500 to-amber-300',
      text: 'text-amber-300',
    };
  }
  return {
    bar: 'from-emerald-500 to-teal-300',
    text: 'text-emerald-300',
  };
}

function matchesLinkQuery(link: LinkDTO, groupName: string, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    link.title,
    link.description,
    groupName,
    ...(link.tags || []),
    link.externalUrl,
    link.internalUrl,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(needle);
}

const HealthBadge: React.FC<{
  health?: LinkHealthDTO;
  enabled: boolean;
  compact?: boolean;
}> = ({ health, enabled, compact = false }) => {
  if (!enabled) return null;

  const status = health?.status ?? 'unknown';
  const latency =
    health?.latencyMs != null && Number.isFinite(health.latencyMs)
      ? `${Math.round(health.latencyMs)}ms`
      : null;

  const dotClass = cn(
    'h-1.5 w-1.5 shrink-0 rounded-full',
    status === 'up' && 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
    status === 'degraded' && 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]',
    status === 'down' && 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.75)]',
    status === 'unknown' && 'bg-slate-600',
  );

  if (compact) {
    return (
      <span
        title={
          status === 'up'
            ? `在线${latency ? ` · ${latency}` : ''}`
            : status === 'down'
              ? health?.errorMessage || '离线'
              : status === 'degraded'
                ? '响应缓慢'
                : '待检测'
        }
        className="inline-flex shrink-0 items-center gap-1"
      >
        <span className={dotClass} />
      </span>
    );
  }

  return (
    <span
      title={
        status === 'up'
          ? `在线${latency ? ` · ${latency}` : ''}`
          : status === 'down'
            ? health?.errorMessage || '服务不可达'
            : status === 'degraded'
              ? '响应偏慢'
              : '等待探活'
      }
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] tabular-nums',
        status === 'up' && 'border-emerald-400/20 bg-emerald-500/10 text-emerald-300',
        status === 'degraded' && 'border-amber-400/20 bg-amber-500/10 text-amber-300',
        status === 'down' && 'border-rose-400/20 bg-rose-500/10 text-rose-300',
        status === 'unknown' && 'border-white/[0.07] bg-white/[0.03] text-slate-400',
      )}
    >
      <span className={dotClass} />
      <span>
        {status === 'up'
          ? latency || 'UP'
          : status === 'degraded'
            ? latency || 'SLOW'
            : status === 'down'
              ? 'DOWN'
              : '—'}
      </span>
    </span>
  );
};

interface TelemetryGaugeProps {
  icon: React.ReactNode;
  label: string;
  primary: string;
  secondary: string;
  percent: number | null;
  customBarClass?: string;
  customTextClass?: string;
}

const TelemetryGauge: React.FC<TelemetryGaugeProps> = ({
  icon,
  label,
  primary,
  secondary,
  percent,
  customBarClass,
  customTextClass,
}) => {
  const clamped = percent == null ? 0 : Math.max(0, Math.min(100, percent));
  const tone = getGaugeTone(clamped);

  return (
    <div className="bento-inset flex flex-col justify-between rounded-2xl px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
          {icon}
          <span>{label}</span>
        </div>
        <span
          className={cn(
            'font-mono text-xs font-semibold tabular-nums',
            customTextClass || (percent == null ? 'text-slate-400' : tone.text),
          )}
        >
          {primary}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className={cn(
            'h-full rounded-full bg-gradient-to-r transition-all duration-500',
            customBarClass || tone.bar,
          )}
          style={{ width: `${percent == null ? 0 : Math.max(3, clamped)}%` }}
        />
      </div>
      <div className="mt-1.5 truncate font-mono text-[10px] text-slate-500 tabular-nums">
        {secondary}
      </div>
    </div>
  );
};

const PrivateBadge: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <span
    title="仅管理员登录后可见，对外隐藏"
    className={cn(
      'inline-flex shrink-0 items-center gap-0.5 rounded-full border border-amber-400/20 bg-amber-500/[0.09] font-medium text-amber-300/90',
      compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]',
    )}
  >
    <Lock className={compact ? 'h-2 w-2' : 'h-2.5 w-2.5'} />
    <span>私密</span>
  </span>
);

export const BentoDashboard: React.FC<BentoDashboardProps> = ({
  auth,
  groups,
  healthMap,
  metrics,
  servers,
  settings,
  loading,
  refreshingHealth,
  networkMode,
  effectiveMode,
  probingNetwork,
  onChangeNetworkMode,
  onOpenCommandPalette,
  onRefreshHealth,
  onOpenAdmin,
  onOpenServers,
  onOpenLink,
}) => {
  const isAuthenticated = auth.authenticated;
  const [now, setNow] = useState<Date>(() => new Date());
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScopeId>('local');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const mainGridRef = useRef<HTMLDivElement | null>(null);

  // Live clock tick (1s)
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const searchEngines = useMemo<SearchEngineItem[]>(() => {
    if (settings.searchEngines && settings.searchEngines.length > 0) {
      const external = settings.searchEngines.filter(
        (e) => e.id !== 'site' && e.name !== '站内' && Boolean(e.urlTemplate?.trim()),
      );
      if (external.length > 0) return external.slice(0, 4);
    }
    return FALLBACK_ENGINES;
  }, [settings.searchEngines]);

  const dockGroups = useMemo(
    () => groups.filter((g) => g.viewMode === 'dock'),
    [groups],
  );

  const dockLinks = useMemo(
    () => dockGroups.flatMap((g) => g.links || []),
    [dockGroups],
  );

  const mainGroups = useMemo(
    () => groups.filter((g) => g.viewMode !== 'dock'),
    [groups],
  );

  // Reset selected group if it no longer exists
  useEffect(() => {
    if (
      selectedGroupId !== 'all' &&
      !mainGroups.some((g) => g.id === selectedGroupId)
    ) {
      setSelectedGroupId('all');
    }
  }, [mainGroups, selectedGroupId]);

  const totalLinksCount = useMemo(
    () => groups.reduce((acc, g) => acc + (g.links?.length || 0), 0),
    [groups],
  );

  const totalMainLinksCount = useMemo(
    () => mainGroups.reduce((acc, g) => acc + (g.links?.length || 0), 0),
    [mainGroups],
  );

  const onlineServersCount = useMemo(
    () => servers.filter((s) => s.lastStatus === 'online').length,
    [servers],
  );

  const clusterSummary = useMemo(() => {
    let dockerRunning = 0;
    let dockerTotal = 0;
    let hasDocker = false;
    const rtts: number[] = [];

    for (const s of servers) {
      const m = s.lastMetrics;
      if (!m) continue;
      if (s.lastStatus === 'online' && Number.isFinite(m.rttMs)) {
        rtts.push(m.rttMs);
      }
      if (m.dockerTotal != null) {
        hasDocker = true;
        dockerTotal += m.dockerTotal;
        dockerRunning += m.dockerRunning ?? 0;
      }
    }

    const avgRttMs =
      rtts.length > 0
        ? Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length)
        : null;

    return {
      dockerRunning,
      dockerTotal,
      hasDocker,
      avgRttMs,
    };
  }, [servers]);

  const previewServers = useMemo(() => servers.slice(0, 4), [servers]);

  // Filtered main groups by selected category + real-time spotlight query
  const visibleGroups = useMemo(() => {
    const q = searchQuery.trim();
    const base =
      selectedGroupId === 'all'
        ? mainGroups
        : mainGroups.filter((g) => g.id === selectedGroupId);

    if (!q) {
      return base.filter((g) => (g.links?.length || 0) > 0);
    }

    return base
      .map((g) => ({
        ...g,
        links: (g.links || []).filter((link) =>
          matchesLinkQuery(link, g.name, q),
        ),
      }))
      .filter((g) => g.links.length > 0);
  }, [mainGroups, selectedGroupId, searchQuery]);

  const filteredDockLinks = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return dockLinks;
    return dockLinks.filter((link) => matchesLinkQuery(link, '常用', q));
  }, [dockLinks, searchQuery]);

  const matchedCount = useMemo(() => {
    return visibleGroups.reduce((sum, g) => sum + (g.links?.length || 0), 0);
  }, [visibleGroups]);

  // Aggregate service health stats (prefer live metrics.services, fallback to computed)
  const serviceHealthSummary = useMemo(() => {
    if (metrics?.services) {
      return metrics.services;
    }
    const allLinks = groups.flatMap((g) => g.links || []);
    const monitoredLinks = allLinks.filter((l) => l.healthEnabled);
    let online = 0;
    const latencies: number[] = [];
    for (const l of monitoredLinks) {
      const h = healthMap[l.id] || l.health;
      if (h?.status === 'up' || h?.status === 'degraded') {
        online++;
        if (h.latencyMs != null) latencies.push(h.latencyMs);
      }
    }
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;
    return {
      total: allLinks.length,
      monitored: monitoredLinks.length,
      online,
      avgLatencyMs,
    };
  }, [metrics, groups, healthMap]);

  const handleSpotlightSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const q = searchQuery.trim();
      if (!q) return;

      // Support prefix shortcut inside spotlight too ("g xxx", "b xxx", "gh xxx")
      const prefixMatch = /^([a-zA-Z]{1,6})\s+(.+)$/.exec(q);
      if (prefixMatch) {
        const engine = searchEngines.find(
          (item) => item.prefix.toLowerCase() === prefixMatch[1].toLowerCase(),
        );
        if (engine) {
          window.open(
            buildEngineUrl(engine, prefixMatch[2]),
            '_blank',
            'noopener,noreferrer',
          );
          return;
        }
      }

      if (searchScope !== 'local') {
        const engine = searchEngines.find((item) => item.id === searchScope);
        if (engine) {
          window.open(buildEngineUrl(engine, q), '_blank', 'noopener,noreferrer');
          return;
        }
      }

      // In local mode: if exactly 1 link matches across dock/main, open it; if 0 match, open default search engine
      const firstMatch =
        filteredDockLinks[0] || visibleGroups[0]?.links?.[0] || null;
      if (firstMatch && matchedCount + filteredDockLinks.length === 1) {
        onOpenLink(firstMatch);
        return;
      }
      if (!firstMatch) {
        const defaultEngine =
          searchEngines.find((item) => item.id === settings.defaultSearchEngine) ||
          searchEngines[0] ||
          FALLBACK_ENGINES[0];
        window.open(buildEngineUrl(defaultEngine, q), '_blank', 'noopener,noreferrer');
      }
    },
    [
      searchQuery,
      searchScope,
      searchEngines,
      filteredDockLinks,
      visibleGroups,
      matchedCount,
      settings.defaultSearchEngine,
      onOpenLink,
    ],
  );

  const handleSelectCategory = (groupId: string) => {
    setSelectedGroupId(groupId);
    if (groupId !== 'all' && mainGridRef.current) {
      const rect = mainGridRef.current.getBoundingClientRect();
      if (rect.top < 0 || rect.top > window.innerHeight * 0.7) {
        mainGridRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const dateZh = `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS_ZH[now.getDay()]}`;

  const cpuPercent = metrics ? Math.round(metrics.cpu.usagePercent) : null;
  const memPercent = metrics ? Math.round(metrics.memory.usagePercent) : null;
  const diskPercent = metrics?.disk ? Math.round(metrics.disk.usagePercent) : null;
  const onlineRatioPercent =
    serviceHealthSummary.monitored > 0
      ? Math.round((serviceHealthSummary.online / serviceHealthSummary.monitored) * 100)
      : null;

  return (
    <div className="obsidian-canvas relative z-10 min-h-screen text-slate-100">
      <div className="mx-auto flex max-w-[1380px] flex-col px-4 pt-4 pb-14 sm:px-6 lg:px-8">
        {/* ================================================================= */}
        {/* Top Studio Navigation Bar                                         */}
        {/* ================================================================= */}
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          {/* Left: Brand Identity + Authenticated View Switcher Capsule */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-3">
              <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-b from-white/[0.09] to-white/[0.03] ring-1 ring-inset ring-white/[0.12] shadow-[0_0_24px_-4px_rgba(52,211,153,0.35)]">
                <svg
                  viewBox="0 0 32 32"
                  className="h-5 w-5"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="flynav-diamond" x1="4" y1="4" x2="28" y2="28">
                      <stop stopColor="#34D399" />
                      <stop offset="1" stopColor="#818CF8" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M16 4.5L26.5 13L16 27.5L5.5 13L16 4.5Z"
                    fill="url(#flynav-diamond)"
                    fillOpacity="0.22"
                    stroke="url(#flynav-diamond)"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M16 4.5V27.5M5.5 13H26.5"
                    stroke="url(#flynav-diamond)"
                    strokeOpacity="0.55"
                    strokeWidth="1.25"
                  />
                </svg>
              </div>
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-[17px] font-semibold tracking-tight text-slate-50">
                  {settings.siteTitle || 'FlyNav'}
                </h1>
                <span className="hidden rounded-full border border-white/[0.08] bg-white/[0.035] px-2 py-0.5 font-mono text-[10px] text-slate-400 sm:inline-block">
                  v1.0
                </span>
                {!isAuthenticated && settings.siteSubtitle && (
                  <span className="hidden text-xs text-slate-500 lg:inline-block">
                    {settings.siteSubtitle}
                  </span>
                )}
              </div>
            </div>

            {/* Authenticated-only Top Segmented Switcher: 导航面板 | 服务器中控 | 管理后台 */}
            {isAuthenticated && (
              <nav
                aria-label="主工作区切换"
                className="bento-glass inline-flex items-center rounded-full p-1 text-xs"
              >
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.11] px-3 py-1 font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
                  <Compass className="h-3.5 w-3.5 text-emerald-300" />
                  <span>导航面板</span>
                </span>

                <button
                  type="button"
                  onClick={() => onOpenServers(undefined, 'overview')}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium text-slate-300 transition-all hover:bg-white/[0.06] hover:text-white"
                >
                  <Terminal className="h-3.5 w-3.5 text-sky-300" />
                  <span>服务器中控</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-300">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        onlineServersCount > 0 ? 'bg-emerald-400' : 'bg-slate-500',
                      )}
                    />
                    {onlineServersCount}/{servers.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium text-slate-300 transition-all hover:bg-white/[0.06] hover:text-white"
                >
                  <Settings2 className="h-3.5 w-3.5 text-indigo-300" />
                  <span>管理后台</span>
                </button>
              </nav>
            )}
          </div>

          {/* Right: Network Capsule + ⌘K Trigger + Auth Action */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            {/* LAN / WAN Capsule Segmented Switch */}
            <div
              className="bento-glass inline-flex items-center rounded-full p-1 text-xs"
              role="group"
              aria-label="内外网通道切换"
            >
              <button
                type="button"
                onClick={() => onChangeNetworkMode('lan')}
                title="强制使用内网 LAN 地址"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-all',
                  effectiveMode === 'lan'
                    ? 'bg-emerald-500/18 text-emerald-300 shadow-[inset_0_1px_0_rgba(52,211,153,0.35),0_0_14px_-2px_rgba(52,211,153,0.35)] ring-1 ring-emerald-400/30'
                    : 'text-slate-400 hover:text-slate-200',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    effectiveMode === 'lan'
                      ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                      : 'bg-slate-600',
                  )}
                />
                <span>LAN</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeNetworkMode('wan')}
                title="强制使用外网 WAN 地址"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-all',
                  effectiveMode === 'wan'
                    ? 'bg-indigo-500/20 text-indigo-300 shadow-[inset_0_1px_0_rgba(129,140,248,0.35),0_0_14px_-2px_rgba(129,140,248,0.35)] ring-1 ring-indigo-400/30'
                    : 'text-slate-400 hover:text-slate-200',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    effectiveMode === 'wan'
                      ? 'bg-indigo-400 shadow-[0_0_6px_rgba(129,140,248,0.9)]'
                      : 'bg-slate-600',
                  )}
                />
                <span>WAN</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeNetworkMode('auto')}
                title={
                  networkMode === 'auto'
                    ? `自动感知中 · 当前判定为 ${effectiveMode.toUpperCase()}`
                    : '恢复自动探测内/外网环境'
                }
                className={cn(
                  'ml-0.5 hidden rounded-full px-2 py-1 font-mono text-[10px] transition-colors sm:inline-flex sm:items-center sm:gap-1',
                  networkMode === 'auto'
                    ? 'bg-white/[0.08] text-slate-200'
                    : 'text-slate-500 hover:text-slate-300',
                )}
              >
                {probingNetwork ? '探测...' : 'AUTO'}
              </button>
            </div>

            {/* ⌘K Command Palette Trigger */}
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="打开全局命令面板"
              className="bento-glass inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs text-slate-300 transition-all hover:border-white/[0.15] hover:text-white"
            >
              <Command className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden sm:inline">命令</span>
              <kbd className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                ⌘K
              </kbd>
            </button>

            {/* Theme & Background Appearance Popover */}
            <AppearancePopover />

            {/* Unauthenticated: Prominent Admin Login / Setup Entry (NO server console link) */}
            {!isAuthenticated ? (
              <button
                type="button"
                onClick={onOpenAdmin}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all',
                  !auth.initialized
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 shadow-[0_0_20px_-4px_rgba(52,211,153,0.4)] hover:bg-emerald-500/22'
                    : 'border-indigo-400/35 bg-indigo-500/15 text-indigo-100 shadow-[0_0_20px_-4px_rgba(99,102,241,0.45)] hover:border-indigo-300/50 hover:bg-indigo-500/25',
                )}
              >
                {!auth.initialized ? (
                  <>
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                    </span>
                    <span>初始化后台</span>
                  </>
                ) : (
                  <>
                    <LogIn className="h-3.5 w-3.5 text-indigo-300" />
                    <span>管理员登录</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAdmin}
                title={`已登录管理员：${auth.user?.username || 'admin'}`}
                className="bento-glass hidden items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium text-emerald-200 transition-all hover:border-emerald-400/30 hover:text-white md:inline-flex"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
                <span className="max-w-[96px] truncate font-mono text-[11px]">
                  {auth.user?.username || 'admin'}
                </span>
              </button>
            )}
          </div>
        </header>

        {/* ================================================================= */}
        {/* Dual-Core Bento Hero (Left 5 cols / Right 7 cols Deck)            */}
        {/* ================================================================= */}
        <section className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Bento (5 cols): Strictly bifurcated by auth.authenticated */}
          {!isAuthenticated ? (
            /* PUBLIC MODE: Obsidian Clock & Public Workspace Card (ZERO host/server info) */
            <div className="bento-card relative flex flex-col justify-between overflow-hidden rounded-[24px] bg-[radial-gradient(380px_circle_at_0%_0%,rgba(52,211,153,0.08),transparent_55%),radial-gradient(340px_circle_at_100%_100%,rgba(99,102,241,0.09),transparent_55%)] p-5 lg:col-span-5">
              {/* Top: Large Obsidian Clock & Chinese Date */}
              <div className="flex items-start justify-between gap-3">
                <div>
                  {settings.showClock !== false ? (
                    <div className="flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-[40px] leading-none font-semibold tracking-tight text-slate-50 sm:text-[44px]">
                        {hours}:{minutes}
                      </span>
                      <span className="text-lg font-medium text-slate-500">
                        :{seconds}
                      </span>
                    </div>
                  ) : (
                    <div className="text-xl font-semibold tracking-tight text-slate-50">
                      {settings.siteTitle || 'FlyNav'}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{dateZh}</span>
                    <span className="text-slate-700">·</span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/20 bg-emerald-500/[0.08] px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      <Globe className="h-2.5 w-2.5" />
                      公开工作区
                    </span>
                  </div>
                </div>
              </div>

              {/* Middle: Clean Public Navigation Statistics */}
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <div className="bento-inset flex flex-col justify-between rounded-2xl px-3.5 py-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <Layers className="h-3.5 w-3.5 text-emerald-400/80" />
                    <span>公开导航分组</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-semibold tabular-nums text-slate-50">
                      {groups.length}
                    </span>
                    <span className="text-[11px] text-slate-500">个分区</span>
                  </div>
                  <div className="mt-1 truncate text-[10px] text-slate-500">
                    {groups.length > 0
                      ? groups
                          .slice(0, 4)
                          .map((g) => g.name)
                          .join(' · ')
                      : '精选公开入口'}
                  </div>
                </div>

                <div className="bento-inset flex flex-col justify-between rounded-2xl px-3.5 py-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <Compass className="h-3.5 w-3.5 text-indigo-400/80" />
                    <span>公开收录站点</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-semibold tabular-nums text-slate-50">
                      {totalLinksCount}
                    </span>
                    <span className="text-[11px] text-slate-500">个直达</span>
                  </div>
                  <div className="mt-1 flex items-center gap-1 truncate text-[10px] text-slate-500">
                    <Wifi className="h-2.5 w-2.5 shrink-0 text-slate-500" />
                    <span>
                      {effectiveMode === 'lan' ? '内网 LAN 通道' : '外网 WAN 通道'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Bottom: Frosted Glass Admin Unlock CTA Bar */}
              <button
                type="button"
                onClick={onOpenAdmin}
                className="group mt-4 flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2.5 text-left backdrop-blur-md transition-all hover:border-indigo-400/35 hover:bg-indigo-500/[0.11]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-indigo-400/25 bg-indigo-500/15 text-indigo-300 transition-colors group-hover:bg-indigo-500/25">
                    <ShieldCheck className="h-3.5 w-3.5" />
                  </div>
                  <span className="truncate text-xs font-medium text-slate-200 group-hover:text-white">
                    {!auth.initialized
                      ? '初始化管理员 · 解锁私密导航（服务 / 工作）与多服务器 SSH 中控'
                      : '登录管理员 · 解锁私密导航（服务 / 工作）与多服务器 SSH 中控'}
                  </span>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-200" />
              </button>
            </div>
          ) : (
            /* AUTHENTICATED MODE: Full Real-Time Cluster / Host Telemetry */
            <div className="bento-card flex flex-col justify-between rounded-[24px] p-5 lg:col-span-5">
              {/* Clock + Date + Hostname + Refresh Health */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {settings.showClock !== false ? (
                    <div className="flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-[36px] leading-none font-semibold tracking-tight text-slate-50 sm:text-[40px]">
                        {hours}:{minutes}
                      </span>
                      <span className="text-base font-medium text-slate-500">
                        :{seconds}
                      </span>
                    </div>
                  ) : (
                    <div className="text-lg font-semibold text-slate-100">
                      HomeLab Telemetry
                    </div>
                  )}
                  <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-400">
                    <span className="shrink-0">{dateZh}</span>
                    {metrics?.hostname && (
                      <>
                        <span className="text-slate-700">·</span>
                        <span className="truncate font-mono text-[11px] text-slate-500">
                          {metrics.hostname}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onRefreshHealth}
                  disabled={refreshingHealth}
                  title="立即刷新服务探活与系统指标"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.035] text-slate-400 transition-all hover:border-white/[0.15] hover:bg-white/[0.07] hover:text-slate-100 disabled:opacity-50"
                >
                  <RefreshCw
                    className={cn(
                      'h-4 w-4',
                      refreshingHealth && 'animate-spin text-emerald-400',
                    )}
                  />
                </button>
              </div>

              {/* Cluster Nodes Overview Card (when SSH servers exist) OR 4-tile Local Telemetry */}
              {servers.length > 0 ? (
                <div className="mt-3 flex flex-1 flex-col justify-between">
                  <div>
                    {/* Compact 1-Line Cluster Summary Strip */}
                    <div className="mb-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
                      <button
                        type="button"
                        onClick={() => onOpenServers(undefined, 'overview')}
                        className="bento-inset inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-emerald-300 transition-colors hover:border-emerald-400/35"
                        title="查看服务器集群概览"
                      >
                        <Server className="h-3 w-3 text-emerald-400" />
                        <span>
                          {onlineServersCount}/{servers.length} 在线
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenServers(undefined, 'docker')}
                        className="bento-inset inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-cyan-300 transition-colors hover:border-cyan-400/35"
                        title="直达 Docker 容器管理"
                      >
                        <Box className="h-3 w-3 text-cyan-400" />
                        <span>
                          {clusterSummary.hasDocker
                            ? `${clusterSummary.dockerRunning}/${clusterSummary.dockerTotal} 容器`
                            : 'Docker —'}
                        </span>
                      </button>

                      <span className="bento-inset inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-indigo-300">
                        <Activity className="h-3 w-3 text-indigo-400" />
                        <span>
                          {clusterSummary.avgRttMs != null
                            ? `${clusterSummary.avgRttMs}ms`
                            : '—'}
                        </span>
                      </span>
                    </div>

                    {/* Compact 2x2 Bento Node Grid (keeps left & right Hero heights balanced) */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {previewServers.map((srv) => {
                        const isOnline = srv.lastStatus === 'online';
                        const isOffline = srv.lastStatus === 'offline';
                        const m = srv.lastMetrics;
                        const srvCpu = m != null ? Math.round(m.cpuPercent) : null;
                        const srvMem = m != null ? Math.round(m.memPercent) : null;
                        const srvDisk = m != null ? Math.round(m.diskPercent) : null;
                        const cpuTone = getGaugeTone(srvCpu ?? 0);
                        const memTone = getGaugeTone(srvMem ?? 0);
                        const diskTone = getGaugeTone(srvDisk ?? 0);
                        const hasNodeDocker = m?.dockerTotal != null;

                        return (
                          <div
                            key={srv.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => onOpenServers(srv.id, 'overview')}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onOpenServers(srv.id, 'overview');
                              }
                            }}
                            title={`查看「${srv.name}」服务器概览`}
                            className="bento-inset group flex cursor-pointer flex-col justify-between gap-1.5 rounded-xl px-2.5 py-2 transition-all hover:border-indigo-400/35 hover:bg-white/[0.04]"
                          >
                            {/* Top Row: Status + Name + Region + Quick Actions */}
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  title={
                                    isOnline
                                      ? '在线'
                                      : isOffline
                                        ? srv.lastError || '离线'
                                        : '待检测'
                                  }
                                  className={cn(
                                    'h-1.5 w-1.5 shrink-0 rounded-full',
                                    isOnline &&
                                      'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]',
                                    isOffline &&
                                      'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.7)]',
                                    !isOnline && !isOffline && 'bg-slate-600',
                                  )}
                                />
                                <span className="truncate text-[11.5px] font-semibold text-slate-100 transition-colors group-hover:text-white">
                                  {srv.name}
                                </span>
                                {srv.region && (
                                  <span className="shrink-0 rounded border border-white/[0.08] bg-white/[0.04] px-1 py-0.2 text-[9px] font-medium text-slate-400">
                                    {srv.region}
                                  </span>
                                )}
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenServers(srv.id, 'docker');
                                  }}
                                  title={
                                    hasNodeDocker
                                      ? `管理 ${srv.name} Docker 容器 (${m.dockerRunning ?? 0}/${m.dockerTotal} 运行中)`
                                      : `查看 ${srv.name} Docker 容器`
                                  }
                                  aria-label={`管理 ${srv.name} Docker 容器`}
                                  className={cn(
                                    'inline-flex h-5 items-center gap-0.5 rounded-md border px-1.5 font-mono text-[9.5px] font-medium tabular-nums transition-all',
                                    hasNodeDocker
                                      ? 'border-cyan-400/25 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400/45 hover:bg-cyan-500/20'
                                      : 'border-white/[0.08] bg-white/[0.03] text-slate-400 hover:border-cyan-400/35 hover:text-cyan-200',
                                  )}
                                >
                                  <Box className="h-2.5 w-2.5" />
                                  {hasNodeDocker && (
                                    <span>
                                      {m.dockerRunning ?? 0}/{m.dockerTotal}
                                    </span>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenServers(srv.id, 'terminal');
                                  }}
                                  title={`直接打开 ${srv.name} Web SSH 终端`}
                                  aria-label={`直接打开 ${srv.name} Web SSH 终端`}
                                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-white/[0.09] bg-white/[0.04] text-slate-300 transition-all hover:border-emerald-400/40 hover:bg-emerald-500/15 hover:text-emerald-200"
                                >
                                  <Terminal className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            </div>

                            {/* Bottom Row: Compact CPU / RAM / Disk Telemetry */}
                            <div className="flex items-center justify-between gap-1 font-mono text-[10px] tabular-nums">
                              {srvCpu != null && srvMem != null && srvDisk != null ? (
                                <>
                                  <span className="text-slate-500">
                                    CPU{' '}
                                    <span className={cn('font-semibold', cpuTone.text)}>
                                      {srvCpu}%
                                    </span>
                                  </span>
                                  <span className="text-slate-500">
                                    RAM{' '}
                                    <span
                                      className={cn(
                                        'font-semibold',
                                        srvMem < 75 ? 'text-indigo-300' : memTone.text,
                                      )}
                                    >
                                      {srvMem}%
                                    </span>
                                  </span>
                                  <span className="text-slate-500">
                                    盘{' '}
                                    <span
                                      className={cn(
                                        'font-semibold',
                                        srvDisk < 75 ? 'text-sky-300' : diskTone.text,
                                      )}
                                    >
                                      {srvDisk}%
                                    </span>
                                  </span>
                                </>
                              ) : (
                                <span className="truncate text-slate-500">
                                  {isOffline ? '连接离线' : srv.host}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Footer Strip: Open Full Server Overview */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                    <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500">
                      <Wifi className="h-3 w-3" />
                      <span>{effectiveMode === 'lan' ? '内网直连' : '外网访问'}</span>
                      {servers.length > previewServers.length && (
                        <span className="text-slate-500">
                          · 共 {servers.length} 台
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenServers(undefined, 'overview')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300 transition-colors hover:text-emerald-200"
                    >
                      <span>进入服务器概览</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* 4 Local Server Micro-Gauge Bars */}
                  {settings.showHealthMetrics !== false && (
                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                      <TelemetryGauge
                        icon={<Cpu className="h-3.5 w-3.5 text-emerald-400/80" />}
                        label="CPU 占用"
                        primary={cpuPercent != null ? `${cpuPercent}%` : '—'}
                        secondary={
                          metrics
                            ? `${metrics.cpu.cores} 核${
                                metrics.cpu.temperatureC != null
                                  ? ` · ${Math.round(metrics.cpu.temperatureC)}°C`
                                  : ` · 负载 ${metrics.cpu.loadAvg[0].toFixed(2)}`
                              }`
                            : '采集指标中...'
                        }
                        percent={cpuPercent}
                      />

                      <TelemetryGauge
                        icon={
                          <MemoryStick className="h-3.5 w-3.5 text-indigo-400/80" />
                        }
                        label="内存占用"
                        primary={memPercent != null ? `${memPercent}%` : '—'}
                        secondary={
                          metrics
                            ? `${formatBytes(metrics.memory.usedBytes)} / ${formatBytes(metrics.memory.totalBytes)}`
                            : '采集指标中...'
                        }
                        percent={memPercent}
                        customBarClass={
                          memPercent != null && memPercent < 75
                            ? 'from-indigo-500 to-sky-400'
                            : undefined
                        }
                        customTextClass={
                          memPercent != null && memPercent < 75
                            ? 'text-indigo-300'
                            : undefined
                        }
                      />

                      <TelemetryGauge
                        icon={
                          <HardDrive className="h-3.5 w-3.5 text-sky-400/80" />
                        }
                        label="磁盘占用"
                        primary={diskPercent != null ? `${diskPercent}%` : '—'}
                        secondary={
                          metrics?.disk
                            ? `剩余 ${formatBytes(metrics.disk.freeBytes)}`
                            : '暂未获取磁盘数据'
                        }
                        percent={diskPercent}
                        customBarClass={
                          diskPercent != null && diskPercent < 75
                            ? 'from-sky-500 to-cyan-300'
                            : undefined
                        }
                        customTextClass={
                          diskPercent != null && diskPercent < 75
                            ? 'text-sky-300'
                            : undefined
                        }
                      />

                      <TelemetryGauge
                        icon={
                          <Activity className="h-3.5 w-3.5 text-teal-400/80" />
                        }
                        label="服务在线"
                        primary={
                          serviceHealthSummary.monitored > 0
                            ? `${serviceHealthSummary.online}/${serviceHealthSummary.monitored}`
                            : `${serviceHealthSummary.total}`
                        }
                        secondary={
                          serviceHealthSummary.avgLatencyMs != null
                            ? `平均延迟 ${Math.round(serviceHealthSummary.avgLatencyMs)} ms`
                            : serviceHealthSummary.monitored > 0
                              ? '等待首次探活'
                              : '暂未启用探活'
                        }
                        percent={onlineRatioPercent ?? 100}
                        customBarClass={
                          onlineRatioPercent != null && onlineRatioPercent < 60
                            ? 'from-rose-500 to-amber-400'
                            : 'from-emerald-400 to-teal-300'
                        }
                        customTextClass={
                          onlineRatioPercent != null && onlineRatioPercent < 60
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                        }
                      />
                    </div>
                  )}

                  {/* Telemetry Footer Strip: Uptime + Docker + Add SSH Servers CTA */}
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 font-mono text-[11px] text-slate-500">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Server className="h-3.5 w-3.5 text-slate-500" />
                        <span>
                          运行 {metrics ? formatUptime(metrics.uptimeSeconds) : '—'}
                        </span>
                      </span>

                      {metrics?.docker?.available && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/20 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-300 tabular-nums">
                          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                          Docker {metrics.docker.running}/{metrics.docker.total}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenServers(undefined, 'overview')}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/[0.09] px-2.5 py-0.5 font-sans text-[11px] font-medium text-emerald-300 transition-all hover:border-emerald-400/45 hover:bg-emerald-500/18 hover:text-emerald-200"
                    >
                      <Plus className="h-3 w-3" />
                      <span>接入多台 SSH 服务器</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Right Bento: Spotlight Search + Quick Launch Dock (7 cols) */}
          <div className="bento-card flex flex-col justify-between gap-4 rounded-[24px] p-5 lg:col-span-7">
            {/* Upper: Integrated Spotlight Search */}
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                {/* Search Scope / Engine Pills */}
                <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setSearchScope('local')}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all',
                      searchScope === 'local'
                        ? 'bg-white/[0.11] text-white ring-1 ring-inset ring-white/[0.14]'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                    )}
                  >
                    <Sparkles className="h-3 w-3 text-emerald-300" />
                    <span>站内</span>
                  </button>

                  {searchEngines.map((engine) => (
                    <button
                      key={engine.id}
                      type="button"
                      onClick={() => setSearchScope(engine.id)}
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-all',
                        searchScope === engine.id
                          ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-inset ring-indigo-400/30'
                          : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                      )}
                    >
                      <span>{engine.name}</span>
                    </button>
                  ))}
                </div>

                <span className="hidden text-[11px] text-slate-500 sm:inline">
                  支持即时过滤 · 回车外部搜索
                </span>
              </div>

              <form onSubmit={handleSpotlightSubmit} className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    searchScope === 'local'
                      ? '输入关键词实时过滤全部导航卡片，或输入 g / b / gh 关键词直达外部搜索...'
                      : `在 ${searchEngines.find((e) => e.id === searchScope)?.name || '搜索引擎'} 中搜索，按回车直达...`
                  }
                  className="bento-inset h-12 w-full rounded-2xl pr-24 pl-11 text-sm text-slate-100 placeholder:text-slate-500 transition-all focus:border-indigo-400/40 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
                <div className="absolute top-1/2 right-2.5 flex -translate-y-1/2 items-center gap-1.5">
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="清除搜索"
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.05] px-2.5 py-1 font-mono text-[11px] text-slate-400 transition-colors hover:border-white/[0.16] hover:text-slate-200"
                  >
                    ⌘K
                  </button>
                </div>
              </form>
            </div>

            {/* Lower: Apple-style Squircle Quick Launch Dock */}
            <div className="flex flex-1 flex-col justify-center">
              <div className="mb-2 flex items-center justify-between px-0.5">
                <span className="text-[11px] font-medium tracking-wide text-slate-400">
                  {dockGroups[0]?.name || '常用'} · Quick Dock
                </span>
                <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                  {filteredDockLinks.length} 项直达
                </span>
              </div>

              <div className="bento-inset rounded-[18px] p-2.5">
                {loading && dockLinks.length === 0 ? (
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div
                        key={i}
                        className="flex flex-col items-center gap-1.5 py-1.5"
                      >
                        <div className="h-11 w-11 animate-pulse rounded-[14px] bg-white/[0.05]" />
                        <div className="h-2.5 w-10 animate-pulse rounded bg-white/[0.04]" />
                      </div>
                    ))}
                  </div>
                ) : filteredDockLinks.length === 0 ? (
                  <div className="py-5 text-center text-xs text-slate-500">
                    {searchQuery.trim()
                      ? '常用 Dock 中无匹配站点'
                      : '可在后台将常用分组设为 Dock 视图展示于此'}
                  </div>
                ) : (
                  <div className="no-scrollbar flex items-stretch gap-1.5 overflow-x-auto sm:grid sm:grid-cols-4 md:grid-cols-8">
                    {filteredDockLinks.map((link) => {
                      const resolved = resolveLinkUrl(link, effectiveMode);
                      return (
                        <a
                          key={link.id}
                          href={resolved.url || '#'}
                          target={link.openTarget || '_blank'}
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            e.preventDefault();
                            onOpenLink(link);
                          }}
                          title={
                            link.description
                              ? `${link.title} · ${link.description}`
                              : link.title
                          }
                          className="group flex min-w-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2 transition-all hover:bg-white/[0.06]"
                        >
                          <div className="relative transition-transform duration-200 group-hover:-translate-y-1 group-hover:scale-105">
                            <ServiceIcon
                              icon={link.icon}
                              title={link.title}
                              size="lg"
                            />
                            {isAuthenticated && link.visibility === 'auth' && (
                              <span
                                title="仅管理员登录后可见"
                                className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-amber-400/40 bg-[#0D1017] text-amber-300 shadow"
                              >
                                <Lock className="h-2.5 w-2.5" />
                              </span>
                            )}
                          </div>
                          <span className="max-w-full truncate text-[11px] font-medium text-slate-300 transition-colors group-hover:text-white">
                            {link.title}
                          </span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Matching Compact Footer Strip for Visual Symmetry */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 font-mono text-[11px] text-slate-500 tabular-nums">
              <div className="flex items-center gap-2">
                <span>已收录 {totalLinksCount} 站点</span>
                {serviceHealthSummary.monitored > 0 && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="text-emerald-400/90">
                      服务在线 {serviceHealthSummary.online}/{serviceHealthSummary.monitored}
                    </span>
                  </>
                )}
              </div>
              <span className="text-[10.5px] text-slate-500">
                按 ⌘K 极速检索或跳转任意服务
              </span>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* Sticky Category Pills Navigation Bar                              */}
        {/* ================================================================= */}
        <div
          ref={mainGridRef}
          className="sticky top-3 z-20 mb-6 flex items-center justify-between gap-3"
        >
          <nav
            aria-label="站点分组筛选"
            className="bento-glass no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto rounded-full px-2 py-1.5"
          >
            <button
              type="button"
              onClick={() => handleSelectCategory('all')}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all',
                selectedGroupId === 'all'
                  ? 'bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                  : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
              )}
            >
              <span>全部</span>
              <span className="rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                {totalMainLinksCount}
              </span>
            </button>

            {mainGroups.map((group) => {
              const count = group.links?.length || 0;
              const active = selectedGroupId === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => handleSelectCategory(group.id)}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all',
                    active
                      ? 'bg-indigo-500/22 text-indigo-100 ring-1 ring-inset ring-indigo-400/35'
                      : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
                  )}
                >
                  <span>{group.name}</span>
                  {isAuthenticated && group.visibility === 'auth' && (
                    <Lock className="h-2.5 w-2.5 text-amber-300/85" />
                  )}
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                      active
                        ? 'bg-indigo-400/25 text-indigo-200'
                        : 'bg-white/[0.06] text-slate-500',
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}

            {searchQuery.trim() && (
              <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
                <span className="hidden font-mono text-[11px] text-emerald-300 sm:inline">
                  命中 {matchedCount + filteredDockLinks.length} 项
                </span>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:bg-white/[0.1] hover:text-white"
                >
                  <X className="h-3 w-3" />
                  <span>清除筛选</span>
                </button>
              </div>
            )}
          </nav>
        </div>

        {/* ================================================================= */}
        {/* Main Bento Content Groups                                         */}
        {/* ================================================================= */}
        <main className="flex flex-col gap-8">
          {loading && groups.length === 0 ? (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="bento-card h-28 animate-pulse rounded-[20px] p-4"
                />
              ))}
            </div>
          ) : visibleGroups.length === 0 ? (
            <div className="bento-card flex flex-col items-center justify-center rounded-[24px] px-6 py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04] ring-1 ring-inset ring-white/[0.08]">
                <Search className="h-5 w-5 text-slate-500" />
              </div>
              <p className="text-sm font-medium text-slate-200">
                {searchQuery.trim()
                  ? `未在站内找到与 “${searchQuery.trim()}” 相关的服务`
                  : '当前分组暂无站点'}
              </p>
              {searchQuery.trim() && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {searchEngines.slice(0, 3).map((engine) => (
                    <button
                      key={engine.id}
                      type="button"
                      onClick={() =>
                        window.open(
                          buildEngineUrl(engine, searchQuery),
                          '_blank',
                          'noopener,noreferrer',
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/25 bg-indigo-500/12 px-3.5 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/22"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      <span>用 {engine.name} 搜索</span>
                      <ExternalLink className="h-3 w-3 opacity-70" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/[0.08]"
                  >
                    重置搜索
                  </button>
                </div>
              )}
            </div>
          ) : (
            visibleGroups.map((group) => {
              const links = group.links || [];
              const monitoredInGroup = links.filter((l) => l.healthEnabled);
              const onlineInGroup = monitoredInGroup.filter((l) => {
                const h = healthMap[l.id] || l.health;
                return h?.status === 'up' || h?.status === 'degraded';
              }).length;

              return (
                <section key={group.id} className="flex flex-col gap-3.5">
                  {/* Group Section Header */}
                  <div className="flex items-center justify-between gap-3 px-1">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-[15px] font-semibold tracking-tight text-slate-100">
                        {group.name}
                      </h2>
                      {isAuthenticated && group.visibility === 'auth' && (
                        <PrivateBadge />
                      )}
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {links.length}
                      </span>
                      {group.description && (
                        <span className="hidden text-xs text-slate-500 sm:inline">
                          {group.description}
                        </span>
                      )}
                    </div>

                    {monitoredInGroup.length > 0 && (
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/15 bg-emerald-500/[0.07] px-2.5 py-0.5 font-mono text-[10px] text-emerald-300 tabular-nums">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        <span>
                          {onlineInGroup}/{monitoredInGroup.length} 在线
                        </span>
                      </div>
                    )}
                  </div>

                  {/* VIEW MODE 1: BENTO (4-col asymmetric grid with 2x1 hero tiles + live health) */}
                  {group.viewMode === 'bento' && (
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      {links.map((link) => {
                        const isWide = link.cardSize === '2x1';
                        const resolved = resolveLinkUrl(link, effectiveMode);
                        const host = extractHost(resolved.url);
                        const health = healthMap[link.id] || link.health;

                        return (
                          <a
                            key={link.id}
                            href={resolved.url || '#'}
                            target={link.openTarget || '_blank'}
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              onOpenLink(link);
                            }}
                            className={cn(
                              'bento-tile group flex flex-col justify-between rounded-[20px] p-4',
                              isWide &&
                                'sm:col-span-2 bg-[radial-gradient(420px_circle_at_92%_0%,rgba(99,102,241,0.11),transparent_58%)]',
                              searchQuery.trim() &&
                                'ring-1 ring-emerald-400/20',
                            )}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3.5">
                                <ServiceIcon
                                  icon={link.icon}
                                  title={link.title}
                                  size={isWide ? 'lg' : 'md'}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <h3 className="truncate text-[15px] font-semibold text-slate-100 transition-colors group-hover:text-white">
                                      {link.title}
                                    </h3>
                                    {isAuthenticated &&
                                      link.visibility === 'auth' && (
                                        <PrivateBadge compact />
                                      )}
                                    {resolved.hasDualUrl && (
                                      <span
                                        className={cn(
                                          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase',
                                          resolved.channel === 'lan'
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : 'bg-indigo-500/15 text-indigo-300',
                                        )}
                                      >
                                        {resolved.channel}
                                      </span>
                                    )}
                                  </div>
                                  <p
                                    className={cn(
                                      'mt-0.5 text-xs text-slate-400',
                                      isWide ? 'line-clamp-2' : 'truncate',
                                    )}
                                  >
                                    {link.description || host || '点击访问服务'}
                                  </p>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                <HealthBadge
                                  health={health}
                                  enabled={link.healthEnabled}
                                />
                                {!link.healthEnabled && (
                                  <ArrowUpRight className="h-4 w-4 text-slate-600 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-indigo-300" />
                                )}
                              </div>
                            </div>

                            <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5">
                              <span className="truncate font-mono text-[11px] text-slate-500 transition-colors group-hover:text-slate-300">
                                {host || '—'}
                              </span>

                              <div className="flex shrink-0 items-center gap-1.5">
                                {isWide &&
                                  (link.tags || []).slice(0, 3).map((tag) => (
                                    <span
                                      key={tag}
                                      className="hidden rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-slate-400 sm:inline-block"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                <ArrowUpRight className="h-3.5 w-3.5 text-slate-600 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-200" />
                              </div>
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  )}

                  {/* VIEW MODE 2: CARD (Refined 4-col two-row info cards, e.g. AI工具) */}
                  {group.viewMode === 'card' && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {links.map((link) => {
                        const resolved = resolveLinkUrl(link, effectiveMode);
                        const host = extractHost(resolved.url);
                        const health = healthMap[link.id] || link.health;

                        return (
                          <a
                            key={link.id}
                            href={resolved.url || '#'}
                            target={link.openTarget || '_blank'}
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              onOpenLink(link);
                            }}
                            className={cn(
                              'bento-tile group flex items-start gap-3.5 rounded-[18px] p-3.5',
                              searchQuery.trim() &&
                                'ring-1 ring-emerald-400/20',
                            )}
                          >
                            <ServiceIcon
                              icon={link.icon}
                              title={link.title}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <h3 className="truncate text-sm font-semibold text-slate-100 transition-colors group-hover:text-white">
                                    {link.title}
                                  </h3>
                                  {isAuthenticated &&
                                    link.visibility === 'auth' && (
                                      <PrivateBadge compact />
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <HealthBadge
                                    health={health}
                                    enabled={link.healthEnabled}
                                    compact
                                  />
                                  <ArrowUpRight className="h-3.5 w-3.5 text-slate-600 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-indigo-300 group-hover:opacity-100" />
                                </div>
                              </div>
                              <p className="mt-1 line-clamp-1 text-xs text-slate-400">
                                {link.description || host}
                              </p>
                              <div className="mt-2 flex items-center gap-1.5">
                                <span className="truncate font-mono text-[10px] text-slate-500">
                                  {host}
                                </span>
                                {resolved.hasDualUrl && (
                                  <span
                                    className={cn(
                                      'shrink-0 rounded px-1 py-0.5 font-mono text-[9px] uppercase',
                                      resolved.channel === 'lan'
                                        ? 'bg-emerald-500/15 text-emerald-300'
                                        : 'bg-indigo-500/15 text-indigo-300',
                                    )}
                                  >
                                    {resolved.channel}
                                  </span>
                                )}
                              </div>
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  )}

                  {/* VIEW MODE 3: COMPACT (High-density 4-5 col capsule tiles, e.g. 学习/资源/平台) */}
                  {group.viewMode === 'compact' && (
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                      {links.map((link) => {
                        const resolved = resolveLinkUrl(link, effectiveMode);
                        const host = extractHost(resolved.url);
                        const health = healthMap[link.id] || link.health;

                        return (
                          <a
                            key={link.id}
                            href={resolved.url || '#'}
                            target={link.openTarget || '_blank'}
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              onOpenLink(link);
                            }}
                            title={
                              link.description
                                ? `${link.title} · ${link.description}`
                                : `${link.title} (${host})`
                            }
                            className={cn(
                              'bento-tile group flex items-center gap-2.5 rounded-[15px] px-3 py-2.5',
                              searchQuery.trim() &&
                                'ring-1 ring-emerald-400/20',
                            )}
                          >
                            <ServiceIcon
                              icon={link.icon}
                              title={link.title}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-[13px] font-medium text-slate-200 transition-colors group-hover:text-white">
                                  {link.title}
                                </span>
                                {isAuthenticated &&
                                  link.visibility === 'auth' && (
                                    <PrivateBadge compact />
                                  )}
                                <HealthBadge
                                  health={health}
                                  enabled={link.healthEnabled}
                                  compact
                                />
                              </div>
                              <div className="truncate text-[11px] text-slate-500">
                                {link.description || host}
                              </div>
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </main>

        {/* ================================================================= */}
        {/* Minimal Studio Status Footer                                      */}
        {/* ================================================================= */}
        <footer className="mt-14 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-5 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  effectiveMode === 'lan' ? 'bg-emerald-400' : 'bg-indigo-400',
                )}
              />
              <span>
                通道：{effectiveMode === 'lan' ? '内网 LAN' : '外网 WAN'}
                {networkMode === 'auto' ? ' (自动感知)' : ' (手动锁定)'}
              </span>
            </span>
            <span className="text-slate-700">·</span>
            <span className="font-mono tabular-nums">
              共 {totalLinksCount} 个站点 / {groups.length} 个分组
            </span>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="hidden items-center gap-1.5 text-slate-500 transition-colors hover:text-slate-300 sm:inline-flex"
            >
              <span>快捷键</span>
              <kbd className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                ⌘K
              </kbd>
            </button>

            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-slate-400 transition-colors hover:text-indigo-300"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>OpenAPI 文档</span>
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
};
