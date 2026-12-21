import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Globe,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  Moon,
  Network,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  BackgroundType,
  SiteSettingsDTO,
  UploadedBackgroundDTO,
} from '../../../../shared/types';
import { PRESET_GRADIENTS, THEMES, useTheme } from '../../hooks/useTheme';
import { api } from '../../lib/api';
import { useToast } from '../Toast';

export interface ImportSettingsProps {
  settings: SiteSettingsDTO;
  onRefreshAll: () => Promise<void>;
}

const NETWORK_MODES: Array<{
  value: 'auto' | 'lan' | 'wan';
  label: string;
  desc: string;
}> = [
  { value: 'auto', label: '自动探测', desc: '自动检测内网探针智能切换' },
  { value: 'lan', label: '优先内网 (LAN)', desc: '默认优先打开局域网地址' },
  { value: 'wan', label: '优先外网 (WAN)', desc: '默认优先打开公网地址' },
];

const BACKGROUND_MODES: Array<{
  value: BackgroundType;
  label: string;
  desc: string;
}> = [
  { value: 'none', label: '纯底纹', desc: '使用当前主题精致质感与点阵底纹' },
  { value: 'gradient', label: '内置氛围渐变', desc: '5 款精选沉浸式多层次光影渐变' },
  { value: 'image', label: '自定义图片壁纸', desc: '支持外链图片 URL 或上传本地壁纸' },
];

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ImportSettings({
  settings,
  onRefreshAll,
}: ImportSettingsProps) {
  const { toast } = useToast();
  const {
    appearance,
    hasLocalOverride,
    updateAppearance,
    resetToSiteDefault,
    saveAsSiteDefault,
  } = useTheme();

  // Section 0: Site Theme & Custom Background
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [backgrounds, setBackgrounds] = useState<UploadedBackgroundDTO[]>([]);
  const [loadingBackgrounds, setLoadingBackgrounds] = useState(false);
  const [uploadingBg, setUploadingBg] = useState(false);
  const [deletingBgName, setDeletingBgName] = useState<string | null>(null);
  const [bgUrlInput, setBgUrlInput] = useState(
    appearance.backgroundType === 'image' ? appearance.backgroundValue : ''
  );
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);

  // Section 1: Sun-Panel Import & Export
  const [jsonText, setJsonText] = useState('');
  const [sunPanelOrigin, setSunPanelOrigin] = useState('');
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    groupsCreated: number;
    linksCreated: number;
    linksUpdated: number;
    iconsCached?: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Section 2: Global Settings
  const [siteTitle, setSiteTitle] = useState(settings.siteTitle);
  const [siteSubtitle, setSiteSubtitle] = useState(settings.siteSubtitle);
  const [defaultNetworkMode, setDefaultNetworkMode] = useState<
    'auto' | 'lan' | 'wan'
  >(settings.defaultNetworkMode);
  const [lanProbeUrl, setLanProbeUrl] = useState(settings.lanProbeUrl);
  const [defaultSearchEngine, setDefaultSearchEngine] = useState(
    settings.defaultSearchEngine
  );
  const [showClock, setShowClock] = useState(settings.showClock);
  const [showHealthMetrics, setShowHealthMetrics] = useState(
    settings.showHealthMetrics
  );
  const [requireLoginForHome, setRequireLoginForHome] = useState(
    Boolean(settings.requireLoginForHome)
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Section 3: Change Admin Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);

  useEffect(() => {
    setSiteTitle(settings.siteTitle);
    setSiteSubtitle(settings.siteSubtitle);
    setDefaultNetworkMode(settings.defaultNetworkMode);
    setLanProbeUrl(settings.lanProbeUrl);
    setDefaultSearchEngine(settings.defaultSearchEngine);
    setShowClock(settings.showClock);
    setShowHealthMetrics(settings.showHealthMetrics);
    setRequireLoginForHome(Boolean(settings.requireLoginForHome));
  }, [settings]);

  useEffect(() => {
    if (appearance.backgroundType === 'image') {
      setBgUrlInput(appearance.backgroundValue);
    }
  }, [appearance.backgroundType, appearance.backgroundValue]);

  const loadBackgrounds = useCallback(async () => {
    setLoadingBackgrounds(true);
    try {
      const list = await api.getBackgrounds();
      setBackgrounds(Array.isArray(list) ? list : []);
    } catch {
      // ignore non-critical gallery error
    } finally {
      setLoadingBackgrounds(false);
    }
  }, []);

  useEffect(() => {
    void loadBackgrounds();
  }, [loadBackgrounds]);

  const handleSelectBackgroundType = (nextType: BackgroundType) => {
    if (nextType === 'none') {
      updateAppearance({ backgroundType: 'none', backgroundValue: '' });
      return;
    }
    if (nextType === 'gradient') {
      const matched = PRESET_GRADIENTS.find(
        (g) =>
          g.css === appearance.backgroundValue ||
          g.id === appearance.backgroundValue
      );
      updateAppearance({
        backgroundType: 'gradient',
        backgroundValue: matched?.css ?? PRESET_GRADIENTS[0]?.css ?? '',
      });
      return;
    }
    const candidateUrl = bgUrlInput.trim() || backgrounds[0]?.url || '';
    setBgUrlInput(candidateUrl);
    updateAppearance({
      backgroundType: 'image',
      backgroundValue: candidateUrl,
    });
  };

  const handleApplyBackgroundUrl = () => {
    const trimmed = bgUrlInput.trim();
    updateAppearance({
      backgroundType: 'image',
      backgroundValue: trimmed,
    });
    if (trimmed) {
      toast('已实时预览自定义图片壁纸', 'info');
    }
  };

  const handleUploadBackgroundFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBg(true);
    try {
      const uploaded = await api.uploadBackground(file);
      setBackgrounds((prev) => [
        uploaded,
        ...prev.filter((item) => item.filename !== uploaded.filename),
      ]);
      setBgUrlInput(uploaded.url);
      updateAppearance({
        backgroundType: 'image',
        backgroundValue: uploaded.url,
      });
      toast(`壁纸「${uploaded.filename}」上传成功并已应用预览`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '上传壁纸失败', 'error');
    } finally {
      setUploadingBg(false);
      if (bgFileInputRef.current) {
        bgFileInputRef.current.value = '';
      }
    }
  };

  const handleDeleteBackground = async (item: UploadedBackgroundDTO) => {
    if (deletingBgName) return;
    setDeletingBgName(item.filename);
    try {
      await api.deleteBackground(item.filename);
      setBackgrounds((prev) =>
        prev.filter((bg) => bg.filename !== item.filename)
      );
      if (
        appearance.backgroundType === 'image' &&
        appearance.backgroundValue === item.url
      ) {
        setBgUrlInput('');
        updateAppearance({ backgroundType: 'none', backgroundValue: '' });
      }
      toast(`已删除壁纸「${item.filename}」`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除壁纸失败', 'error');
    } finally {
      setDeletingBgName(null);
    }
  };

  const handleSaveSiteAppearance = async () => {
    if (savingAppearance) return;
    setSavingAppearance(true);
    try {
      await saveAsSiteDefault();
      toast('全站默认主题与背景配置已保存', 'success');
    } catch (err) {
      toast(
        err instanceof Error ? err.message : '保存全站默认外观失败',
        'error'
      );
    } finally {
      setSavingAppearance(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setJsonText(content);
      setSelectedFileName(file.name);
      setImportResult(null);
      toast(`已读取文件「${file.name}」，点击导入按钮开始迁移`, 'info');
    } catch {
      toast('读取文件失败，请确认文件编码为 UTF-8 JSON', 'error');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleImportSunPanel = async () => {
    const raw = jsonText.trim();
    if (!raw) {
      toast('请先上传 Sun-Panel JSON 文件或粘贴 JSON 内容', 'info');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      toast('JSON 格式无效，请检查粘贴的内容是否完整', 'error');
      return;
    }

    setImporting(true);
    setImportResult(null);
    try {
      const trimmedOrigin = sunPanelOrigin.trim() || undefined;
      const rawRes = await api.importSunPanel(parsed, trimmedOrigin);
      const result = {
        groupsCreated: Number(rawRes?.groupsCreated ?? 0),
        linksCreated: Number(rawRes?.linksCreated ?? 0),
        linksUpdated: Number(rawRes?.linksUpdated ?? 0),
        iconsCached:
          typeof rawRes?.iconsCached === 'number'
            ? rawRes.iconsCached
            : undefined,
      };
      setImportResult(result);
      toast(
        `导入成功：新建分组 ${result.groupsCreated} 个，新增站点 ${result.linksCreated} 个，更新 ${result.linksUpdated} 个${
          result.iconsCached ? `，本地化缓存图标 ${result.iconsCached} 个` : ''
        }`,
        'success'
      );
      await onRefreshAll();
    } catch (err) {
      toast(
        err instanceof Error ? err.message : '导入 Sun-Panel 数据失败',
        'error'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleExportAll = async () => {
    setExporting(true);
    try {
      const data = await api.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `flynav-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast('已导出 FlyNav 完整 JSON 备份', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '导出备份失败', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await api.updateSettings({
        siteTitle: siteTitle.trim() || 'FlyNav',
        siteSubtitle: siteSubtitle.trim(),
        defaultNetworkMode,
        lanProbeUrl: lanProbeUrl.trim(),
        defaultSearchEngine,
        showClock,
        showHealthMetrics,
        requireLoginForHome,
      });
      toast('站点全局设置已保存', 'success');
      await onRefreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存设置失败', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);

    if (!currentPassword) {
      setPwdError('请输入当前密码');
      return;
    }
    if (newPassword.length < 6) {
      setPwdError('新密码长度至少需要 6 位');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwdError('两次输入的新密码不一致');
      return;
    }

    setChangingPwd(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      toast('管理员密码修改成功', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '修改密码失败';
      setPwdError(msg);
      toast(msg, 'error');
    } finally {
      setChangingPwd(false);
    }
  };

  const activeThemeMeta =
    THEMES.find((t) => t.id === appearance.theme) ?? THEMES[0];

  return (
    <div className="space-y-6">
      {/* Section 0: Site Theme & Custom Background Engine */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1118] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/30 bg-gradient-to-br from-indigo-500/20 to-emerald-500/15 text-indigo-300">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-white">
                  全站主题与自定义背景
                </h2>
                {hasLocalOverride && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                    实时预览中 · 未保存为全站默认
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                实时预览 7 套精选主题、氛围渐变与高清壁纸，保存后将作为全站默认外观持久化到数据库
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasLocalOverride && (
              <button
                type="button"
                onClick={() => {
                  resetToSiteDefault();
                  toast('已恢复当前全站默认外观', 'info');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/[0.16] hover:bg-white/[0.07] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>恢复全站默认</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSaveSiteAppearance()}
              disabled={savingAppearance}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20 transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingAppearance ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>
                {savingAppearance ? '保存中...' : '保存为全站默认外观'}
              </span>
            </button>
          </div>
        </div>

        <div className="mt-5 space-y-5">
          {/* 7 Visual Theme Cards */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">
                主题风格（7 套精选 · 点击即刻实时预览）
              </span>
              {activeThemeMeta && (
                <span className="font-mono text-[11px] text-slate-400">
                  当前：{activeThemeMeta.name} · {activeThemeMeta.enName}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7">
              {THEMES.map((theme) => {
                const active = appearance.theme === theme.id;
                const [bgSwatch, primarySwatch, accentSwatch] = theme.swatches;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => updateAppearance({ theme: theme.id })}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border p-2.5 text-left transition-all ${
                      active
                        ? 'border-indigo-400/70 bg-indigo-500/[0.12] ring-1 ring-indigo-400/35'
                        : 'border-white/[0.08] bg-[#090B10] hover:border-white/[0.18]'
                    }`}
                  >
                    {/* Mini Theme Visual Preview */}
                    <div
                      className="relative mb-2.5 h-12 w-full overflow-hidden rounded-lg border border-black/15 p-2"
                      style={{ backgroundColor: bgSwatch }}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className="h-2.5 w-8 rounded-full opacity-90"
                          style={{ backgroundColor: primarySwatch }}
                        />
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: accentSwatch }}
                        />
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-1">
                        <span
                          className="col-span-2 h-3 rounded opacity-35"
                          style={{ backgroundColor: primarySwatch }}
                        />
                        <span
                          className="h-3 rounded opacity-50"
                          style={{ backgroundColor: accentSwatch }}
                        />
                      </div>
                      {active && (
                        <span className="absolute right-1.5 bottom-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-500 text-white shadow">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-semibold text-white">
                        {theme.name}
                      </span>
                      {theme.mode === 'light' ? (
                        <Sun className="h-3 w-3 shrink-0 text-amber-400" />
                      ) : (
                        <Moon className="h-3 w-3 shrink-0 text-indigo-300" />
                      )}
                    </div>
                    <span className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                      {theme.enName}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Background Type Switcher */}
          <div>
            <span className="mb-2.5 block text-xs font-medium text-slate-300">
              背景引擎模式
            </span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {BACKGROUND_MODES.map((mode) => {
                const active = appearance.backgroundType === mode.value;
                return (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => handleSelectBackgroundType(mode.value)}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-indigo-500/60 bg-indigo-500/[0.12] ring-1 ring-indigo-500/25'
                        : 'border-white/[0.08] bg-[#090B10] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        {mode.label}
                      </span>
                      {active && (
                        <Check className="h-3.5 w-3.5 text-indigo-400" />
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {mode.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Gradient Presets Sub-Panel (5 Built-in Gradients) */}
          {appearance.backgroundType === 'gradient' && (
            <div className="rounded-xl border border-white/[0.07] bg-[#090B10] p-4">
              <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                <span>内置氛围渐变（{PRESET_GRADIENTS.length} 款）</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                {PRESET_GRADIENTS.map((grad) => {
                  const active =
                    appearance.backgroundValue === grad.css ||
                    appearance.backgroundValue === grad.id;
                  return (
                    <button
                      key={grad.id}
                      type="button"
                      onClick={() =>
                        updateAppearance({
                          backgroundType: 'gradient',
                          backgroundValue: grad.css,
                        })
                      }
                      className={`group relative overflow-hidden rounded-xl border p-1.5 text-left transition-all ${
                        active
                          ? 'border-indigo-400/75 ring-1 ring-indigo-400/40'
                          : 'border-white/[0.08] hover:border-white/[0.2]'
                      }`}
                    >
                      <div
                        className="h-14 w-full rounded-lg"
                        style={{ background: grad.preview }}
                      />
                      <div className="mt-1.5 flex items-center justify-between px-1">
                        <span className="truncate text-[11px] font-medium text-slate-200">
                          {grad.name}
                        </span>
                        {active && (
                          <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Custom Image Wallpaper Sub-Panel (URL + Local Upload + Gallery) */}
          {appearance.backgroundType === 'image' && (
            <div className="space-y-4 rounded-xl border border-white/[0.07] bg-[#090B10] p-4">
              {/* External Image URL Input */}
              <div>
                <label
                  htmlFor="bg-image-url"
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300"
                >
                  <Link2 className="h-3.5 w-3.5 text-indigo-400" />
                  <span>壁纸图片 URL</span>
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="bg-image-url"
                    type="text"
                    value={bgUrlInput}
                    onChange={(e) => setBgUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyBackgroundUrl();
                      }
                    }}
                    placeholder="https://images.unsplash.com/... 或 /uploads/backgrounds/..."
                    className="flex-1 rounded-xl border border-white/[0.09] bg-[#0E1118] px-3.5 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                  <button
                    type="button"
                    onClick={handleApplyBackgroundUrl}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>应用图片 URL</span>
                  </button>
                </div>
              </div>

              {/* Local Upload Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-white/[0.12] bg-[#0E1118]/70 px-4 py-3">
                <div className="flex items-center gap-2.5 text-xs text-slate-300">
                  <Upload className="h-4 w-4 text-emerald-400" />
                  <span>
                    上传本地高清壁纸（支持 PNG / JPG / WebP / AVIF，上传后自动加入画廊并实时预览）
                  </span>
                </div>
                <div>
                  <input
                    ref={bgFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    onChange={(e) => void handleUploadBackgroundFile(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingBg}
                    onClick={() => bgFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] disabled:opacity-50"
                  >
                    {uploadingBg ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <span>{uploadingBg ? '上传中...' : '上传壁纸文件'}</span>
                  </button>
                </div>
              </div>

              {/* Uploaded Wallpaper Gallery */}
              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    已上传壁纸画廊（{backgrounds.length}）
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadBackgrounds()}
                    disabled={loadingBackgrounds}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${loadingBackgrounds ? 'animate-spin' : ''}`}
                    />
                    <span>刷新画廊</span>
                  </button>
                </div>

                {loadingBackgrounds && backgrounds.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                    <span>正在加载壁纸画廊...</span>
                  </div>
                ) : backgrounds.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.06] bg-[#0E1118]/50 px-4 py-6 text-center text-xs text-slate-500">
                    暂无已上传的本地壁纸，点击上方「上传壁纸文件」即可持久化保存到服务器
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {backgrounds.map((bg) => {
                      const active = appearance.backgroundValue === bg.url;
                      const isDeleting = deletingBgName === bg.filename;
                      return (
                        <div
                          key={bg.filename}
                          className={`group relative overflow-hidden rounded-xl border bg-[#0E1118] transition-all ${
                            active
                              ? 'border-indigo-400/75 ring-1 ring-indigo-400/40'
                              : 'border-white/[0.08] hover:border-white/[0.2]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setBgUrlInput(bg.url);
                              updateAppearance({
                                backgroundType: 'image',
                                backgroundValue: bg.url,
                              });
                            }}
                            className="block w-full text-left"
                          >
                            <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900">
                              <img
                                src={bg.url}
                                alt={bg.filename}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                              {active && (
                                <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-indigo-500/90 px-2 py-0.5 text-[10px] font-medium text-white shadow">
                                  <Check className="h-2.5 w-2.5" />
                                  当前使用
                                </span>
                              )}
                            </div>
                          </button>

                          <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                            <div className="min-w-0">
                              <div
                                className="truncate font-mono text-[10px] text-slate-300"
                                title={bg.filename}
                              >
                                {bg.filename}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {formatFileSize(bg.sizeBytes)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteBackground(bg)}
                              disabled={isDeleting}
                              aria-label={`删除壁纸 ${bg.filename}`}
                              title="删除此壁纸"
                              className="shrink-0 rounded-lg border border-white/[0.07] bg-white/[0.03] p-1.5 text-slate-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                            >
                              {isDeleting ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Trash2 className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Fine-tuning Sliders: Blur, Dim, Card Opacity */}
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-white/[0.07] bg-[#090B10] p-4 md:grid-cols-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="appearance-blur"
                  className="font-medium text-slate-300"
                >
                  壁纸模糊度
                </label>
                <span className="font-mono text-[11px] text-indigo-300 tabular-nums">
                  {appearance.backgroundBlur}px
                </span>
              </div>
              <input
                id="appearance-blur"
                type="range"
                min={0}
                max={24}
                step={1}
                value={appearance.backgroundBlur}
                onChange={(e) =>
                  updateAppearance({ backgroundBlur: Number(e.target.value) })
                }
                className="h-1.5 w-full cursor-pointer accent-indigo-500"
              />
              <p className="mt-1 text-[10px] text-slate-500">
                柔和背景细节，提升前景文字与卡片可读性
              </p>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="appearance-dim"
                  className="font-medium text-slate-300"
                >
                  遮罩强度
                </label>
                <span className="font-mono text-[11px] text-emerald-300 tabular-nums">
                  {appearance.backgroundDim}%
                </span>
              </div>
              <input
                id="appearance-dim"
                type="range"
                min={0}
                max={80}
                step={1}
                value={appearance.backgroundDim}
                onChange={(e) =>
                  updateAppearance({ backgroundDim: Number(e.target.value) })
                }
                className="h-1.5 w-full cursor-pointer accent-emerald-500"
              />
              <p className="mt-1 text-[10px] text-slate-500">
                调节壁纸上方压暗 / 提亮氛围遮罩浓度
              </p>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="appearance-opacity"
                  className="font-medium text-slate-300"
                >
                  卡片通透度
                </label>
                <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                  {appearance.cardOpacity}%
                </span>
              </div>
              <input
                id="appearance-opacity"
                type="range"
                min={45}
                max={100}
                step={1}
                value={appearance.cardOpacity}
                onChange={(e) =>
                  updateAppearance({ cardOpacity: Number(e.target.value) })
                }
                className="h-1.5 w-full cursor-pointer accent-sky-500"
              />
              <p className="mt-1 text-[10px] text-slate-500">
                控制 Bento 面板与导航卡片的不透明度（45%~100%）
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 1: Sun-Panel Migration & Full Backup */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1118] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
              <FileJson className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Sun-Panel 数据导入与完整备份
              </h2>
              <p className="text-xs text-slate-400">
                自动识别 Sun-Panel 1.8 官方 <code className="font-mono text-slate-300">.sun-panel.json</code> 备份与私密分组，支持本地化抓取自定义图标，也可导出 FlyNav 完整备份
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleExportAll()}
            disabled={exporting}
            className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition-all hover:border-indigo-500/45 hover:bg-indigo-500/15 hover:text-white disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5 text-indigo-400" />
            )}
            <span>导出 FlyNav 完整 JSON 备份</span>
          </button>
        </div>

        <div className="mt-5 space-y-3.5">
          {/* Optional Sun-Panel Origin for Icon Localization */}
          <div>
            <label
              htmlFor="sun-panel-origin"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300"
            >
              <Globe className="h-3.5 w-3.5 text-emerald-400" />
              <span>原 Sun-Panel 地址（可选，用于自动抓取本地化图标）</span>
            </label>
            <input
              id="sun-panel-origin"
              type="text"
              value={sunPanelOrigin}
              onChange={(e) => setSunPanelOrigin(e.target.value)}
              placeholder="https://sun-panel.example.com"
              className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/15"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              导入 Sun-Panel 1.8 官方备份时，将自动识别私密分组（服务 / 工作等）并保留权限分级；填写原站点地址后可自动抓取 <code className="font-mono text-slate-400">/uploads/...</code> 相对路径图标并持久化到本地
            </p>
          </div>

          {/* Upload Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-white/[0.12] bg-[#090B10] px-4 py-3">
            <div className="flex items-center gap-2.5 text-xs text-slate-300">
              <Upload className="h-4 w-4 text-emerald-400" />
              <span>
                {selectedFileName
                  ? `已载入文件：${selectedFileName}`
                  : '选择 Sun-Panel 导出的 .json 文件，或在下方直接粘贴 JSON 内容'}
              </span>
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleFileSelect(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.1]"
              >
                选择 .json 文件
              </button>
            </div>
          </div>

          {/* Direct JSON Paste Area */}
          <textarea
            rows={6}
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              if (importResult) setImportResult(null);
            }}
            placeholder='在此粘贴 Sun-Panel 导出的 JSON 数据，例如：{ "version": 1, "icons": [...] }'
            className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] p-3.5 font-mono text-xs leading-relaxed text-slate-200 placeholder-slate-600 outline-none transition-all focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20"
          />

          {/* Import Result Feedback */}
          {importResult && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] px-4 py-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>导入完成：</span>
              <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono">
                新建分组 {importResult.groupsCreated}
              </span>
              <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono">
                新增站点 {importResult.linksCreated}
              </span>
              <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono">
                更新站点 {importResult.linksUpdated}
              </span>
              {typeof importResult.iconsCached === 'number' &&
                importResult.iconsCached > 0 && (
                  <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono text-indigo-200">
                    缓存图标 {importResult.iconsCached}
                  </span>
                )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            {jsonText && (
              <button
                type="button"
                onClick={() => {
                  setJsonText('');
                  setSelectedFileName(null);
                  setImportResult(null);
                }}
                className="rounded-xl border border-white/[0.08] px-3.5 py-2 text-xs text-slate-400 hover:bg-white/[0.04] hover:text-white"
              >
                清空内容
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleImportSunPanel()}
              disabled={importing || !jsonText.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-emerald-500/15 transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>{importing ? '正在导入迁移...' : '一键导入 Sun-Panel 数据'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Section 2: Site Global Settings */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1118] p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
            <Sliders className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">站点全局设置</h2>
            <p className="text-xs text-slate-400">
              定制前台导航标题、双链路网络默认策略、搜索引擎与组件显示开关
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-5">
          {/* Site Title & Subtitle */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="settings-title"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                站点标题
              </label>
              <input
                id="settings-title"
                type="text"
                value={siteTitle}
                onChange={(e) => setSiteTitle(e.target.value)}
                placeholder="FlyNav"
                className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
              />
            </div>

            <div>
              <label
                htmlFor="settings-subtitle"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                站点副标题
              </label>
              <input
                id="settings-subtitle"
                type="text"
                value={siteSubtitle}
                onChange={(e) => setSiteSubtitle(e.target.value)}
                placeholder="私有服务 Bento 导航仪表盘"
                className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
              />
            </div>
          </div>

          {/* Default Network Mode */}
          <div>
            <label className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Network className="h-3.5 w-3.5 text-emerald-400" />
              <span>默认网络模式</span>
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {NETWORK_MODES.map((mode) => {
                const active = defaultNetworkMode === mode.value;
                return (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => setDefaultNetworkMode(mode.value)}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-indigo-500/60 bg-indigo-500/[0.12] ring-1 ring-indigo-500/25'
                        : 'border-white/[0.08] bg-[#090B10] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="text-xs font-semibold text-white">
                      {mode.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {mode.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* LAN Probe URL & Default Search Engine */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="settings-lan-probe"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300"
              >
                <Globe className="h-3.5 w-3.5 text-slate-400" />
                <span>内网探针 URL</span>
              </label>
              <input
                id="settings-lan-probe"
                type="text"
                value={lanProbeUrl}
                onChange={(e) => setLanProbeUrl(e.target.value)}
                placeholder="http://192.168.1.1/favicon.ico"
                className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2.5 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                自动模式下用于探测当前设备是否处于局域网环境
              </p>
            </div>

            <div>
              <label
                htmlFor="settings-search-engine"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300"
              >
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <span>默认搜索引擎</span>
              </label>
              <select
                id="settings-search-engine"
                value={defaultSearchEngine}
                onChange={(e) => setDefaultSearchEngine(e.target.value)}
                className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2.5 text-sm text-white outline-none focus:border-indigo-500/60"
              >
                {settings.searchEngines.length > 0 ? (
                  settings.searchEngines.map((eng) => (
                    <option key={eng.id} value={eng.id}>
                      {eng.name} ({eng.prefix})
                    </option>
                  ))
                ) : (
                  <option value={defaultSearchEngine || 'google'}>
                    {defaultSearchEngine || 'Google'}
                  </option>
                )}
              </select>
            </div>
          </div>

          {/* Feature Switches */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#090B10] px-4 py-3">
              <div className="pr-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                  <Clock className="h-3.5 w-3.5 text-indigo-400" />
                  <span>显示顶部实时时钟</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  在仪表盘顶部展示精简数字时间与日期
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showClock}
                onClick={() => setShowClock((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  showClock ? 'bg-indigo-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    showClock ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#090B10] px-4 py-3">
              <div className="pr-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                  <Activity className="h-3.5 w-3.5 text-emerald-400" />
                  <span>显示系统遥测与状态指标</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  展示宿主机 CPU、内存、Docker 与在线率遥测胶囊
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showHealthMetrics}
                onClick={() => setShowHealthMetrics((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  showHealthMetrics ? 'bg-emerald-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    showHealthMetrics ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div
              className={`flex items-center justify-between rounded-xl border px-4 py-3 transition-colors sm:col-span-2 ${
                requireLoginForHome
                  ? 'border-amber-500/35 bg-amber-500/[0.07]'
                  : 'border-white/[0.07] bg-[#090B10]'
              }`}
            >
              <div className="pr-3">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-white">
                  <Lock className="h-3.5 w-3.5 text-amber-400" />
                  <span>全站仅登录可见</span>
                  <span className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    requireLoginForHome
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  开启后进入全站隐私锁定模式：未登录访客无法查看任何公开导航内容，访问首页需先登录管理员账户
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={requireLoginForHome}
                aria-label="切换全站仅登录可见"
                onClick={() => setRequireLoginForHome((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  requireLoginForHome ? 'bg-amber-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    requireLoginForHome ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20 transition-all hover:brightness-110 disabled:opacity-60"
            >
              {savingSettings ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>{savingSettings ? '保存中...' : '保存全局设置'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Section 3: Admin Security Settings (Change Password) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1118] p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">管理员安全设置</h2>
            <p className="text-xs text-slate-400">
              修改当前管理员登录密码，建议使用 8 位以上字母与数字组合
            </p>
          </div>
        </div>

        <form onSubmit={handleChangePassword} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label
                htmlFor="pwd-current"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                当前密码
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  id="pwd-current"
                  type={showCurrentPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="请输入当前密码"
                  className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] py-2.5 pl-9 pr-9 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowCurrentPwd((p) => !p)}
                  aria-label={showCurrentPwd ? '隐藏当前密码' : '显示当前密码'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300"
                >
                  {showCurrentPwd ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="pwd-new"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                新密码（至少 6 位）
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  id="pwd-new"
                  type={showNewPwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="输入新密码"
                  className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] py-2.5 pl-9 pr-9 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowNewPwd((p) => !p)}
                  aria-label={showNewPwd ? '隐藏新密码' : '显示新密码'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-300"
                >
                  {showNewPwd ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="pwd-confirm"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                确认新密码
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  id="pwd-confirm"
                  type={showNewPwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="再次输入新密码"
                  className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] py-2.5 pl-9 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                />
              </div>
            </div>
          </div>

          {pwdError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
            >
              {pwdError}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={changingPwd}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-5 py-2.5 text-xs font-semibold text-amber-200 transition-all hover:bg-amber-500/25 disabled:opacity-60"
            >
              {changingPwd && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{changingPwd ? '更新密码中...' : '更新管理员密码'}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default ImportSettings;
