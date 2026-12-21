import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  FolderKanban,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type {
  AuthStatusDTO,
  GroupDTO,
  SiteSettingsDTO,
} from '../../../shared/types';
import { AppearancePopover } from './AppearancePopover';
import { LinksManager } from './admin/LinksManager';
import { GroupsManager } from './admin/GroupsManager';
import { ApiKeysManager } from './admin/ApiKeysManager';
import { ImportSettings } from './admin/ImportSettings';

export interface AdminStudioProps {
  auth: AuthStatusDTO;
  groups: GroupDTO[];
  settings: SiteSettingsDTO;
  onRefreshAll: () => Promise<void>;
  onLogout: () => Promise<void>;
  onBackHome: () => void;
}

type AdminTab = 'links' | 'groups' | 'apikeys' | 'settings';

interface NavTabMeta {
  id: AdminTab;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_TABS: NavTabMeta[] = [
  {
    id: 'links',
    label: '站点管理',
    shortLabel: '站点',
    description: '智能解析网址元数据、拖拽排序、双链路配置与心跳探活',
    icon: Link2,
  },
  {
    id: 'groups',
    label: '分组与布局',
    shortLabel: '分组',
    description: '编排分组顺序、切换 Dock / Bento / 卡片 / 紧凑视图与可见性',
    icon: FolderKanban,
  },
  {
    id: 'apikeys',
    label: 'API 密钥与接口',
    shortLabel: 'API',
    description: '签发作用域受控的 API Key，通过 OpenAPI 接口自动化管理数据',
    icon: KeyRound,
  },
  {
    id: 'settings',
    label: '数据迁移与设置',
    shortLabel: '设置',
    description: '导入 Sun-Panel 备份、导出完整数据、全局站点参数与安全设置',
    icon: Settings,
  },
];

export function AdminStudio({
  auth,
  groups,
  settings,
  onRefreshAll,
  onLogout,
  onBackHome,
}: AdminStudioProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('links');
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const stats = useMemo(() => {
    let totalLinks = 0;
    let onlineLinks = 0;
    let monitoredLinks = 0;
    for (const g of groups) {
      const links = g.links ?? [];
      totalLinks += links.length;
      for (const l of links) {
        if (l.healthEnabled) {
          monitoredLinks += 1;
          if (l.health?.status === 'up') {
            onlineLinks += 1;
          }
        }
      }
    }
    return {
      totalGroups: groups.length,
      totalLinks,
      onlineLinks,
      monitoredLinks,
    };
  }, [groups]);

  const currentTabMeta =
    NAV_TABS.find((t) => t.id === activeTab) ?? NAV_TABS[0];

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  const handleLogoutClick = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const getTabBadge = (tabId: AdminTab): string | null => {
    if (tabId === 'links') return String(stats.totalLinks);
    if (tabId === 'groups') return String(stats.totalGroups);
    if (tabId === 'apikeys') return 'v1';
    return null;
  };

  return (
    <div className="obsidian-canvas relative z-10 min-h-screen text-slate-100 lg:flex">
      {/* Desktop Left Sidebar */}
      <aside className="relative z-20 hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-white/[0.07] lg:bg-[#0B0E14]">
        {/* Brand Header */}
        <div className="border-b border-white/[0.06] px-5 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#121622] shadow-md shadow-indigo-500/10">
              <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true">
                <defs>
                  <linearGradient id="flynav-studio-g" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="100%" stopColor="#818CF8" />
                  </linearGradient>
                </defs>
                <path
                  d="M16 4l11 9-11 15L5 13l11-9z"
                  fill="url(#flynav-studio-g)"
                  fillOpacity="0.22"
                  stroke="url(#flynav-studio-g)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold tracking-tight text-white">
                  FlyNav Studio
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-500">
                {settings.siteTitle || '私有导航控制台'}
              </p>
            </div>
          </div>

          {/* Mini Telemetry Strip */}
          <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2 text-center">
            <div>
              <div className="text-xs font-semibold tabular-nums text-white">
                {stats.totalLinks}
              </div>
              <div className="text-[10px] text-slate-500">站点</div>
            </div>
            <div className="border-x border-white/[0.06]">
              <div className="text-xs font-semibold tabular-nums text-white">
                {stats.totalGroups}
              </div>
              <div className="text-[10px] text-slate-500">分组</div>
            </div>
            <div>
              <div className="text-xs font-semibold tabular-nums text-emerald-400">
                {stats.onlineLinks}
                <span className="text-slate-600">/{stats.monitoredLinks}</span>
              </div>
              <div className="text-[10px] text-slate-500">在线</div>
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="后台导航">
          <div className="px-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-500">
            工作区
          </div>
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            const badge = getTabBadge(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`group relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-all ${
                  active
                    ? 'bg-white/[0.07] text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]'
                    : 'text-slate-400 hover:bg-white/[0.03] hover:text-slate-200'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-gradient-to-b from-emerald-400 to-indigo-400"
                  />
                )}
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 transition-colors ${
                      active
                        ? 'text-indigo-400'
                        : 'text-slate-500 group-hover:text-slate-300'
                    }`}
                  />
                  <span>{tab.label}</span>
                </span>
                {badge && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      active
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : 'bg-white/[0.04] text-slate-500'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Bottom Account & Quick Actions */}
        <div className="border-t border-white/[0.07] p-3">
          {/* Admin Profile Pill */}
          <div className="mb-2.5 flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500/20 to-indigo-500/20 text-xs font-semibold uppercase text-indigo-300 ring-1 ring-white/10">
              {(auth.user?.username ?? 'A').slice(0, 1)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-medium text-white">
                  {auth.user?.username ?? 'admin'}
                </span>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              </div>
              <div className="flex items-center gap-1 text-[10px] text-slate-500">
                <ShieldCheck className="h-3 w-3 text-emerald-400/80" />
                <span>超级管理员</span>
              </div>
            </div>
          </div>

          <div className="mb-2">
            <AppearancePopover align="left" />
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={onBackHome}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-slate-400" />
              <span>返回前台面板</span>
            </button>

            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] hover:text-white"
            >
              <span className="flex items-center gap-2.5">
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                <span>OpenAPI 文档</span>
              </span>
              <ExternalLink className="h-3 w-3 text-slate-500" />
            </a>

            <button
              type="button"
              onClick={handleLogoutClick}
              disabled={loggingOut}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
            >
              {loggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span>退出登录</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0B0E14]/95 backdrop-blur-xl lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#121622]">
              <svg viewBox="0 0 32 32" className="h-4 w-4" aria-hidden="true">
                <defs>
                  <linearGradient id="flynav-mobile-g" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="100%" stopColor="#818CF8" />
                  </linearGradient>
                </defs>
                <path
                  d="M16 4l11 9-11 15L5 13l11-9z"
                  fill="url(#flynav-mobile-g)"
                  fillOpacity="0.22"
                  stroke="url(#flynav-mobile-g)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div>
              <div className="text-sm font-semibold text-white">FlyNav Studio</div>
              <div className="text-[11px] text-slate-500">
                {auth.user?.username ?? 'admin'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <AppearancePopover align="right" compact />
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>前台</span>
            </button>
            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs text-indigo-300 hover:bg-indigo-500/10"
              title="OpenAPI 文档"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Docs</span>
            </a>
            <button
              type="button"
              onClick={handleLogoutClick}
              disabled={loggingOut}
              aria-label="退出登录"
              className="inline-flex items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex gap-1 overflow-x-auto px-4 pb-2.5">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/40'
                    : 'bg-white/[0.03] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Workspace Top Bar */}
        <div className="border-b border-white/[0.06] bg-[#090B10]/80 px-4 py-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                {currentTabMeta.label}
              </h1>
              <p className="mt-0.5 text-xs text-slate-400 sm:text-sm">
                {currentTabMeta.description}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-300 transition-all hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-indigo-400' : ''}`}
              />
              <span>同步最新数据</span>
            </button>
          </div>
        </div>

        {/* Tab Workspace Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {activeTab === 'links' && (
            <LinksManager groups={groups} onRefreshAll={onRefreshAll} />
          )}
          {activeTab === 'groups' && (
            <GroupsManager groups={groups} onRefreshAll={onRefreshAll} />
          )}
          {activeTab === 'apikeys' && <ApiKeysManager groups={groups} />}
          {activeTab === 'settings' && (
            <ImportSettings settings={settings} onRefreshAll={onRefreshAll} />
          )}
        </main>
      </div>
    </div>
  );
}

export default AdminStudio;
