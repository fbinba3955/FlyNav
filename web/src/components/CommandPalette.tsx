import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  CornerDownLeft,
  Globe,
  Moon,
  Network,
  Palette,
  Search,
  Settings2,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type {
  GroupDTO,
  LinkDTO,
  LinkHealthDTO,
  SearchEngineItem,
  SiteSettingsDTO,
} from '../../../shared/types';
import { THEMES, useTheme } from '../hooks/useTheme';
import {
  cn,
  extractHost,
  resolveLinkUrl,
  type NetworkChannel,
} from '../lib/utils';
import { ServiceIcon } from './ServiceIcon';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  groups: GroupDTO[];
  healthMap: Record<string, LinkHealthDTO>;
  settings: SiteSettingsDTO;
  effectiveMode: NetworkChannel;
  adminInitialized: boolean;
  onOpenLink: (link: LinkDTO) => void;
  onToggleNetwork: () => void;
  onRefreshHealth: () => void;
  onOpenAdmin: () => void;
}

const DEFAULT_ENGINES: SearchEngineItem[] = [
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

interface IndexedLink {
  link: LinkDTO;
  groupName: string;
  haystack: string;
}

type PaletteEntry =
  | {
      kind: 'search';
      id: string;
      engine: SearchEngineItem;
      term: string;
      label: string;
      subtitle: string;
    }
  | {
      kind: 'link';
      id: string;
      link: LinkDTO;
      groupName: string;
    }
  | {
      kind: 'action';
      id: string;
      label: string;
      subtitle: string;
      shortcut?: string;
      icon: 'network' | 'health' | 'admin' | 'docs' | 'theme-mode' | 'theme-cycle';
      run: () => void;
    };

function buildSearchUrl(engine: SearchEngineItem, query: string): string {
  const encoded = encodeURIComponent(query.trim());
  if (engine.urlTemplate.includes('{query}')) {
    return engine.urlTemplate.replace('{query}', encoded);
  }
  if (engine.urlTemplate.includes('%s')) {
    return engine.urlTemplate.replace('%s', encoded);
  }
  return `${engine.urlTemplate}${encoded}`;
}

function fuzzyScore(text: string, query: string): number {
  const target = text.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 1;
  if (target === q) return 100;
  if (target.startsWith(q)) return 85;
  const idx = target.indexOf(q);
  if (idx !== -1) return 65 - Math.min(idx, 20);

  // Ordered subsequence match
  let ti = 0;
  let qi = 0;
  let gaps = 0;
  while (ti < target.length && qi < q.length) {
    if (target[ti] === q[qi]) {
      qi++;
    } else if (qi > 0) {
      gaps++;
    }
    ti++;
  }
  if (qi === q.length) {
    return Math.max(10, 42 - gaps);
  }
  return 0;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  groups,
  healthMap,
  settings,
  effectiveMode,
  adminInitialized,
  onOpenLink,
  onToggleNetwork,
  onRefreshHealth,
  onOpenAdmin,
}) => {
  const { appearance, isLight, toggleLightDark, cycleTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const currentTheme = useMemo(
    () => THEMES.find((t) => t.id === appearance.theme) ?? THEMES[0],
    [appearance.theme],
  );

  const engines = useMemo<SearchEngineItem[]>(() => {
    const map = new Map<string, SearchEngineItem>();
    for (const e of DEFAULT_ENGINES) {
      map.set(e.prefix.toLowerCase(), e);
    }
    for (const e of settings.searchEngines || []) {
      if (e.prefix && e.urlTemplate) {
        map.set(e.prefix.toLowerCase(), e);
      }
    }
    return Array.from(map.values());
  }, [settings.searchEngines]);

  const defaultEngine = useMemo<SearchEngineItem>(() => {
    const match = engines.find(
      (e) =>
        e.id === settings.defaultSearchEngine ||
        e.prefix === settings.defaultSearchEngine,
    );
    return match || engines[0] || DEFAULT_ENGINES[0];
  }, [engines, settings.defaultSearchEngine]);

  const indexedLinks = useMemo<IndexedLink[]>(() => {
    const result: IndexedLink[] = [];
    for (const group of groups) {
      for (const link of group.links || []) {
        const parts = [
          link.title,
          link.description,
          group.name,
          ...(link.tags || []),
          extractHost(link.externalUrl),
          extractHost(link.internalUrl),
        ];
        result.push({
          link,
          groupName: group.name,
          haystack: parts.filter(Boolean).join(' ').toLowerCase(),
        });
      }
    }
    return result;
  }, [groups]);

  // Reset input & focus on open
  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const trimmed = query.trim();
    const list: PaletteEntry[] = [];

    // 1. Check search engine prefix (e.g. "g react", "b 天气", "gh hono")
    const prefixMatch = /^([a-zA-Z]{1,6})\s+(.+)$/.exec(trimmed);
    let prefixEngine: SearchEngineItem | null = null;
    let prefixTerm = '';

    if (prefixMatch) {
      const prefix = prefixMatch[1].toLowerCase();
      const found = engines.find((e) => e.prefix.toLowerCase() === prefix);
      if (found) {
        prefixEngine = found;
        prefixTerm = prefixMatch[2].trim();
        list.push({
          kind: 'search',
          id: `search-prefix-${found.id}`,
          engine: found,
          term: prefixTerm,
          label: `使用 ${found.name} 搜索 “${prefixTerm}”`,
          subtitle: `前缀直达 · ${found.prefix} <关键词>`,
        });
      }
    }

    // 2. Match sites
    const scoredLinks: Array<{ score: number; item: IndexedLink }> = [];
    for (const item of indexedLinks) {
      if (!trimmed) {
        scoredLinks.push({ score: 10 + (item.link.clickCount || 0) * 0.1, item });
        continue;
      }
      const titleScore = fuzzyScore(item.link.title, trimmed) * 1.6;
      const descScore = fuzzyScore(item.link.description || '', trimmed) * 1.0;
      const hostScore = Math.max(
        fuzzyScore(extractHost(item.link.externalUrl), trimmed),
        fuzzyScore(extractHost(item.link.internalUrl), trimmed),
      );
      const tagScore = Math.max(
        0,
        ...(item.link.tags || []).map((t) => fuzzyScore(t, trimmed) * 1.2),
      );
      const groupScore = fuzzyScore(item.groupName, trimmed) * 0.7;
      const best = Math.max(titleScore, descScore, hostScore, tagScore, groupScore);
      if (best > 0) {
        scoredLinks.push({ score: best, item });
      }
    }

    scoredLinks.sort((a, b) => b.score - a.score);
    const maxLinks = trimmed ? 12 : 8;
    for (const { item } of scoredLinks.slice(0, maxLinks)) {
      list.push({
        kind: 'link',
        id: `link-${item.link.id}`,
        link: item.link,
        groupName: item.groupName,
      });
    }

    // 3. Built-in quick actions
    const actions: Extract<PaletteEntry, { kind: 'action' }>[] = [
      {
        kind: 'action',
        id: 'action-network',
        label:
          effectiveMode === 'lan'
            ? '切换至外网通道 (WAN)'
            : '切换至内网通道 (LAN)',
        subtitle: `当前通道：${effectiveMode === 'lan' ? '内网 LAN' : '外网 WAN'}`,
        shortcut: 'NET',
        icon: 'network',
        run: onToggleNetwork,
      },
      {
        kind: 'action',
        id: 'action-health',
        label: '刷新全部服务探活状态',
        subtitle: '立即检测所有受监控服务的在线状态与响应延迟',
        shortcut: 'PING',
        icon: 'health',
        run: onRefreshHealth,
      },
      {
        kind: 'action',
        id: 'action-theme-mode',
        label: '切换浅色 / 深色模式',
        subtitle: `当前为${isLight ? '浅色' : '深色'}模式（${currentTheme?.name ?? appearance.theme}），一键切换明暗配色`,
        shortcut: isLight ? 'DARK' : 'LIGHT',
        icon: 'theme-mode',
        run: toggleLightDark,
      },
      {
        kind: 'action',
        id: 'action-theme-cycle',
        label: '切换下一套主题风格',
        subtitle: `当前主题：${currentTheme ? `${currentTheme.name} · ${currentTheme.enName}` : appearance.theme}`,
        shortcut: 'THEME',
        icon: 'theme-cycle',
        run: cycleTheme,
      },
      {
        kind: 'action',
        id: 'action-admin',
        label: adminInitialized ? '进入管理后台' : '初始化管理员后台',
        subtitle: '管理分组、站点、API Key、声明式同步与系统设置',
        shortcut: '/admin',
        icon: 'admin',
        run: onOpenAdmin,
      },
      {
        kind: 'action',
        id: 'action-docs',
        label: '打开 OpenAPI 交互文档',
        subtitle: 'Scalar API Reference · 查看并调试全部 REST / Sync 接口',
        shortcut: '/docs',
        icon: 'docs',
        run: () => {
          window.open('/docs', '_blank', 'noopener,noreferrer');
        },
      },
    ];

    const filteredActions = trimmed
      ? actions.filter(
          (a) =>
            fuzzyScore(a.label, trimmed) > 0 ||
            fuzzyScore(a.subtitle, trimmed) > 0 ||
            fuzzyScore(a.shortcut || '', trimmed) > 0,
        )
      : actions;

    // 4. Fallback web search if query is present and not already a prefix search
    if (trimmed && !prefixEngine) {
      const searchEntry: PaletteEntry = {
        kind: 'search',
        id: `search-default-${defaultEngine.id}`,
        engine: defaultEngine,
        term: trimmed,
        label: `使用 ${defaultEngine.name} 搜索 “${trimmed}”`,
        subtitle: `按 Enter 直接前往 ${defaultEngine.name} 搜索`,
      };
      // If no sites matched, put web search at top so Enter launches immediately
      if (scoredLinks.length === 0) {
        list.unshift(searchEntry);
      } else {
        list.push(searchEntry);
      }
    }

    list.push(...filteredActions);
    return list;
  }, [
    query,
    engines,
    indexedLinks,
    effectiveMode,
    adminInitialized,
    defaultEngine,
    appearance.theme,
    isLight,
    currentTheme,
    toggleLightDark,
    cycleTheme,
    onToggleNetwork,
    onRefreshHealth,
    onOpenAdmin,
  ]);

  // Clamp active index
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (activeIndex >= entries.length && entries.length > 0) {
      setActiveIndex(entries.length - 1);
    }
  }, [entries.length, activeIndex]);

  // Keep active row scrolled into view
  useEffect(() => {
    if (!open) return;
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const executeEntry = (entry: PaletteEntry) => {
    onClose();
    if (entry.kind === 'link') {
      onOpenLink(entry.link);
      return;
    }
    if (entry.kind === 'search') {
      const targetUrl = buildSearchUrl(entry.engine, entry.term);
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    entry.run();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          entries.length === 0 ? 0 : (prev + 1) % entries.length,
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          entries.length === 0
            ? 0
            : (prev - 1 + entries.length) % entries.length,
        );
        return;
      }
      if (e.key === 'Enter') {
        const selected = entries[activeIndex];
        if (selected) {
          e.preventDefault();
          executeEntry(selected);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, entries, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[10vh] backdrop-blur-md sm:pt-[13vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
    >
      <div className="animate-flynav-modal bento-glass flex w-full max-w-2xl flex-col overflow-hidden rounded-[22px] border-white/[0.1]">
        {/* Search Input Header */}
        <div className="flex items-center gap-3 border-b border-white/[0.07] px-4 py-3.5">
          <Search className="h-4.5 w-4.5 shrink-0 text-indigo-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索站点、域名、标签，或输入 g / b / gh 关键词直达外部搜索..."
            className="min-w-0 flex-1 bg-transparent text-[15px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空输入"
              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <kbd className="hidden rounded-md border border-white/[0.09] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-slate-400 sm:inline-block">
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div
          ref={listRef}
          className="max-h-[58vh] overflow-y-auto px-2 py-2"
        >
          {entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-sm text-slate-500">
              <Sparkles className="mb-2 h-5 w-5 text-slate-600" />
              暂无匹配结果
            </div>
          ) : (
            entries.map((entry, idx) => {
              const active = idx === activeIndex;
              if (entry.kind === 'link') {
                const resolved = resolveLinkUrl(entry.link, effectiveMode);
                const host = extractHost(resolved.url);
                const health = healthMap[entry.link.id] || entry.link.health;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-palette-index={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeEntry(entry)}
                    className={cn(
                      'group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                      active
                        ? 'bg-white/[0.08] text-white'
                        : 'text-slate-300 hover:bg-white/[0.04]',
                    )}
                  >
                    <ServiceIcon
                      icon={entry.link.icon}
                      title={entry.link.title}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-100">
                          {entry.link.title}
                        </span>
                        <span className="shrink-0 rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-slate-400">
                          {entry.groupName}
                        </span>
                        {resolved.hasDualUrl && (
                          <span
                            className={cn(
                              'shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-medium uppercase',
                              resolved.channel === 'lan'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-indigo-500/15 text-indigo-300',
                            )}
                          >
                            {resolved.channel}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 truncate text-xs text-slate-500">
                        {entry.link.description && (
                          <span className="truncate text-slate-400">
                            {entry.link.description}
                          </span>
                        )}
                        {host && (
                          <span className="truncate font-mono text-[11px] text-slate-500">
                            {entry.link.description ? '· ' : ''}
                            {host}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {entry.link.healthEnabled && health && (
                        <span
                          className={cn(
                            'h-2 w-2 rounded-full',
                            health.status === 'up' &&
                              'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]',
                            health.status === 'degraded' && 'bg-amber-400',
                            health.status === 'down' && 'bg-rose-400',
                            health.status === 'unknown' && 'bg-slate-600',
                          )}
                        />
                      )}
                      <ArrowUpRight
                        className={cn(
                          'h-4 w-4 transition-transform',
                          active
                            ? 'translate-x-0.5 -translate-y-0.5 text-indigo-300'
                            : 'text-slate-600',
                        )}
                      />
                    </div>
                  </button>
                );
              }

              if (entry.kind === 'search') {
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-palette-index={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeEntry(entry)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                      active
                        ? 'bg-indigo-500/15 text-white ring-1 ring-inset ring-indigo-400/25'
                        : 'text-slate-300 hover:bg-white/[0.04]',
                    )}
                  >
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-indigo-500/15 text-indigo-300 ring-1 ring-inset ring-indigo-400/25">
                      <Globe className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-slate-100">
                        {entry.label}
                      </div>
                      <div className="truncate text-xs text-slate-400">
                        {entry.subtitle}
                      </div>
                    </div>
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                  </button>
                );
              }

              return (
                <button
                  key={entry.id}
                  type="button"
                  data-palette-index={idx}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeEntry(entry)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                    active
                      ? 'bg-white/[0.08] text-white'
                      : 'text-slate-300 hover:bg-white/[0.04]',
                  )}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-white/[0.05] text-slate-300 ring-1 ring-inset ring-white/[0.08]">
                    {entry.icon === 'network' && <Network className="h-4 w-4 text-emerald-300" />}
                    {entry.icon === 'health' && <Activity className="h-4 w-4 text-sky-300" />}
                    {entry.icon === 'theme-mode' &&
                      (isLight ? (
                        <Moon className="h-4 w-4 text-indigo-300" />
                      ) : (
                        <Sun className="h-4 w-4 text-amber-300" />
                      ))}
                    {entry.icon === 'theme-cycle' && (
                      <Palette className="h-4 w-4 text-fuchsia-300" />
                    )}
                    {entry.icon === 'admin' && <Settings2 className="h-4 w-4 text-indigo-300" />}
                    {entry.icon === 'docs' && <BookOpen className="h-4 w-4 text-amber-300" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-slate-100">
                      {entry.label}
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {entry.subtitle}
                    </div>
                  </div>
                  {entry.shortcut && (
                    <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      {entry.shortcut}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-white/[0.015] px-4 py-2.5 text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-white/[0.08] bg-white/[0.04] px-1 py-0.5 font-mono text-[10px] text-slate-400">
                ↑↓
              </kbd>
              选择
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-white/[0.08] bg-white/[0.04] px-1 py-0.5 font-mono text-[10px] text-slate-400">
                ↵
              </kbd>
              执行
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500">
            <span>前缀直达:</span>
            <span className="text-slate-400">g Google</span>
            <span>·</span>
            <span className="text-slate-400">b 百度</span>
            <span>·</span>
            <span className="text-slate-400">gh GitHub</span>
          </div>
        </div>
      </div>
    </div>
  );
};
