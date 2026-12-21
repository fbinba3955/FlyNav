import React, { useEffect, useState } from 'react';
import {
  Activity,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Server,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import type { ServerAuthType, ServerNodeDTO } from '../../../../shared/types';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { useToast } from '../Toast';

export interface ServerModalProps {
  open: boolean;
  editing: ServerNodeDTO | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const PRESET_REGIONS = ['LAN', '上海', '杭州', '东京', '新加坡'] as const;

interface ServerFormState {
  name: string;
  host: string;
  port: string;
  username: string;
  region: string;
  authType: ServerAuthType;
  secret: string;
  passphrase: string;
  tagsText: string;
  monitorEnabled: boolean;
}

function createInitialForm(editing: ServerNodeDTO | null): ServerFormState {
  if (editing) {
    return {
      name: editing.name,
      host: editing.host,
      port: String(editing.port || 22),
      username: editing.username || 'root',
      region: editing.region || 'LAN',
      authType: editing.authType || 'privateKey',
      secret: '',
      passphrase: '',
      tagsText: (editing.tags || []).join(', '),
      monitorEnabled: editing.monitorEnabled,
    };
  }
  return {
    name: '',
    host: '',
    port: '22',
    username: 'root',
    region: 'LAN',
    authType: 'privateKey',
    secret: '',
    passphrase: '',
    tagsText: '',
    monitorEnabled: true,
  };
}

function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,，\s]+/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result.slice(0, 12);
}

