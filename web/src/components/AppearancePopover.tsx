import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Layers,
  Loader2,
  Moon,
  Palette,
  RotateCcw,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BackgroundType,
  UploadedBackgroundDTO,
} from '../../../shared/types';
import {
  PRESET_GRADIENTS,
  THEMES,
  resolvePresetGradient,
  useTheme,
} from '../hooks/useTheme';
import { api } from '../lib/api';
import { cn } from '../lib/utils';
import { useToast } from './Toast';

export interface AppearancePopoverProps {
  compact?: boolean;
  align?: 'left' | 'right';
}

const BG_TABS: Array<{
  id: BackgroundType;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'none', label: '纯底纹', icon: Layers },
  { id: 'gradient', label: '内置氛围', icon: Sparkles },
  { id: 'image', label: '自定义壁纸', icon: ImageIcon },
];

export const AppearancePopover: React.FC<AppearancePopoverProps> = ({
  compact = false,
  align = 'right',
}) => {
  const toast = useToast();
  const {
    appearance,
    hasLocalOverride,
    isAdmin,
    savingSiteDefault,
    currentTheme,
    isLight,
    updateAppearance,
    resetToSiteDefault,
    saveAsSiteDefault,
    toggleLightDark,
  } = useTheme();

  const [open, setOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(() =>
    appearance.backgroundType === 'image' ? appearance.backgroundValue : '',
  );
  const [uploadedBgs, setUploadedBgs] = useState<UploadedBackgroundDTO[]>([]);
  const [loadingBgs, setLoadingBgs] = useState(false);
  const [uploadingBg, setUploadingBg] = useState(false);
  const [deletingFilename, setDeletingFilename] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Keep URL draft synced when appearance changes externally (e.g. reset or gallery click)
  useEffect(() => {
    if (appearance.backgroundType === 'image') {
      setUrlDraft(appearance.backgroundValue);
    }
  }, [appearance.backgroundType, appearance.backgroundValue]);

  // Close on outside click & Escape
  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        containerRef.current &&
        target &&
        !containerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const fetchUploadedBackgrounds = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingBgs(true);
    try {
      const list = await api.getBackgrounds();
      setUploadedBgs(Array.isArray(list) ? list : []);
    } catch {
      // Non-blocking: user can still paste external image URLs
    } finally {
      setLoadingBgs(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (open && isAdmin && appearance.backgroundType === 'image') {
      void fetchUploadedBackgrounds();
    }
  }, [open, isAdmin, appearance.backgroundType, fetchUploadedBackgrounds]);

  const handleSelectBgTab = (tab: BackgroundType) => {
    if (tab === 'none') {
      updateAppearance({ backgroundType: 'none' });
      return;
    }

    if (tab === 'gradient') {
      const existingPreset = resolvePresetGradient(appearance.backgroundValue);
      updateAppearance({
        backgroundType: 'gradient',
        backgroundValue: existingPreset
          ? existingPreset.id
          : PRESET_GRADIENTS[0].id,
      });
      return;
    }

    const nextImageVal =
      appearance.backgroundType === 'image'
        ? appearance.backgroundValue
        : urlDraft.trim();
    updateAppearance({
      backgroundType: 'image',
      backgroundValue: nextImageVal,
    });
  };

  const handleUrlInputChange = (nextValue: string) => {
    setUrlDraft(nextValue);
    updateAppearance({
      backgroundType: 'image',
      backgroundValue: nextValue.trim(),
    });
  };

  const handleUploadFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploadingBg(true);
    try {
      const uploaded = await api.uploadBackground(file);
      setUploadedBgs((prev) => [
        uploaded,
        ...prev.filter((item) => item.filename !== uploaded.filename),
      ]);
      setUrlDraft(uploaded.url);
      updateAppearance({
        backgroundType: 'image',
        backgroundValue: uploaded.url,
      });
      toast.success('壁纸上传成功并已应用');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '壁纸上传失败';
      toast.error(msg);
    } finally {
      setUploadingBg(false);
    }
  };

  const handleDeleteUploaded = async (
    event: React.MouseEvent,
    bg: UploadedBackgroundDTO,
  ) => {
    event.stopPropagation();
    if (deletingFilename) return;
    setDeletingFilename(bg.filename);
    try {
      await api.deleteBackground(bg.filename);
      setUploadedBgs((prev) =>
        prev.filter((item) => item.filename !== bg.filename),
      );
      if (
        appearance.backgroundType === 'image' &&
        appearance.backgroundValue === bg.url
      ) {
        setUrlDraft('');
        updateAppearance({ backgroundType: 'none', backgroundValue: '' });
      }
      toast.info('已删除壁纸');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '删除壁纸失败';
      toast.error(msg);
    } finally {
      setDeletingFilename(null);
    }
  };

  const handleSaveSiteDefault = async () => {
    try {
      await saveAsSiteDefault();
      toast.success('已保存为全站默认外观');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存全站外观失败';
      toast.error(msg);
    }
  };

  const handleReset = () => {
    resetToSiteDefault();
    toast.info(isAdmin ? '已恢复全站默认外观' : '已恢复默认外观');
  };

  const isBgActive = appearance.backgroundType !== 'none';
  const activeGradientId =
    appearance.backgroundType === 'gradient'
      ? (resolvePresetGradient(appearance.backgroundValue)?.id ??
        PRESET_GRADIENTS[0].id)
      : '';

  return (
    <div ref={containerRef} className="relative inline-flex">
      {/* Trigger Pill */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="外观与主题设置"
        title={`外观与主题 · 当前：${currentTheme.name}`}
        className={cn(
          'inline-flex items-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.04] text-xs font-medium text-slate-200 transition-all hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white active:scale-[0.98]',
          compact ? 'h-8 px-2.5' : 'h-9 px-3',
          open && 'border-indigo-400/50 bg-indigo-500/15 text-white',
        )}
      >
        <span
          className="inline-flex items-center -space-x-1"
          aria-hidden="true"
        >
          <span
            className="flynav-keep-round h-2.5 w-2.5 rounded-full border border-white/30 shadow-xs"
            style={{ backgroundColor: currentTheme.swatches[0] }}
          />
          <span
            className="flynav-keep-round h-2.5 w-2.5 rounded-full border border-white/30 shadow-xs"
            style={{ backgroundColor: currentTheme.swatches[2] }}
          />
        </span>
        {isLight ? (
          <Sun className="h-3.5 w-3.5 text-amber-400" />
        ) : (
          <Palette className="h-3.5 w-3.5 text-indigo-300" />
        )}
        {!compact && <span className="hidden sm:inline">外观</span>}
      </button>

      {/* VisionOS Floating Appearance Panel */}
      {open && (
        <div
          role="dialog"
          aria-label="外观与主题设置面板"
          className={cn(
            'animate-flynav-modal bento-glass absolute top-full z-[70] mt-2.5 w-[min(calc(100vw-1.5rem),376px)] overflow-hidden rounded-2xl shadow-[0_24px_70px_-18px_rgba(0,0,0,0.65)]',
            align === 'left' ? 'left-0' : 'right-0',
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-indigo-300" />
              <span className="text-sm font-semibold text-white">
                外观与主题
              </span>
              <span className="rounded-md border border-white/[0.09] bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                {currentTheme.name}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleLightDark}
                title={isLight ? '快速切换至深色主题' : '快速切换至浅色主题'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 transition-colors hover:bg-white/[0.1] hover:text-white"
              >
                {isLight ? (
                  <Moon className="h-3.5 w-3.5" />
                ) : (
                  <Sun className="h-3.5 w-3.5 text-amber-300" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭外观面板"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="max-h-[min(70vh,520px)] space-y-4 overflow-y-auto px-4 py-3.5">
            {/* Section 1: 7 Themes Grid */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  主题配色 · 7 套预设
                </span>
                <span className="text-[10px] text-slate-500">
                  {currentTheme.enName}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {THEMES.map((theme) => {
                  const selected = appearance.theme === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => updateAppearance({ theme: theme.id })}
                      className={cn(
                        'group relative flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-all',
                        selected
                          ? 'border-indigo-400/60 bg-indigo-500/15 ring-1 ring-indigo-400/25'
                          : 'border-white/[0.08] bg-white/[0.03] hover:border-white/[0.18] hover:bg-white/[0.07]',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {/* Three-Color Swatch Preview */}
                        <span
                          className="inline-flex shrink-0 items-center -space-x-1 rounded-full border border-white/15 p-0.5"
                          style={{ backgroundColor: theme.swatches[0] }}
                          aria-hidden="true"
                        >
                          <span
                            className="flynav-keep-round h-2.5 w-2.5 rounded-full border border-black/15"
                            style={{ backgroundColor: theme.swatches[0] }}
                          />
                          <span
                            className="flynav-keep-round h-2.5 w-2.5 rounded-full border border-black/15"
                            style={{ backgroundColor: theme.swatches[1] }}
                          />
                          <span
                            className="flynav-keep-round h-2.5 w-2.5 rounded-full border border-black/15"
                            style={{ backgroundColor: theme.swatches[2] }}
                          />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-white">
                            {theme.name}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {theme.mode === 'light' ? '浅色' : '深色'}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <span className="flynav-keep-round flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-500 text-white">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 2: Background Mode */}
            <div className="border-t border-white/[0.07] pt-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  背景画布
                </span>
              </div>

              {/* Segmented Tabs */}
              <div className="bento-inset grid grid-cols-3 gap-1 rounded-xl p-1">
                {BG_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = appearance.backgroundType === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleSelectBgTab(tab.id)}
                      className={cn(
                        'inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-all',
                        active
                          ? 'bg-indigo-500 text-white shadow-xs'
                          : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
                      )}
                    >
                      <Icon className="h-3 w-3 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Built-in Preset Gradients */}
              {appearance.backgroundType === 'gradient' && (
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {PRESET_GRADIENTS.map((preset) => {
                    const active = activeGradientId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          updateAppearance({
                            backgroundType: 'gradient',
                            backgroundValue: preset.id,
                          })
                        }
                        className={cn(
                          'group relative h-14 overflow-hidden rounded-xl border text-left transition-all',
                          active
                            ? 'border-indigo-400 ring-2 ring-indigo-400/35'
                            : 'border-white/15 hover:border-white/35',
                        )}
                        style={{ backgroundImage: preset.css }}
                      >
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent px-2 py-1">
                          <span className="flynav-keep-white block truncate text-[10px] font-medium text-white">
                            {preset.name}
                          </span>
                        </div>
                        {active && (
                          <span className="flynav-keep-round absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-500 text-white shadow-sm">
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Custom Image Wallpaper */}
              {appearance.backgroundType === 'image' && (
                <div className="mt-2.5 space-y-2.5">
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      value={urlDraft}
                      onChange={(e) => handleUrlInputChange(e.target.value)}
                      placeholder="粘贴图片 URL（https://... 或 /uploads/...）"
                      className="bento-inset w-full rounded-xl py-2 pr-8 pl-3 text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-400/60"
                    />
                    {urlDraft && (
                      <button
                        type="button"
                        onClick={() => handleUrlInputChange('')}
                        aria-label="清空壁纸链接"
                        className="absolute right-2 rounded-md p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  {/* Admin Wallpaper Upload & Gallery */}
                  {isAdmin && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-400">
                          已上传壁纸 ({uploadedBgs.length})
                        </span>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          onChange={(e) => void handleUploadFileChange(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingBg}
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
                        >
                          {uploadingBg ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Upload className="h-3 w-3" />
                          )}
                          <span>
                            {uploadingBg ? '上传中...' : '上传本地壁纸'}
                          </span>
                        </button>
                      </div>

                      {loadingBgs ? (
                        <div className="flex items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] py-4 text-xs text-slate-400">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>正在加载壁纸库...</span>
                        </div>
                      ) : uploadedBgs.length > 0 ? (
                        <div className="grid grid-cols-3 gap-2">
                          {uploadedBgs.map((bg) => {
                            const active =
                              appearance.backgroundValue === bg.url;
                            const isDeleting = deletingFilename === bg.filename;
                            return (
                              <div
                                key={bg.filename}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUrlDraft(bg.url);
                                  updateAppearance({
                                    backgroundType: 'image',
                                    backgroundValue: bg.url,
                                  });
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setUrlDraft(bg.url);
                                    updateAppearance({
                                      backgroundType: 'image',
                                      backgroundValue: bg.url,
                                    });
                                  }
                                }}
                                className={cn(
                                  'group relative aspect-[16/10] cursor-pointer overflow-hidden rounded-xl border bg-slate-900/60 transition-all',
                                  active
                                    ? 'border-indigo-400 ring-2 ring-indigo-400/35'
                                    : 'border-white/15 hover:border-white/35',
                                )}
                              >
                                <img
                                  src={bg.url}
                                  alt={bg.filename}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                />
                                {active && (
                                  <span className="flynav-keep-round absolute top-1 left-1 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-500 text-white shadow-sm">
                                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={(e) =>
                                    void handleDeleteUploaded(e, bg)
                                  }
                                  aria-label={`删除壁纸 ${bg.filename}`}
                                  title="删除此壁纸"
                                  className="flynav-keep-white absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-md bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-rose-500 disabled:opacity-60"
                                >
                                  {isDeleting ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] px-3 py-3 text-center text-[11px] text-slate-400">
                          尚未上传本地壁纸，点击右上角上传或直接粘贴图片链接
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 3: 3 Glass & Wallpaper Sliders */}
            <div className="space-y-3 border-t border-white/[0.07] pt-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  毛玻璃与质感微调
                </span>
                {!isBgActive && (
                  <span className="text-[10px] text-slate-500">
                    启用背景后可调模糊与遮罩
                  </span>
                )}
              </div>

              {/* Slider 1: Wallpaper Blur */}
              <div className={cn('space-y-1', !isBgActive && 'opacity-50')}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">壁纸模糊度</span>
                  <span className="tabular-nums font-mono text-[11px] text-slate-400">
                    {appearance.backgroundBlur}px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={1}
                  disabled={!isBgActive}
                  value={appearance.backgroundBlur}
                  onChange={(e) =>
                    updateAppearance({
                      backgroundBlur: Number(e.target.value),
                    })
                  }
                  aria-label="壁纸模糊度"
                  className="flynav-slider"
                />
              </div>

              {/* Slider 2: Scrim Dim */}
              <div className={cn('space-y-1', !isBgActive && 'opacity-50')}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">遮罩强度</span>
                  <span className="tabular-nums font-mono text-[11px] text-slate-400">
                    {appearance.backgroundDim}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={1}
                  disabled={!isBgActive}
                  value={appearance.backgroundDim}
                  onChange={(e) =>
                    updateAppearance({
                      backgroundDim: Number(e.target.value),
                    })
                  }
                  aria-label="遮罩强度"
                  className="flynav-slider"
                />
              </div>

              {/* Slider 3: Card Opacity */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">卡片通透度</span>
                  <span className="tabular-nums font-mono text-[11px] text-slate-400">
                    {appearance.cardOpacity}%
                  </span>
                </div>
                <input
                  type="range"
                  min={45}
                  max={100}
                  step={1}
                  value={appearance.cardOpacity}
                  onChange={(e) =>
                    updateAppearance({
                      cardOpacity: Number(e.target.value),
                    })
                  }
                  aria-label="卡片通透度"
                  className="flynav-slider"
                />
              </div>
            </div>
          </div>

          {/* Footer Action Bar */}
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-white/[0.02] px-4 py-3">
            {isAdmin ? (
              <>
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={!hasLocalOverride || savingSiteDefault}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.09] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>恢复全站默认</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveSiteDefault()}
                  disabled={savingSiteDefault}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_8px_22px_-6px_rgba(99,102,241,0.55)] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {savingSiteDefault ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {savingSiteDefault ? '保存中...' : '保存为全站默认'}
                  </span>
                </button>
              </>
            ) : (
              <>
                <span className="text-[11px] text-slate-400">
                  偏好仅保存在当前浏览器
                </span>
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={!hasLocalOverride}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.09] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>恢复默认</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
