import React, { useCallback, useEffect, useState } from 'react';
import type {
  GroupDTO,
  LinkDTO,
  LinkHealthDTO,
  ServerNodeDTO,
  SiteSettingsDTO,
  SystemMetricsDTO,
} from '../../shared/types';
import { AdminStudio } from './components/AdminStudio';
import { AuthGate } from './components/AuthGate';
import { BentoDashboard } from './components/BentoDashboard';
import { CommandPalette } from './components/CommandPalette';
import {
  ServerWorkspace,
  type ServerWorkspaceInitialTab,
} from './components/servers/ServerWorkspace';
import { ToastProvider, useToast } from './components/Toast';
import { useAuth } from './hooks/useAuth';
import { useNetworkMode } from './hooks/useNetworkMode';
import { ThemeProvider } from './hooks/useTheme';
import {
  getGroups,
  getHealthMap,
  getServers,
  getSettings,
  getSystemMetrics,
  recordClick,
  triggerHealthCheck,
} from './lib/api';
import { resolveLinkUrl } from './lib/utils';

type AppRoute = 'home' | 'servers' | 'admin';

const DEFAULT_SETTINGS: SiteSettingsDTO = {
  siteTitle: 'FlyNav',
  siteSubtitle: 'Personal HomeLab & Navigation Studio',
  defaultNetworkMode: 'auto',
  lanProbeUrl: '',
  defaultSearchEngine: 'google',
  searchEngines: [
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
  ],
  showClock: true,
  showHealthMetrics: true,
  requireLoginForHome: false,
};

function readRouteFromLocation(): AppRoute {
  if (typeof window === 'undefined') return 'home';
  const pathname = window.location.pathname;
  if (pathname.startsWith('/admin')) return 'admin';
  if (pathname.startsWith('/servers')) return 'servers';
  return 'home';
}

