import React, { useEffect, useState } from 'react';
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
  AlertTriangle,
  FolderKanban,
  Globe,
  GripVertical,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type {
  GroupDTO,
  GroupViewMode,
  VisibilityMode,
} from '../../../../shared/types';
import { api } from '../../lib/api';
import { useToast } from '../Toast';

export interface GroupsManagerProps {
  groups: GroupDTO[];
  onRefreshAll: () => Promise<void>;
}

interface GroupFormState {
  name: string;
  slug: string;
  description: string;
  icon: string;
  viewMode: GroupViewMode;
  visibility: VisibilityMode;
}

interface ViewModeOption {
  value: GroupViewMode;
  label: string;
  subtitle: string;
}

const VIEW_MODE_OPTIONS: ViewModeOption[] = [
  {
    value: 'dock',
    label: '极简 Dock',
    subtitle: '横向悬浮图标栏，适合高频入口',
  },
  {
    value: 'bento',
    label: 'Bento 重点网格',
    subtitle: '支持 2x1 重点卡与遥测状态灯',
  },
  {
    value: 'card',
    label: '标准详情卡片',
    subtitle: '图标 + 名称 + 简介完整展示',
  },
  {
    value: 'compact',
    label: '高密紧凑胶囊',
    subtitle: '单行高密排版，快速浏览海量书签',
  },
];

const VISIBILITY_OPTIONS: Array<{
  value: VisibilityMode;
  label: string;
  desc: string;
}> = [
  { value: 'public', label: '公开可见', desc: '所有访问者均可查看' },
  { value: 'auth', label: '仅登录可见', desc: '需管理员登录后展示' },
  { value: 'internal', label: '仅内网可见', desc: '仅在内网模式下展示' },
];

function ViewModeWireframe({
  mode,
  active,
}: {
  mode: GroupViewMode;
  active: boolean;
}) {
  const accent = active ? 'bg-indigo-400/50' : 'bg-white/15';
  const subtle = active ? 'bg-indigo-400/20' : 'bg-white/[0.06]';

  if (mode === 'dock') {
    return (
      <div className="flex h-11 items-center justify-center gap-2 rounded-lg border border-white/[0.06] bg-[#090B10] px-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className={`h-5 w-5 rounded-md ${i === 2 ? accent : subtle}`} />
        ))}
      </div>
    );
  }
  if (mode === 'bento') {
    return (
      <div className="grid h-11 grid-cols-4 gap-1.5 rounded-lg border border-white/[0.06] bg-[#090B10] p-1.5">
        <div className={`col-span-2 rounded ${accent}`} />
        <div className={`col-span-1 rounded ${subtle}`} />
        <div className={`col-span-1 rounded ${subtle}`} />
        <div className={`col-span-1 rounded ${subtle}`} />
        <div className={`col-span-1 rounded ${subtle}`} />
        <div className={`col-span-2 rounded ${accent}`} />
      </div>
    );
  }
  if (mode === 'card') {
    return (
      <div className="grid h-11 grid-cols-3 gap-1.5 rounded-lg border border-white/[0.06] bg-[#090B10] p-1.5">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex items-center gap-1 rounded bg-white/[0.04] px-1.5"
          >
            <div className={`h-3.5 w-3.5 shrink-0 rounded ${accent}`} />
            <div className="flex-1 space-y-1">
              <div className={`h-1.5 w-full rounded-full ${subtle}`} />
              <div className={`h-1 w-2/3 rounded-full ${subtle}`} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="grid h-11 grid-cols-4 gap-1 rounded-lg border border-white/[0.06] bg-[#090B10] p-2">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <div
          key={i}
          className={`h-2.5 rounded-full ${i % 3 === 0 ? accent : subtle}`}
        />
      ))}
    </div>
  );
}

function getViewModeLabel(mode: GroupViewMode): string {
  return VIEW_MODE_OPTIONS.find((v) => v.value === mode)?.label ?? mode;
}

