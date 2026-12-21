import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Activity,
  ExternalLink,
  Globe,
  GripVertical,
  Loader2,
  Lock,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type {
  CardSize,
  GroupDTO,
  HealthStatus,
  LinkDTO,
  VisibilityMode,
} from '../../../../shared/types';
import { api } from '../../lib/api';
import { ServiceIcon } from '../ServiceIcon';
import { useToast } from '../Toast';

export interface LinksManagerProps {
  groups: GroupDTO[];
  onRefreshAll: () => Promise<void>;
}

interface LinkFormState {
  groupId: string;
  title: string;
  description: string;
  externalUrl: string;
  internalUrl: string;
  icon: string;
  cardSize: CardSize;
  visibility: VisibilityMode;
  openTarget: '_blank' | '_self';
  tagsText: string;
  healthEnabled: boolean;
}

function formatHostPreview(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.host + (u.pathname !== '/' ? u.pathname : '');
  } catch {
    return rawUrl;
  }
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function getHealthMeta(status?: HealthStatus) {
  switch (status) {
    case 'up':
      return {
        dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]',
        text: 'text-emerald-300',
        label: '在线',
      };
    case 'degraded':
      return {
        dot: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]',
        text: 'text-amber-300',
        label: '缓慢',
      };
    case 'down':
      return {
        dot: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.7)]',
        text: 'text-rose-300',
        label: '离线',
      };
    default:
      return {
        dot: 'bg-slate-500',
        text: 'text-slate-400',
        label: '待探测',
      };
  }
}

function getVisibilityBadge(visibility: VisibilityMode) {
  if (visibility === 'auth') {
    return {
      label: '仅登录',
      className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    };
  }
  if (visibility === 'internal') {
    return {
      label: '仅内网',
      className: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
    };
  }
  return null;
}

interface SortableLinkRowProps {
  link: LinkDTO;
  dragDisabled: boolean;
  togglingSize: boolean;
  togglingVisibility: boolean;
  probing: boolean;
  confirmDeleteId: string | null;
  deletingId: string | null;
  onToggleSize: (link: LinkDTO) => void;
  onToggleVisibility: (link: LinkDTO) => void;
  onProbeSingle: (link: LinkDTO) => void;
  onEdit: (link: LinkDTO) => void;
  onRequestDelete: (id: string | null) => void;
  onConfirmDelete: (link: LinkDTO) => void;
}