export const ServerModal: React.FC<ServerModalProps> = ({
  open,
  editing,
  onClose,
  onSaved,
}) => {
  const toast = useToast();
  const [form, setForm] = useState<ServerFormState>(() =>
    createInitialForm(editing),
  );
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(createInitialForm(editing));
      setShowPassword(false);
      setShowPassphrase(false);
      setErrorText(null);
    }
  }, [open, editing]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const isEdit = Boolean(editing);
  const authTypeChanged = Boolean(editing && editing.authType !== form.authType);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);

    const name = form.name.trim();
    const host = form.host.trim();
    const username = form.username.trim();
    const portNum = Number(form.port.trim());
    const region = form.region.trim() || 'LAN';
    const trimmedSecret = form.secret.trim();
    const trimmedPassphrase = form.passphrase.trim();

    if (!name) {
      setErrorText('请输入节点名称，例如「飞牛 NAS」或「阿里云 200M」');
      return;
    }
    if (!host) {
      setErrorText('请输入主机 IP 地址或域名');
      return;
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setErrorText('SSH 端口需为 1 - 65535 之间的整数');
      return;
    }
    if (!username) {
      setErrorText('请输入 SSH 登录用户名');
      return;
    }
    if (!isEdit && !trimmedSecret) {
      setErrorText(
        form.authType === 'privateKey'
          ? '请粘贴 SSH 私钥内容'
          : '请输入 SSH 登录密码',
      );
      return;
    }
    if (isEdit && authTypeChanged && !trimmedSecret) {
      setErrorText('切换认证方式后，请填写对应的新私钥或新密码');
      return;
    }

    const tags = parseTags(form.tagsText);

    setSubmitting(true);
    try {
      if (editing) {
        const updatePayload: {
          name: string;
          host: string;
          port: number;
          username: string;
          region: string;
          authType: ServerAuthType;
          tags: string[];
          monitorEnabled: boolean;
          secret?: string;
          passphrase?: string;
        } = {
          name,
          host,
          port: portNum,
          username,
          region,
          authType: form.authType,
          tags,
          monitorEnabled: form.monitorEnabled,
        };
        if (trimmedSecret) {
          updatePayload.secret = trimmedSecret;
        }
        if (form.authType === 'privateKey' && trimmedPassphrase) {
          updatePayload.passphrase = trimmedPassphrase;
        }

        await api.updateServer(editing.id, updatePayload);
        toast.success(`已更新节点「${name}」`);
      } else {
        await api.createServer({
          name,
          host,
          port: portNum,
          username,
          region,
          authType: form.authType,
          secret: trimmedSecret,
          ...(form.authType === 'privateKey' && trimmedPassphrase
            ? { passphrase: trimmedPassphrase }
            : {}),
          tags,
          monitorEnabled: form.monitorEnabled,
        });
        toast.success(`已添加受管服务器「${name}」`);
      }

      await onSaved();
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '保存服务器配置失败，请重试';
      setErrorText(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-modal-title"
        className="animate-flynav-modal bento-card flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/[0.11] shadow-[0_24px_80px_-16px_rgba(0,0,0,0.92)]"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-indigo-400/25 bg-gradient-to-br from-indigo-500/20 to-emerald-500/15 shadow-inner">
              <Server className="h-5 w-5 text-indigo-300" />
            </div>
            <div>
              <h2
                id="server-modal-title"
                className="text-base font-semibold tracking-tight text-white"
              >
                {isEdit ? `编辑服务器 · ${editing?.name}` : '添加受管 SSH 服务器'}
              </h2>
              <p className="text-xs text-slate-400">
                配置 SSH 连接参数，即可启用实时遥测、Web SSH 终端与多节点批量运维
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭弹窗"
            className="rounded-xl border border-white/[0.06] bg-white/[0.03] p-2 text-slate-400 transition-colors hover:border-white/[0.14] hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {errorText && (
              <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs leading-relaxed text-rose-200">
                {errorText}
              </div>
            )}

            {/* Row 1: Node Name & Host */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  节点名称 <span className="text-rose-400">*</span>
                </span>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="例如：飞牛 NAS、阿里云 200M"
                  autoFocus
                  className="bento-inset w-full rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  主机地址（IP 或域名） <span className="text-rose-400">*</span>
                </span>
                <input
                  type="text"
                  value={form.host}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, host: e.target.value }))
                  }
                  placeholder="192.168.1.10 或 node.example.com"
                  className="bento-inset w-full rounded-xl px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>
            </div>

            {/* Row 2: SSH Username & Port */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  SSH 用户名 <span className="text-rose-400">*</span>
                </span>
                <input
                  type="text"
                  value={form.username}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, username: e.target.value }))
                  }
                  placeholder="root"
                  className="bento-inset w-full rounded-xl px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  SSH 端口 <span className="text-rose-400">*</span>
                </span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, port: e.target.value }))
                  }
                  placeholder="22"
                  className="bento-inset w-full rounded-xl px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 tabular-nums outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>
            </div>

            {/* Row 3: Region / Network Tag with Quick Presets */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <MapPin className="h-3.5 w-3.5 text-indigo-400" />
                  地区 / 网络标签
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {PRESET_REGIONS.map((preset) => {
                    const active = form.region === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({ ...prev, region: preset }))
                        }
                        className={cn(
                          'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-all',
                          active
                            ? preset === 'LAN'
                              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                              : 'border-indigo-400/40 bg-indigo-500/15 text-indigo-200'
                            : 'border-white/[0.07] bg-white/[0.025] text-slate-400 hover:border-white/[0.15] hover:text-slate-200',
                        )}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>
              <input
                type="text"
                value={form.region}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, region: e.target.value }))
                }
                placeholder="可点击上方快捷标签，或自定义如 香港 / 硅谷 / Tailscale"
                className="bento-inset w-full rounded-xl px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            {/* Row 4: Auth Type Segmented Control */}
            <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300">
                  SSH 认证方式
                </span>
                {isEdit && editing?.hasSecret && !authTypeChanged && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    <ShieldCheck className="h-3 w-3" />
                    已加密存库凭证（留空保持不变）
                  </span>
                )}
              </div>

              <div className="bento-inset grid grid-cols-2 gap-1.5 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      authType: 'privateKey',
                      secret: '',
                    }))
                  }
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-all',
                    form.authType === 'privateKey'
                      ? 'border border-emerald-400/30 bg-emerald-500/15 text-emerald-200 shadow-sm'
                      : 'border border-transparent text-slate-400 hover:text-slate-200',
                  )}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>SSH 私钥（推荐）</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      authType: 'password',
                      secret: '',
                      passphrase: '',
                    }))
                  }
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-all',
                    form.authType === 'password'
                      ? 'border border-indigo-400/30 bg-indigo-500/15 text-indigo-200 shadow-sm'
                      : 'border border-transparent text-slate-400 hover:text-slate-200',
                  )}
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>SSH 密码</span>
                </button>
              </div>

              {form.authType === 'privateKey' ? (
                <div className="space-y-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">
                      SSH 私钥内容（PEM / OpenSSH 格式）
                      {(!isEdit || authTypeChanged) && (
                        <span className="ml-1 text-rose-400">*</span>
                      )}
                    </span>
                    <textarea
                      rows={5}
                      value={form.secret}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, secret: e.target.value }))
                      }
                      spellCheck={false}
                      placeholder={
                        isEdit && !authTypeChanged
                          ? '留空表示保持原有加密私钥不变；如需轮换密钥，请直接粘贴完整新私钥'
                          : '-----BEGIN OPENSSH PRIVATE KEY-----\n...\n-----END OPENSSH PRIVATE KEY-----'
                      }
                      className="bento-inset w-full resize-y rounded-xl px-3.5 py-2.5 font-mono text-xs leading-relaxed text-emerald-100 placeholder-slate-500 outline-none transition-colors focus:border-emerald-400/45 focus:ring-2 focus:ring-emerald-500/15"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-400">
                      私钥密码短语（Passphrase，可选）
                    </span>
                    <div className="relative">
                      <input
                        type={showPassphrase ? 'text' : 'password'}
                        value={form.passphrase}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            passphrase: e.target.value,
                          }))
                        }
                        autoComplete="new-password"
                        placeholder={
                          isEdit && !authTypeChanged
                            ? '若私钥无密码或保持不变请留空'
                            : '若私钥未设置保护密码请留空'
                        }
                        className="bento-inset w-full rounded-xl py-2.5 pr-10 pl-3.5 font-mono text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassphrase((v) => !v)}
                        aria-label={showPassphrase ? '隐藏密码短语' : '显示密码短语'}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition-colors hover:text-slate-200"
                      >
                        {showPassphrase ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </label>
                </div>
              ) : (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">
                    SSH 登录密码
                    {(!isEdit || authTypeChanged) && (
                      <span className="ml-1 text-rose-400">*</span>
                    )}
                  </span>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={form.secret}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, secret: e.target.value }))
                      }
                      autoComplete="new-password"
                      placeholder={
                        isEdit && !authTypeChanged
                          ? '留空表示保持原有加密密码不变'
                          : '输入 SSH 登录密码'
                      }
                      className="bento-inset w-full rounded-xl py-2.5 pr-10 pl-3.5 font-mono text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition-colors hover:text-slate-200"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </label>
              )}
            </div>

            {/* Row 5: Tags & Monitor Toggle */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <Tag className="h-3.5 w-3.5 text-slate-400" />
                  节点标签（逗号分隔）
                </span>
                <input
                  type="text"
                  value={form.tagsText}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, tagsText: e.target.value }))
                  }
                  placeholder="例如：nas, docker, 生产"
                  className="bento-inset w-full rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-indigo-400/50 focus:ring-2 focus:ring-indigo-500/20"
                />
              </label>

              <div className="flex items-center justify-between rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                <div className="min-w-0 pr-3">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    <Activity className="h-3.5 w-3.5 text-emerald-400" />
                    <span>开启定时监控</span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                    定时通过 SSH 采集 CPU、内存、磁盘与 Docker 状态
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.monitorEnabled}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      monitorEnabled: !prev.monitorEnabled,
                    }))
                  }
                  className={cn(
                    'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors',
                    form.monitorEnabled
                      ? 'border-emerald-400/40 bg-emerald-500/35'
                      : 'border-white/[0.12] bg-slate-800/80',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-4 w-4 rounded-full shadow-sm transition-transform',
                      form.monitorEnabled
                        ? 'translate-x-5 bg-emerald-300'
                        : 'translate-x-1 bg-slate-400',
                    )}
                  />
                </button>
              </div>
            </div>

            {/* Security Notice Banner */}
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-400/22 bg-emerald-500/[0.07] px-4 py-3 text-xs leading-relaxed text-emerald-200/95">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                所有 SSH 私钥与密码均在服务端使用{' '}
                <strong className="font-semibold text-emerald-300">
                  AES-256-GCM
                </strong>{' '}
                加密存库，绝不以明文返回前端，且仅管理员登录后可用
              </span>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.07] bg-white/[0.015] px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/[0.16] hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/35 bg-gradient-to-r from-indigo-500/85 to-emerald-500/75 px-5 py-2 text-xs font-semibold text-white shadow-[0_8px_24px_-8px_rgba(99,102,241,0.7)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEdit ? '保存节点配置' : '加密保存并添加'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ServerModal;