function getVisibilityTag(visibility: VisibilityMode) {
  switch (visibility) {
    case 'auth':
      return {
        label: '仅登录可见',
        icon: Lock,
        className:
          'border-amber-500/35 bg-amber-500/12 text-amber-300 hover:border-amber-400/55 hover:bg-amber-500/22',
        title: '当前仅登录可见，点击一键切换为公开',
      };
    case 'internal':
      return {
        label: '仅内网',
        icon: Wifi,
        className:
          'border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:border-cyan-400/50 hover:bg-cyan-500/20',
        title: '当前仅内网可见，点击一键切换为公开',
      };
    default:
      return {
        label: '公开',
        icon: Globe,
        className:
          'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/50 hover:bg-emerald-500/20',
        title: '当前公开可见，点击一键切换为仅登录可见',
      };
  }
}

interface SortableGroupRowProps {
  group: GroupDTO;
  index: number;
  togglingVisibility: boolean;
  onToggleVisibility: (group: GroupDTO) => void;
  onEdit: (group: GroupDTO) => void;
  onDelete: (group: GroupDTO) => void;
}

function SortableGroupRow({
  group,
  index,
  togglingVisibility,
  onToggleVisibility,
  onEdit,
  onDelete,
}: SortableGroupRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: group.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const vis = getVisibilityTag(group.visibility);
  const VisIcon = vis.icon;
  const linksCount = group.links?.length ?? 0;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group flex flex-col gap-3 rounded-xl border px-4 py-3.5 transition-all sm:flex-row sm:items-center sm:justify-between ${
        isDragging
          ? 'z-30 border-indigo-500/60 bg-[#141926] shadow-2xl shadow-indigo-500/20'
          : 'border-white/[0.07] bg-[#0E1118]/90 hover:border-white/[0.14] hover:bg-[#121621]'
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          aria-label="拖拽调整分组顺序"
          title="拖拽排序"
          {...attributes}
          {...listeners}
          className="flex h-8 w-6 shrink-0 cursor-grab items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-white/[0.05] hover:text-slate-300 active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#131824] font-mono text-xs font-semibold text-indigo-300">
          {String(index + 1).padStart(2, '0')}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-white">
              {group.name}
            </span>
            <span className="rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-slate-400">
              /{group.slug}
            </span>
            {group.namespace && (
              <span className="rounded-md border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                ns:{group.namespace}
              </span>
            )}
          </div>
          {group.description ? (
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {group.description}
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-slate-600">未填写分组说明</p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pl-9 sm:pl-0">
        <span className="rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-200">
          {getViewModeLabel(group.viewMode)}
        </span>

        <button
          type="button"
          onClick={() => onToggleVisibility(group)}
          disabled={togglingVisibility}
          title={vis.title}
          aria-label={`切换分组 ${group.name} 可见性`}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-all active:scale-[0.97] disabled:cursor-wait disabled:opacity-60 ${vis.className}`}
        >
          {togglingVisibility ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <VisIcon className="h-3 w-3" />
          )}
          <span>{vis.label}</span>
        </button>

        <span className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1 font-mono text-[11px] tabular-nums text-slate-300">
          {linksCount} 站点
        </span>

        <div className="inline-flex items-center gap-1 pl-1">
          <button
            type="button"
            onClick={() => onEdit(group)}
            aria-label={`编辑分组 ${group.name}`}
            title="编辑分组"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.02] text-slate-400 transition-colors hover:border-indigo-500/40 hover:bg-indigo-500/10 hover:text-indigo-200"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(group)}
            aria-label={`删除分组 ${group.name}`}
            title="删除分组"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.02] text-slate-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function GroupsManager({ groups, onRefreshAll }: GroupsManagerProps) {
  const { toast } = useToast();

  const [orderedGroups, setOrderedGroups] = useState<GroupDTO[]>(groups);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<GroupDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<GroupDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(
    null
  );

  const [form, setForm] = useState<GroupFormState>({
    name: '',
    slug: '',
    description: '',
    icon: '',
    viewMode: 'card',
    visibility: 'public',
  });

  useEffect(() => {
    setOrderedGroups([...groups].sort((a, b) => a.sortOrder - b.sortOrder));
  }, [groups]);

  useEffect(() => {
    if (!modalOpen && !deleteTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!saving) setModalOpen(false);
        if (!deleting) setDeleteTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, deleteTarget, saving, deleting]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const openCreateModal = () => {
    setEditingGroup(null);
    setFormError(null);
    setForm({
      name: '',
      slug: '',
      description: '',
      icon: '',
      viewMode: 'card',
      visibility: 'public',
    });
    setModalOpen(true);
  };

  const openEditModal = (group: GroupDTO) => {
    setEditingGroup(group);
    setFormError(null);
    setForm({
      name: group.name,
      slug: group.slug,
      description: group.description,
      icon: group.icon,
      viewMode: group.viewMode,
      visibility: group.visibility,
    });
    setModalOpen(true);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = orderedGroups.findIndex((g) => g.id === active.id);
    const newIndex = orderedGroups.findIndex((g) => g.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const previous = orderedGroups;
    const reordered = arrayMove(orderedGroups, oldIndex, newIndex);
    setOrderedGroups(reordered);

    try {
      await api.reorderGroups(reordered.map((g) => g.id));
      toast('分组显示顺序已保存', 'success');
      await onRefreshAll();
    } catch (err) {
      setOrderedGroups(previous);
      toast(err instanceof Error ? err.message : '分组排序保存失败', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError('请输入分组名称');
      return;
    }

    setSaving(true);
    try {
      if (editingGroup) {
        await api.updateGroup(editingGroup.id, {
          name: form.name.trim(),
          slug: form.slug.trim() || undefined,
          description: form.description.trim(),
          icon: form.icon.trim(),
          viewMode: form.viewMode,
          visibility: form.visibility,
        });
        toast(`已更新分组「${form.name.trim()}」`, 'success');
      } else {
        await api.createGroup({
          name: form.name.trim(),
          slug: form.slug.trim() || undefined,
          description: form.description.trim() || undefined,
          icon: form.icon.trim() || undefined,
          viewMode: form.viewMode,
          visibility: form.visibility,
        });
        toast(`已新建分组「${form.name.trim()}」`, 'success');
      }
      setModalOpen(false);
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存分组失败';
      setFormError(msg);
      toast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleVisibility = async (group: GroupDTO) => {
    const nextVisibility: VisibilityMode =
      group.visibility === 'public' ? 'auth' : 'public';
    setTogglingVisibilityId(group.id);
    try {
      await api.updateGroup(group.id, { visibility: nextVisibility });
      toast(
        nextVisibility === 'auth'
          ? `分组「${group.name}」已设为仅登录可见（对外隐藏）`
          : `分组「${group.name}」已设为公开可见`,
        'success'
      );
      await onRefreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '切换分组可见性失败', 'error');
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteGroup(deleteTarget.id);
      toast(`已删除分组「${deleteTarget.name}」`, 'success');
      setDeleteTarget(null);
      await onRefreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除分组失败', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <FolderKanban className="h-4 w-4 text-indigo-400" />
          <span>
            共 <strong className="font-mono text-white">{orderedGroups.length}</strong>{' '}
            个分组 · 拖动左侧手柄可自由调整前台展示顺序
          </span>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-indigo-500 to-emerald-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 transition-all hover:brightness-110 active:scale-[0.98]"
        >
          <Plus className="h-4 w-4" />
          <span>新建分组</span>
        </button>
      </div>

      {/* Sortable Groups List */}
      {orderedGroups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0E1118]/60 px-6 py-16 text-center">
          <p className="text-sm font-medium text-slate-300">暂无分组</p>
          <p className="mt-1 text-xs text-slate-500">
            点击右上角「新建分组」创建您的第一个导航分区。
          </p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={(event) => void handleDragEnd(event)}
        >
          <SortableContext
            items={orderedGroups.map((g) => g.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-2.5">
              {orderedGroups.map((group, index) => (
                <SortableGroupRow
                  key={group.id}
                  group={group}
                  index={index}
                  togglingVisibility={togglingVisibilityId === group.id}
                  onToggleVisibility={(g) => void handleToggleVisibility(g)}
                  onEdit={openEditModal}
                  onDelete={setDeleteTarget}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {/* Create / Edit Group Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingGroup ? '编辑分组' : '新建分组'}
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => !saving && setModalOpen(false)}
          />

          <div className="relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#0E1118] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {editingGroup ? `编辑分组 · ${editingGroup.name}` : '新建导航分组'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  为每个分区独立定制前台视图布局与访问可见性
                </p>
              </div>
              <button
                type="button"
                onClick={() => !saving && setModalOpen(false)}
                aria-label="关闭弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 p-6">
              {/* Name & Slug */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="group-name"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    分组名称 <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="group-name"
                    type="text"
                    autoFocus
                    value={form.name}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="例如：核心基础设施"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="group-slug"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    分组标识 (Slug)
                  </label>
                  <input
                    id="group-slug"
                    type="text"
                    value={form.slug}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, slug: e.target.value }))
                    }
                    placeholder="留空自动生成，如 core-infra"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>
              </div>

              {/* Description & Icon */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="group-desc"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    分组简介
                  </label>
                  <input
                    id="group-desc"
                    type="text"
                    value={form.description}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="简短描述此分区的服务类型"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="group-icon"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    分组图标（可选）
                  </label>
                  <input
                    id="group-icon"
                    type="text"
                    value={form.icon}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, icon: e.target.value }))
                    }
                    placeholder="如 server / cloud / 图标 URL"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
                  />
                </div>
              </div>

              {/* Visual View Mode Selector */}
              <div>
                <label className="mb-2 block text-xs font-medium text-slate-300">
                  视图布局模式
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {VIEW_MODE_OPTIONS.map((opt) => {
                    const active = form.viewMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({ ...prev, viewMode: opt.value }))
                        }
                        className={`rounded-xl border p-3 text-left transition-all ${
                          active
                            ? 'border-indigo-500/60 bg-indigo-500/[0.11] ring-1 ring-indigo-500/30'
                            : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.16]'
                        }`}
                      >
                        <ViewModeWireframe mode={opt.value} active={active} />
                        <div className="mt-2.5 flex items-center justify-between">
                          <span className="text-xs font-semibold text-white">
                            {opt.label}
                          </span>
                          <span className="font-mono text-[10px] uppercase text-slate-400">
                            {opt.value}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {opt.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Visibility Selector */}
              <div>
                <label className="mb-2 block text-xs font-medium text-slate-300">
                  分组可见性
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {VISIBILITY_OPTIONS.map((opt) => {
                    const active = form.visibility === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({ ...prev, visibility: opt.value }))
                        }
                        className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                          active
                            ? 'border-emerald-500/50 bg-emerald-500/10 text-white'
                            : 'border-white/[0.08] bg-[#0B0E14] text-slate-300 hover:border-white/[0.16]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.07] pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={saving}
                  className="rounded-xl border border-white/[0.09] bg-white/[0.03] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-5 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20 hover:brightness-110 disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{editingGroup ? '保存分组更改' : '创建分组'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除分组"
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => !deleting && setDeleteTarget(null)}
          />

          <div className="relative z-10 w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0E1118] p-6 shadow-2xl">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-white">
                  确认删除分组「{deleteTarget.name}」？
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  该操作不可撤销。此分组当前包含{' '}
                  <strong className="font-mono text-rose-300">
                    {deleteTarget.links?.length ?? 0}
                  </strong>{' '}
                  个导航站点，删除分组将同时移除其关联站点记录。
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="rounded-xl border border-white/[0.09] bg-white/[0.03] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-500/20 hover:bg-rose-400 disabled:opacity-60"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>确认删除分组</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default GroupsManager;