function SortableLinkRow({
  link,
  dragDisabled,
  togglingSize,
  togglingVisibility,
  probing,
  confirmDeleteId,
  deletingId,
  onToggleSize,
  onToggleVisibility,
  onProbeSingle,
  onEdit,
  onRequestDelete,
  onConfirmDelete,
}: SortableLinkRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: link.id, disabled: dragDisabled });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const healthMeta = getHealthMeta(link.health?.status);
  const visBadge = getVisibilityBadge(link.visibility);
  const isConfirming = confirmDeleteId === link.id;
  const isDeleting = deletingId === link.id;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group relative flex flex-col gap-3 rounded-xl border px-3.5 py-3 transition-all sm:flex-row sm:items-center sm:justify-between ${
        isDragging
          ? 'z-30 border-indigo-500/60 bg-[#141926] shadow-2xl shadow-indigo-500/20'
          : 'border-white/[0.07] bg-[#0E1118]/90 hover:border-white/[0.14] hover:bg-[#121621]'
      }`}
    >
      {/* Left: Drag Handle + Icon + Info */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          disabled={dragDisabled}
          aria-label="拖拽排序"
          title={dragDisabled ? '清空搜索后可拖拽排序' : '拖拽调整同组顺序'}
          {...attributes}
          {...listeners}
          className={`flex h-7 w-6 shrink-0 items-center justify-center rounded-md transition-colors ${
            dragDisabled
              ? 'cursor-not-allowed text-slate-700'
              : 'cursor-grab text-slate-600 hover:bg-white/[0.05] hover:text-slate-300 active:cursor-grabbing'
          }`}
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <div className="shrink-0">
          <ServiceIcon icon={link.icon} title={link.title} size="md" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-white">
              {link.title}
            </span>
            {visBadge && (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${visBadge.className}`}
              >
                <Lock className="h-2.5 w-2.5" />
                {visBadge.label}
              </span>
            )}
            {link.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="hidden rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-slate-400 sm:inline-block"
              >
                #{tag}
              </span>
            ))}
          </div>

          {link.description && (
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {link.description}
            </p>
          )}

          {/* Dual-Link Badges */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {link.internalUrl && (
              <a
                href={link.internalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-[220px] items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/[0.07] px-2 py-0.5 font-mono text-[10px] text-emerald-300 transition-colors hover:border-emerald-500/45 hover:bg-emerald-500/15"
                title={`内网地址: ${link.internalUrl}`}
              >
                <Wifi className="h-2.5 w-2.5 shrink-0" />
                <span className="font-semibold">LAN</span>
                <span className="truncate text-emerald-200/80">
                  {formatHostPreview(link.internalUrl)}
                </span>
              </a>
            )}
            {link.externalUrl && (
              <a
                href={link.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-[220px] items-center gap-1 rounded-md border border-indigo-500/25 bg-indigo-500/[0.07] px-2 py-0.5 font-mono text-[10px] text-indigo-300 transition-colors hover:border-indigo-500/45 hover:bg-indigo-500/15"
                title={`外网地址: ${link.externalUrl}`}
              >
                <Globe className="h-2.5 w-2.5 shrink-0" />
                <span className="font-semibold">WAN</span>
                <span className="truncate text-indigo-200/80">
                  {formatHostPreview(link.externalUrl)}
                </span>
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Right: Health + Bento Size Toggle + Actions */}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pl-9 sm:pl-0">
        {/* Health Indicator */}
        {link.healthEnabled ? (
          <button
            type="button"
            onClick={() => onProbeSingle(link)}
            disabled={probing}
            title="点击立即探活此站点"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1 text-[11px] transition-colors hover:border-white/[0.15] hover:bg-white/[0.05] disabled:opacity-60"
          >
            {probing ? (
              <Loader2 className="h-3 w-3 animate-spin text-indigo-400" />
            ) : (
              <span className={`h-1.5 w-1.5 rounded-full ${healthMeta.dot}`} />
            )}
            <span className={healthMeta.text}>{healthMeta.label}</span>
            {link.health?.latencyMs != null && (
              <span className="font-mono text-[10px] tabular-nums text-slate-400">
                {link.health.latencyMs}ms
              </span>
            )}
          </button>
        ) : (
          <span className="rounded-lg border border-white/[0.05] bg-white/[0.015] px-2 py-1 text-[10px] text-slate-500">
            无探活
          </span>
        )}

        {/* Visibility Quick Toggle (Public / Auth Private) */}
        <button
          type="button"
          onClick={() => onToggleVisibility(link)}
          disabled={togglingVisibility}
          title={
            link.visibility === 'public'
              ? '当前公开可见，点击切换为仅登录可见'
              : link.visibility === 'auth'
                ? '当前仅管理员登录可见，点击切换为公开可见'
                : '当前仅内网可见，点击切换为公开可见'
          }
          aria-label={`切换 ${link.title} 可见性`}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-all active:scale-[0.97] disabled:cursor-wait disabled:opacity-60 ${
            link.visibility === 'auth'
              ? 'border-amber-500/35 bg-amber-500/12 text-amber-300 hover:border-amber-400/55 hover:bg-amber-500/22'
              : link.visibility === 'internal'
                ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400/50 hover:bg-cyan-500/20'
                : 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300 hover:border-emerald-400/45 hover:bg-emerald-500/18'
          }`}
        >
          {togglingVisibility ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : link.visibility === 'auth' ? (
            <Lock className="h-3 w-3" />
          ) : link.visibility === 'internal' ? (
            <Wifi className="h-3 w-3" />
          ) : (
            <Globe className="h-3 w-3" />
          )}
          <span>
            {link.visibility === 'auth'
              ? '仅登录'
              : link.visibility === 'internal'
                ? '仅内网'
                : '公开'}
          </span>
        </button>

        {/* Bento Card Size Quick Toggle */}
        <button
          type="button"
          onClick={() => onToggleSize(link)}
          disabled={togglingSize}
          title="点击切换 Bento 卡片尺寸（1x1 普通 / 2x1 重点卡）"
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition-all disabled:opacity-50 ${
            link.cardSize === '2x1'
              ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 shadow-sm shadow-indigo-500/10 hover:bg-indigo-500/25'
              : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/[0.16] hover:text-slate-200'
          }`}
        >
          {togglingSize ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : null}
          <span>{link.cardSize === '2x1' ? '2x1 重点卡' : '1x1'}</span>
        </button>

        {/* Edit & Delete */}
        {isConfirming ? (
          <div className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1">
            <button
              type="button"
              onClick={() => onConfirmDelete(link)}
              disabled={isDeleting}
              className="text-[11px] font-medium text-rose-300 hover:text-rose-200 disabled:opacity-50"
            >
              {isDeleting ? '删除中...' : '确认删除'}
            </button>
            <span className="text-rose-500/40">|</span>
            <button
              type="button"
              onClick={() => onRequestDelete(null)}
              disabled={isDeleting}
              className="text-[11px] text-slate-400 hover:text-white"
            >
              取消
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => onEdit(link)}
              aria-label={`编辑 ${link.title}`}
              title="编辑站点"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.02] text-slate-400 transition-colors hover:border-indigo-500/40 hover:bg-indigo-500/10 hover:text-indigo-200"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onRequestDelete(link.id)}
              aria-label={`删除 ${link.title}`}
              title="删除站点"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.02] text-slate-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function LinksManager({ groups, onRefreshAll }: LinksManagerProps) {
  const { toast } = useToast();

  // Filter & local ordering state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [localGroupLinks, setLocalGroupLinks] = useState<Record<string, LinkDTO[]>>({});

  // Action busy states
  const [healthCheckingAll, setHealthCheckingAll] = useState(false);
  const [probingLinkId, setProbingLinkId] = useState<string | null>(null);
  const [togglingSizeId, setTogglingSizeId] = useState<string | null>(null);
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(
    null
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Slide-over drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<LinkDTO | null>(null);
  const [smartUrl, setSmartUrl] = useState('');
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState<LinkFormState>({
    groupId: groups[0]?.id ?? '',
    title: '',
    description: '',
    externalUrl: '',
    internalUrl: '',
    icon: '',
    cardSize: '1x1',
    visibility: 'public',
    openTarget: '_blank',
    tagsText: '',
    healthEnabled: true,
  });

  // Sync local ordered map whenever groups prop refreshes
  useEffect(() => {
    const map: Record<string, LinkDTO[]> = {};
    for (const g of groups) {
      map[g.id] = [...(g.links ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    }
    setLocalGroupLinks(map);
  }, [groups]);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, saving]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const totalLinksCount = useMemo(
    () => groups.reduce((acc, g) => acc + (g.links?.length ?? 0), 0),
    [groups]
  );

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isFilteringBySearch = trimmedQuery.length > 0;

  const visibleGroups = useMemo(() => {
    const baseGroups =
      selectedGroupId === 'all'
        ? groups
        : groups.filter((g) => g.id === selectedGroupId);

    return baseGroups.map((g) => {
      const items = localGroupLinks[g.id] ?? g.links ?? [];
      if (!isFilteringBySearch) {
        return { group: g, links: items };
      }
      const filtered = items.filter((l) => {
        const haystack = [
          l.title,
          l.description,
          l.externalUrl,
          l.internalUrl,
          ...l.tags,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(trimmedQuery);
      });
      return { group: g, links: filtered };
    });
  }, [groups, localGroupLinks, selectedGroupId, isFilteringBySearch, trimmedQuery]);

  const visibleCount = useMemo(
    () => visibleGroups.reduce((acc, item) => acc + item.links.length, 0),
    [visibleGroups]
  );

  const openCreateDrawer = (defaultGroupId?: string) => {
    const targetGroupId =
      defaultGroupId && defaultGroupId !== 'all'
        ? defaultGroupId
        : selectedGroupId !== 'all'
          ? selectedGroupId
          : (groups[0]?.id ?? '');

    setEditingLink(null);
    setSmartUrl('');
    setFormError(null);
    setForm({
      groupId: targetGroupId,
      title: '',
      description: '',
      externalUrl: '',
      internalUrl: '',
      icon: '',
      cardSize: '1x1',
      visibility: 'public',
      openTarget: '_blank',
      tagsText: '',
      healthEnabled: true,
    });
    setDrawerOpen(true);
  };

  const openEditDrawer = (link: LinkDTO) => {
    setEditingLink(link);
    setSmartUrl(link.externalUrl || link.internalUrl || '');
    setFormError(null);
    setForm({
      groupId: link.groupId,
      title: link.title,
      description: link.description,
      externalUrl: link.externalUrl,
      internalUrl: link.internalUrl,
      icon: link.icon,
      cardSize: link.cardSize,
      visibility: link.visibility,
      openTarget: link.openTarget,
      tagsText: link.tags.join(', '),
      healthEnabled: link.healthEnabled,
    });
    setDrawerOpen(true);
  };

  const runSmartFetch = async (
    rawUrl: string,
    options?: { silentEmpty?: boolean; preserveExistingUrlField?: 'external' | 'internal' }
  ) => {
    const normalized = normalizeUrlInput(rawUrl);
    if (!normalized) {
      if (!options?.silentEmpty) {
        toast('请先输入或粘贴一个有效网址', 'info');
      }
      return;
    }

    setFetchingMeta(true);
    setFormError(null);
    try {
      const meta = await api.fetchSiteMeta(normalized);
      const resolvedUrl = meta.url || normalized;

      setForm((prev) => {
        const next: LinkFormState = {
          ...prev,
          title: meta.title || prev.title,
          description: meta.description || prev.description,
          icon: meta.icon || prev.icon,
        };

        if (options?.preserveExistingUrlField === 'internal') {
          next.internalUrl = prev.internalUrl || resolvedUrl;
        } else if (options?.preserveExistingUrlField === 'external') {
          next.externalUrl = prev.externalUrl || resolvedUrl;
        } else if (meta.isInternalGuess) {
          next.internalUrl = resolvedUrl;
        } else {
          next.externalUrl = resolvedUrl;
        }
        return next;
      });

      if (meta.isInternalGuess) {
        toast('✨ 智能解析成功，已自动识别并填入内网地址 (LAN)', 'success');
      } else {
        toast('✨ 智能解析成功，已自动填充名称、简介与高清图标', 'success');
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '无法解析该网址元数据，请手动补充';
      toast(msg, 'error');
    } finally {
      setFetchingMeta(false);
    }
  };

  const handleUrlBlurAutoFetch = (
    field: 'external' | 'internal',
    value: string
  ) => {
    if (editingLink || fetchingMeta) return;
    if (form.title.trim() !== '') return;
    const trimmed = value.trim();
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) return;
    void runSmartFetch(trimmed, {
      silentEmpty: true,
      preserveExistingUrlField: field,
    });
  };

  const handleIconFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingIcon(true);
    try {
      const res = await api.uploadIcon(file);
      setForm((prev) => ({ ...prev, icon: res.url }));
      toast('图标上传成功', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '图标上传失败', 'error');
    } finally {
      setUploadingIcon(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.groupId) {
      setFormError('请先选择一个所属分组');
      return;
    }
    if (!form.title.trim()) {
      setFormError('请输入网站名称');
      return;
    }
    if (!form.externalUrl.trim() && !form.internalUrl.trim()) {
      setFormError('外网地址和内网地址至少需要填写一项');
      return;
    }

    const tags = form.tagsText
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      if (editingLink) {
        await api.updateLink(editingLink.id, {
          groupId: form.groupId,
          title: form.title.trim(),
          description: form.description.trim(),
          externalUrl: form.externalUrl.trim(),
          internalUrl: form.internalUrl.trim(),
          icon: form.icon.trim(),
          cardSize: form.cardSize,
          visibility: form.visibility,
          openTarget: form.openTarget,
          tags,
          healthEnabled: form.healthEnabled,
        });
        toast(`已更新站点「${form.title.trim()}」`, 'success');
      } else {
        await api.createLink({
          groupId: form.groupId,
          title: form.title.trim(),
          description: form.description.trim(),
          externalUrl: form.externalUrl.trim() || undefined,
          internalUrl: form.internalUrl.trim() || undefined,
          icon: form.icon.trim() || undefined,
          cardSize: form.cardSize,
          visibility: form.visibility,
          openTarget: form.openTarget,
          tags,
          healthEnabled: form.healthEnabled,
        });
        toast(`已添加站点「${form.title.trim()}」`, 'success');
      }
      setDrawerOpen(false);
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存失败，请重试';
      setFormError(msg);
      toast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDragEnd = async (groupId: string, event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const currentList = localGroupLinks[groupId] ?? [];
    const oldIndex = currentList.findIndex((item) => item.id === active.id);
    const newIndex = currentList.findIndex((item) => item.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const previousMap = localGroupLinks;
    const reordered = arrayMove(currentList, oldIndex, newIndex);

    setLocalGroupLinks((prev) => ({
      ...prev,
      [groupId]: reordered,
    }));

    try {
      await api.reorderLinks(
        reordered.map((item, idx) => ({
          id: item.id,
          groupId,
          sortOrder: idx,
        }))
      );
      toast('站点排序已保存', 'success');
      await onRefreshAll();
    } catch (err) {
      setLocalGroupLinks(previousMap);
      toast(err instanceof Error ? err.message : '保存排序失败', 'error');
    }
  };

  const handleToggleCardSize = async (link: LinkDTO) => {
    const nextSize: CardSize = link.cardSize === '2x1' ? '1x1' : '2x1';
    setTogglingSizeId(link.id);
    try {
      await api.updateLink(link.id, { cardSize: nextSize });
      toast(
        nextSize === '2x1'
          ? `「${link.title}」已设为 2x1 重点卡`
          : `「${link.title}」已恢复为 1x1 标准卡`,
        'success'
      );
      await onRefreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '切换尺寸失败', 'error');
    } finally {
      setTogglingSizeId(null);
    }
  };

  const handleToggleVisibility = async (link: LinkDTO) => {
    const nextVisibility: VisibilityMode =
      link.visibility === 'public' ? 'auth' : 'public';
    setTogglingVisibilityId(link.id);
    try {
      await api.updateLink(link.id, { visibility: nextVisibility });
      toast(
        nextVisibility === 'auth'
          ? `「${link.title}」已设为仅登录可见`
          : `「${link.title}」已设为公开可见`,
        'success'
      );
      await onRefreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '切换站点可见性失败', 'error');
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleHealthCheckAll = async () => {
    if (healthCheckingAll) return;
    setHealthCheckingAll(true);
    try {
      await api.triggerHealthCheck();
      await onRefreshAll();
      toast('全量站点心跳探活已完成', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '探活触发失败', 'error');
    } finally {
      setHealthCheckingAll(false);
    }
  };

  const handleProbeSingle = async (link: LinkDTO) => {
    setProbingLinkId(link.id);
    try {
      await api.triggerHealthCheck(link.id);
      await onRefreshAll();
      toast(`已完成「${link.title}」心跳探测`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : '探活失败', 'error');
    } finally {
      setProbingLinkId(null);
    }
  };

  const handleConfirmDelete = async (link: LinkDTO) => {
    setDeletingId(link.id);
    try {
      await api.deleteLink(link.id);
      setConfirmDeleteId(null);
      toast(`已删除站点「${link.title}」`, 'success');
      await onRefreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索站点名称、地址、简介或标签..."
            className="w-full rounded-xl border border-white/[0.08] bg-[#0E1118] py-2 pl-10 pr-8 text-sm text-white placeholder-slate-500 outline-none transition-all focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/20"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="清空搜索"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-500 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleHealthCheckAll}
            disabled={healthCheckingAll}
            className="inline-flex items-center gap-2 rounded-xl border border-white/[0.09] bg-[#0E1118] px-3.5 py-2 text-xs font-medium text-slate-200 transition-all hover:border-emerald-500/40 hover:bg-emerald-500/[0.08] hover:text-emerald-200 disabled:opacity-60"
          >
            <Activity
              className={`h-3.5 w-3.5 ${healthCheckingAll ? 'animate-pulse text-emerald-400' : 'text-emerald-400'}`}
            />
            <span>{healthCheckingAll ? '探活中...' : '刷新探活'}</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateDrawer()}
            disabled={groups.length === 0}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-indigo-500 to-emerald-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>添加网址</span>
          </button>
        </div>
      </div>

      {/* Group Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSelectedGroupId('all')}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all ${
            selectedGroupId === 'all'
              ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
              : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:border-white/[0.14] hover:text-slate-200'
          }`}
        >
          <span>全部分组</span>
          <span className="rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
            {totalLinksCount}
          </span>
        </button>

        {groups.map((group) => {
          const active = selectedGroupId === group.id;
          const count = group.links?.length ?? 0;
          return (
            <button
              key={group.id}
              type="button"
              onClick={() => setSelectedGroupId(group.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all ${
                active
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:border-white/[0.14] hover:text-slate-200'
              }`}
            >
              <span>{group.name}</span>
              <span className="rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Grouped Sortable Links Lists */}
      {groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0E1118]/60 px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-300">尚未创建任何分组</p>
          <p className="mt-1 text-xs text-slate-500">
            请先前往「分组与布局」创建分组，然后再添加导航网址。
          </p>
        </div>
      ) : visibleCount === 0 && isFilteringBySearch ? (
        <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0E1118]/60 px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-300">
            没有匹配「{searchQuery}」的站点
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="mt-3 text-xs font-medium text-indigo-400 hover:text-indigo-300"
          >
            清空搜索条件
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map(({ group, links }) => {
            if (isFilteringBySearch && links.length === 0) return null;
            return (
              <section
                key={group.id}
                className="rounded-2xl border border-white/[0.07] bg-[#0B0E14]/80 p-4"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-sm font-semibold text-white">
                      {group.name}
                    </h2>
                    <span className="rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] uppercase text-slate-400">
                      {group.viewMode}
                    </span>
                    <span className="text-xs tabular-nums text-slate-500">
                      {links.length} 个站点
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreateDrawer(group.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-indigo-500/40 hover:bg-indigo-500/10 hover:text-indigo-200"
                  >
                    <Plus className="h-3 w-3" />
                    <span>添加到此组</span>
                  </button>
                </div>

                {links.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.07] px-4 py-8 text-center text-xs text-slate-500">
                    该分组暂无站点，点击右上角「添加到此组」快速添加。
                  </div>
                ) : (
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={(event) => void handleDragEnd(group.id, event)}
                  >
                    <SortableContext
                      items={links.map((l) => l.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-2">
                        {links.map((link) => (
                          <SortableLinkRow
                            key={link.id}
                            link={link}
                            dragDisabled={isFilteringBySearch}
                            togglingSize={togglingSizeId === link.id}
                            togglingVisibility={togglingVisibilityId === link.id}
                            probing={probingLinkId === link.id}
                            confirmDeleteId={confirmDeleteId}
                            deletingId={deletingId}
                            onToggleSize={(l) => void handleToggleCardSize(l)}
                            onToggleVisibility={(l) =>
                              void handleToggleVisibility(l)
                            }
                            onProbeSingle={(l) => void handleProbeSingle(l)}
                            onEdit={openEditDrawer}
                            onRequestDelete={setConfirmDeleteId}
                            onConfirmDelete={(l) => void handleConfirmDelete(l)}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Slide-Over Drawer for Create / Edit Link */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={editingLink ? '编辑网址' : '添加网址'}
        >
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity"
            onClick={() => !saving && setDrawerOpen(false)}
          />

          {/* Drawer Panel */}
          <div className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-white/[0.09] bg-[#0D1017] shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {editingLink ? `编辑站点 · ${editingLink.title}` : '极速添加新网址'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  支持一键智能抓取标题、简介与高清图标，自动区分内外网链路
                </p>
              </div>
              <button
                type="button"
                onClick={() => !saving && setDrawerOpen(false)}
                aria-label="关闭抽屉"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Scrollable Form Body */}
            <form
              id="link-editor-form"
              onSubmit={handleSubmitForm}
              className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
            >
              {/* TOP HERO: Smart URL Meta Parser */}
              <div className="relative overflow-hidden rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-500/[0.11] via-[#121625] to-emerald-500/[0.08] p-4 shadow-lg shadow-indigo-500/5">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-200">
                    <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                    <span>网址智能解析</span>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    自动识别名称 · 简介 · 图标 · 内外网
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={smartUrl}
                    onChange={(e) => setSmartUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void runSmartFetch(smartUrl);
                      }
                    }}
                    placeholder="粘贴任意网址，如 https://github.com 或 http://192.168.1.1"
                    className="min-w-0 flex-1 rounded-xl border border-white/[0.12] bg-[#090B10]/90 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none transition-all focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/25"
                  />
                  <button
                    type="button"
                    onClick={() => void runSmartFetch(smartUrl)}
                    disabled={fetchingMeta}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-3.5 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-500/30 transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
                  >
                    {fetchingMeta ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>解析中...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>✨ 智能解析</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Icon Live Preview & Upload */}
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                <label className="mb-2.5 block text-xs font-medium text-slate-300">
                  站点图标预览与自定义
                </label>
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/[0.1] bg-[#090B10]">
                    <ServiceIcon
                      icon={form.icon}
                      title={form.title || 'FlyNav'}
                      size="lg"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={form.icon}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, icon: e.target.value }))
                        }
                        placeholder="图标 URL、si:github 或上传本地图片"
                        className="min-w-0 flex-1 rounded-lg border border-white/[0.09] bg-[#090B10] px-3 py-1.5 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                      />
                      {form.icon && (
                        <button
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, icon: '' }))}
                          title="清空图标"
                          className="rounded-lg border border-white/[0.08] px-2 text-slate-400 hover:bg-white/[0.05] hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*,.svg"
                        onChange={(e) => void handleIconFileUpload(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingIcon}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
                      >
                        {uploadingIcon ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Upload className="h-3 w-3" />
                        )}
                        <span>{uploadingIcon ? '上传中...' : '上传本地图标'}</span>
                      </button>
                      <span className="text-[10px] text-slate-500">
                        支持 PNG / SVG / WebP / ICO
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Group & Title */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="link-group"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    所属分组 <span className="text-rose-400">*</span>
                  </label>
                  <select
                    id="link-group"
                    value={form.groupId}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, groupId: e.target.value }))
                    }
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 text-sm text-white outline-none focus:border-indigo-500/60"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="link-title"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    网站名称 <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="link-title"
                    type="text"
                    value={form.title}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="例如：GitHub / 1Panel"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>
              </div>

              {/* Description */}
              <div>
                <label
                  htmlFor="link-desc"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  网站简介
                </label>
                <input
                  id="link-desc"
                  type="text"
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  placeholder="简短描述此服务的用途，显示在卡片副标题"
                  className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                />
              </div>

              {/* Dual Link Inputs: External & Internal */}
              <div className="space-y-3 rounded-xl border border-white/[0.07] bg-white/[0.015] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    双链路访问地址（至少填写一项）
                  </span>
                  {!editingLink && (
                    <span className="text-[10px] text-slate-500">
                      粘贴完整 URL 失焦后若标题为空将自动解析
                    </span>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="link-external-url"
                    className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-indigo-300"
                  >
                    <Globe className="h-3 w-3" />
                    <span>外网地址 (WAN)</span>
                  </label>
                  <input
                    id="link-external-url"
                    type="text"
                    value={form.externalUrl}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, externalUrl: e.target.value }))
                    }
                    onBlur={(e) =>
                      handleUrlBlurAutoFetch('external', e.target.value)
                    }
                    placeholder="https://service.example.com"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="link-internal-url"
                    className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-emerald-300"
                  >
                    <Network className="h-3 w-3" />
                    <span>内网地址 (LAN)</span>
                  </label>
                  <input
                    id="link-internal-url"
                    type="text"
                    value={form.internalUrl}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, internalUrl: e.target.value }))
                    }
                    onBlur={(e) =>
                      handleUrlBlurAutoFetch('internal', e.target.value)
                    }
                    placeholder="http://192.168.1.1:8080"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>

              {/* Bento Card Size & Open Target */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Bento 卡片尺寸
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['1x1', '2x1'] as CardSize[]).map((size) => {
                      const active = form.cardSize === size;
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({ ...prev, cardSize: size }))
                          }
                          className={`rounded-xl border px-3 py-2 text-left transition-all ${
                            active
                              ? 'border-indigo-500/60 bg-indigo-500/15 text-white'
                              : 'border-white/[0.08] bg-[#090B10] text-slate-400 hover:border-white/[0.16]'
                          }`}
                        >
                          <div className="font-mono text-xs font-semibold">
                            {size}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {size === '1x1' ? '普通标准卡' : '重点宽幅大卡'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    打开方式
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { value: '_blank', label: '新标签页', desc: '_blank' },
                        { value: '_self', label: '当前窗口', desc: '_self' },
                      ] as const
                    ).map((opt) => {
                      const active = form.openTarget === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({ ...prev, openTarget: opt.value }))
                          }
                          className={`rounded-xl border px-3 py-2 text-left transition-all ${
                            active
                              ? 'border-indigo-500/60 bg-indigo-500/15 text-white'
                              : 'border-white/[0.08] bg-[#090B10] text-slate-400 hover:border-white/[0.16]'
                          }`}
                        >
                          <div className="flex items-center gap-1 text-xs font-medium">
                            <ExternalLink className="h-3 w-3" />
                            <span>{opt.label}</span>
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Visibility & Tags */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="link-visibility"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    可见性控制
                  </label>
                  <select
                    id="link-visibility"
                    value={form.visibility}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        visibility: e.target.value as VisibilityMode,
                      }))
                    }
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 text-sm text-white outline-none focus:border-indigo-500/60"
                  >
                    <option value="public">公开可见 (public)</option>
                    <option value="auth">仅管理员登录后可见 (auth)</option>
                    <option value="internal">仅内网模式可见 (internal)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="link-tags"
                    className="mb-1.5 flex items-center gap-1 text-xs font-medium text-slate-300"
                  >
                    <Tag className="h-3 w-3 text-slate-400" />
                    <span>标签（逗号分隔）</span>
                  </label>
                  <input
                    id="link-tags"
                    type="text"
                    value={form.tagsText}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, tagsText: e.target.value }))
                    }
                    placeholder="NAS, Docker, 常用"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>
              </div>

              {/* Health Check Toggle */}
              <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                    <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                    <span>开启后台心跳探活</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    定期检测站点可用性与延迟，在前台卡片展示绿色/红色状态灯
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.healthEnabled}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      healthEnabled: !prev.healthEnabled,
                    }))
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    form.healthEnabled ? 'bg-emerald-500' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      form.healthEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
                >
                  {formError}
                </div>
              )}
            </form>

            {/* Drawer Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.07] bg-[#0B0E14] px-6 py-4">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                disabled={saving}
                className="rounded-xl border border-white/[0.09] bg-white/[0.03] px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                form="link-editor-form"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-5 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20 transition-all hover:brightness-110 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{editingLink ? '保存修改' : '确认添加网址'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default LinksManager;