const AppShell: React.FC = () => {
  const toast = useToast();
  const { auth, loading: authLoading, refresh: refreshAuth, logout } = useAuth();

  const [route, setRoute] = useState<AppRoute>(() => readRouteFromLocation());
  const [groups, setGroups] = useState<GroupDTO[]>([]);
  const [settings, setSettings] = useState<SiteSettingsDTO>(DEFAULT_SETTINGS);
  const [healthMap, setHealthMap] = useState<Record<string, LinkHealthDTO>>({});
  const [metrics, setMetrics] = useState<SystemMetricsDTO | null>(null);
  const [servers, setServers] = useState<ServerNodeDTO[]>([]);
  const [initialServerId, setInitialServerId] = useState<string | null>(null);
  const [initialServerTab, setInitialServerTab] =
    useState<ServerWorkspaceInitialTab>('overview');
  const [loadingData, setLoadingData] = useState(true);
  const [refreshingHealth, setRefreshingHealth] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const {
    mode: networkMode,
    effectiveMode,
    probing: probingNetwork,
    setMode: setNetworkMode,
    toggleChannel,
  } = useNetworkMode({
    defaultMode: settings.defaultNetworkMode,
    lanProbeUrl: settings.lanProbeUrl,
  });

  // Sync browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      setRoute(readRouteFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback(
    (
      next: AppRoute,
      serverId?: string,
      serverTab?: ServerWorkspaceInitialTab,
    ) => {
      const targetPath =
        next === 'admin' ? '/admin' : next === 'servers' ? '/servers' : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
      setInitialServerId(next === 'servers' ? (serverId ?? null) : null);
      setInitialServerTab(
        next === 'servers' ? (serverTab ?? 'overview') : 'overview',
      );
      setRoute(next);
      setPaletteOpen(false);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [],
  );

  const openServers = useCallback(
    (serverId?: string, tab?: ServerWorkspaceInitialTab) => {
      navigate('servers', serverId, tab ?? 'overview');
    },
    [navigate],
  );

  const loadPublicData = useCallback(async () => {
    const [groupsRes, settingsRes, healthRes] = await Promise.allSettled([
      getGroups(true),
      getSettings(),
      getHealthMap(),
    ]);

    if (groupsRes.status === 'fulfilled' && Array.isArray(groupsRes.value)) {
      setGroups(groupsRes.value);
    }
    if (settingsRes.status === 'fulfilled' && settingsRes.value) {
      setSettings((prev) => ({ ...prev, ...settingsRes.value }));
    }
    if (healthRes.status === 'fulfilled' && healthRes.value) {
      setHealthMap(healthRes.value);
    }
    setLoadingData(false);
  }, []);

  const loadPrivateData = useCallback(async () => {
    const [metricsRes, serversRes] = await Promise.allSettled([
      getSystemMetrics(),
      getServers(),
    ]);

    if (metricsRes.status === 'fulfilled' && metricsRes.value) {
      setMetrics(metricsRes.value);
    }
    if (serversRes.status === 'fulfilled' && Array.isArray(serversRes.value)) {
      setServers(serversRes.value);
    }
  }, []);

  const refreshServers = useCallback(async () => {
    if (!auth.authenticated) {
      setServers([]);
      return;
    }
    try {
      const nextServers = await getServers();
      if (Array.isArray(nextServers)) {
        setServers(nextServers);
      }
    } catch {
      // keep existing state on transient error
    }
  }, [auth.authenticated]);

  const refreshAll = useCallback(async () => {
    const nextAuth = await refreshAuth();
    await loadPublicData();
    if (nextAuth.authenticated) {
      await loadPrivateData();
    } else {
      setMetrics(null);
      setServers([]);
    }
  }, [refreshAuth, loadPublicData, loadPrivateData]);

  // Initial public data load (never touches admin-only endpoints)
  useEffect(() => {
    void loadPublicData();
  }, [loadPublicData]);

  // Load admin-only telemetry & servers strictly when authenticated; clear immediately on unauthenticated
  useEffect(() => {
    if (authLoading) return;
    if (auth.authenticated) {
      void loadPrivateData();
      void getGroups(true)
        .then((nextGroups) => {
          if (Array.isArray(nextGroups)) {
            setGroups(nextGroups);
          }
        })
        .catch(() => {});
    } else {
      setMetrics(null);
      setServers([]);
    }
  }, [authLoading, auth.authenticated, loadPrivateData]);

  // Update page title dynamically
  useEffect(() => {
    const base = settings.siteTitle || 'FlyNav';
    document.title =
      route === 'admin'
        ? `${base} · 管理后台`
        : route === 'servers'
          ? `${base} · 多服务器中控台`
          : `${base} · Bento 导航仪表盘`;
  }, [settings.siteTitle, route]);

  // Periodic health refresh while on dashboard
  useEffect(() => {
    if (route !== 'home') return;

    const healthTimer = window.setInterval(() => {
      if (document.hidden) return;
      void getHealthMap()
        .then((data) => setHealthMap(data))
        .catch(() => {});
    }, 30_000);

    return () => {
      window.clearInterval(healthTimer);
    };
  }, [route]);

  // Periodic telemetry & server nodes refresh ONLY when authenticated
  useEffect(() => {
    if (route !== 'home' || !auth.authenticated) return;

    const metricsTimer = window.setInterval(() => {
      if (document.hidden) return;
      void getSystemMetrics()
        .then((data) => setMetrics(data))
        .catch(() => {});
    }, 15_000);

    const serversTimer = window.setInterval(() => {
      if (document.hidden) return;
      void getServers()
        .then((data) => {
          if (Array.isArray(data)) setServers(data);
        })
        .catch(() => {});
    }, 30_000);

    return () => {
      window.clearInterval(metricsTimer);
      window.clearInterval(serversTimer);
    };
  }, [route, auth.authenticated]);

  // Global ⌘K / Ctrl+K shortcut on dashboard
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (route !== 'home') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [route]);

  const handleOpenLink = useCallback(
    (link: LinkDTO) => {
      const resolved = resolveLinkUrl(link, effectiveMode);
      if (!resolved.url) {
        toast.error(`「${link.title}」尚未配置可用访问地址`);
        return;
      }

      if (link.openTarget === '_self') {
        window.location.href = resolved.url;
      } else {
        window.open(resolved.url, '_blank', 'noopener,noreferrer');
      }

      // Silently record click analytics
      void recordClick(link.id).catch(() => {});
    },
    [effectiveMode, toast],
  );

  const handleRefreshHealth = useCallback(async () => {
    if (refreshingHealth) return;
    setRefreshingHealth(true);
    try {
      if (auth.authenticated) {
        const probeRes = await triggerHealthCheck();
        if (probeRes?.results) {
          setHealthMap((prev) => ({ ...prev, ...probeRes.results }));
        }
        const [nextHealth, nextMetrics, nextServers] = await Promise.allSettled([
          getHealthMap(),
          getSystemMetrics(),
          getServers(),
        ]);
        if (nextHealth.status === 'fulfilled' && nextHealth.value) {
          setHealthMap(nextHealth.value);
        }
        if (nextMetrics.status === 'fulfilled' && nextMetrics.value) {
          setMetrics(nextMetrics.value);
        }
        if (nextServers.status === 'fulfilled' && Array.isArray(nextServers.value)) {
          setServers(nextServers.value);
        }
        toast.success('已执行主动探活并刷新系统与集群指标');
      } else {
        const nextHealth = await getHealthMap();
        if (nextHealth) {
          setHealthMap(nextHealth);
        }
        toast.success('服务在线状态已刷新');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '探活刷新失败';
      toast.error(msg);
    } finally {
      setRefreshingHealth(false);
    }
  }, [auth.authenticated, refreshingHealth, toast]);

  const handleAuthSuccess = useCallback(async () => {
    await refreshAll();
  }, [refreshAll]);

  const handleLogout = useCallback(async () => {
    await logout();
    setMetrics(null);
    setServers([]);
    await loadPublicData();
    toast.info('已安全退出管理后台');
  }, [logout, loadPublicData, toast]);

  const handleChangeNetworkMode = useCallback(
    (next: 'auto' | 'lan' | 'wan') => {
      setNetworkMode(next);
      if (next === 'auto') {
        toast.info('已切换为自动感知网络通道');
      } else if (next === 'lan') {
        toast.info('已锁定为内网 LAN 通道');
      } else {
        toast.info('已锁定为外网 WAN 通道');
      }
    },
    [setNetworkMode, toast],
  );

  let content: React.ReactNode;

  if (route === 'servers') {
    if (authLoading) {
      content = (
        <div className="obsidian-canvas relative z-10 flex min-h-screen items-center justify-center">
          <div className="bento-card flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm text-slate-300">
            <span className="h-2 w-2 animate-ping rounded-full bg-emerald-400" />
            <span>正在校验管理员会话...</span>
          </div>
        </div>
      );
    } else if (!auth.initialized || !auth.authenticated) {
      content = (
        <AuthGate
          auth={auth}
          onAuthSuccess={handleAuthSuccess}
          onBackHome={() => navigate('home')}
        />
      );
    } else {
      content = (
        <ServerWorkspace
          auth={auth}
          servers={servers}
          initialServerId={initialServerId}
          initialTab={initialServerTab}
          onRefreshServers={refreshServers}
          onNavigateHome={() => navigate('home')}
          onNavigateAdmin={() => navigate('admin')}
          onLogout={handleLogout}
        />
      );
    }
  } else if (route === 'admin') {
    if (authLoading) {
      content = (
        <div className="obsidian-canvas relative z-10 flex min-h-screen items-center justify-center">
          <div className="bento-card flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm text-slate-300">
            <span className="h-2 w-2 animate-ping rounded-full bg-indigo-400" />
            <span>正在校验管理员会话...</span>
          </div>
        </div>
      );
    } else if (!auth.initialized || !auth.authenticated) {
      content = (
        <AuthGate
          auth={auth}
          onAuthSuccess={handleAuthSuccess}
          onBackHome={() => navigate('home')}
        />
      );
    } else {
      content = (
        <AdminStudio
          auth={auth}
          groups={groups}
          settings={settings}
          onRefreshAll={refreshAll}
          onLogout={handleLogout}
          onBackHome={() => navigate('home')}
        />
      );
    }
  } else if (settings.requireLoginForHome && (authLoading || !auth.authenticated)) {
    // Full-site privacy lock mode: requireLoginForHome === true && !auth.authenticated
    if (authLoading) {
      content = (
        <div className="obsidian-canvas relative z-10 flex min-h-screen items-center justify-center">
          <div className="bento-card flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm text-slate-300">
            <span className="h-2 w-2 animate-ping rounded-full bg-indigo-400" />
            <span>正在校验访问权限...</span>
          </div>
        </div>
      );
    } else {
      content = (
        <AuthGate
          auth={auth}
          onAuthSuccess={handleAuthSuccess}
          onBackHome={() => navigate('home')}
        />
      );
    }
  } else {
    content = (
      <>
        <BentoDashboard
          auth={auth}
          groups={groups}
          healthMap={healthMap}
          metrics={auth.authenticated ? metrics : null}
          servers={auth.authenticated ? servers : []}
          settings={settings}
          loading={loadingData}
          refreshingHealth={refreshingHealth}
          networkMode={networkMode}
          effectiveMode={effectiveMode}
          probingNetwork={probingNetwork}
          onChangeNetworkMode={handleChangeNetworkMode}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onRefreshHealth={() => void handleRefreshHealth()}
          onOpenAdmin={() => navigate('admin')}
          onOpenServers={openServers}
          onOpenLink={handleOpenLink}
        />

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          groups={groups}
          healthMap={healthMap}
          settings={settings}
          effectiveMode={effectiveMode}
          adminInitialized={auth.initialized}
          onOpenLink={handleOpenLink}
          onToggleNetwork={() => {
            toggleChannel();
            toast.info(
              effectiveMode === 'lan'
                ? '已切换至外网 WAN 通道'
                : '已切换至内网 LAN 通道',
            );
          }}
          onRefreshHealth={() => void handleRefreshHealth()}
          onOpenAdmin={() => navigate('admin')}
        />
      </>
    );
  }

  return (
    <ThemeProvider
      siteAppearance={settings.appearance}
      isAdmin={auth.authenticated}
      onSiteAppearanceSaved={(next) =>
        setSettings((prev) => ({ ...prev, appearance: next }))
      }
    >
      <div className="relative z-10 min-h-screen">{content}</div>
    </ThemeProvider>
  );
};

export const App: React.FC = () => {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
};

export default App;
