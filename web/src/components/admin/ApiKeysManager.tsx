import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  BookOpen,
  Check,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ApiKeyDTO,
  ApiKeyScope,
  GroupDTO,
} from '../../../../shared/types';
import { api } from '../../lib/api';
import { useToast } from '../Toast';

export interface ApiKeysManagerProps {
  groups?: GroupDTO[];
}

type CurlTabId = 'create' | 'update' | 'delete' | 'sync';

const SCOPE_META: Array<{
  scope: ApiKeyScope;
  label: string;
  desc: string;
  badgeClass: string;
}> = [
  {
    scope: 'read',
    label: 'read · 读取',
    desc: '查询分组、站点列表与健康状态',
    badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  },
  {
    scope: 'write',
    label: 'write · 读写',
    desc: '通过 API 新增、修改、删除站点与分组',
    badgeClass: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
  },
  {
    scope: 'sync',
    label: 'sync · 声明式同步',
    desc: '按 Namespace 批量幂等同步配置',
    badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  {
    scope: 'admin',
    label: 'admin · 全部权限',
    desc: '拥有完整管理权限（含全局设置）',
    badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  },
];

const EXPIRY_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: '永不过期', value: null },
  { label: '30 天', value: 30 },
  { label: '90 天', value: 90 },
  { label: '365 天', value: 365 },
];

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getKeyStatus(key: ApiKeyDTO) {
  if (key.revokedAt) {
    return {
      label: '已吊销',
      className: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
      dot: 'bg-rose-400',
    };
  }
  if (key.expiresAt && new Date(key.expiresAt).getTime() < Date.now()) {
    return {
      label: '已过期',
      className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      dot: 'bg-amber-400',
    };
  }
  return {
    label: '启用中',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  };
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function ApiKeysManager({ groups = [] }: ApiKeysManagerProps) {
  const { toast } = useToast();

  const [keys, setKeys] = useState<ApiKeyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiKeyScope[]>(['read', 'write']);
  const [expiresInDays, setExpiresInDays] = useState<number | null>(null);

  // Newly created key reveal state
  const [newlyCreated, setNewlyCreated] = useState<{
    key: ApiKeyDTO;
    rawToken: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Row action states
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Code snippet tabs
  const [curlTab, setCurlTab] = useState<CurlTabId>('create');
  const [copiedCurl, setCopiedCurl] = useState(false);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.getApiKeys();
      setKeys(list);
    } catch (err) {
      toast(
        err instanceof Error ? err.message : '获取 API 密钥列表失败',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const toggleScope = (scope: ApiKeyScope) => {
    setScopes((prev) =>
      prev.includes(scope)
        ? prev.filter((s) => s !== scope)
        : [...prev, scope]
    );
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast('请输入 API Key 名称（例如：1Panel 同步）', 'info');
      return;
    }
    if (scopes.length === 0) {
      toast('请至少勾选一个权限范围 (Scope)', 'info');
      return;
    }

    setCreating(true);
    try {
      const rawResult = (await api.createApiKey({
        name: trimmedName,
        scopes,
        expiresInDays,
      })) as unknown as
        | { key: ApiKeyDTO; rawToken: string }
        | (ApiKeyDTO & { token?: string; rawToken?: string });

      const createdKey: ApiKeyDTO =
        'key' in rawResult && rawResult.key
          ? rawResult.key
          : (rawResult as ApiKeyDTO);
      const rawToken =
        'rawToken' in rawResult && typeof rawResult.rawToken === 'string'
          ? rawResult.rawToken
          : 'token' in rawResult && typeof rawResult.token === 'string'
            ? rawResult.token
            : '';

      setNewlyCreated({ key: createdKey, rawToken });
      setKeys((prev) => [createdKey, ...prev]);
      setName('');
      setCopiedToken(false);
      toast(`已签发 API Key「${createdKey.name}」`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '生成 API Key 失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyToken = async () => {
    if (!newlyCreated) return;
    const ok = await copyToClipboard(newlyCreated.rawToken);
    if (ok) {
      setCopiedToken(true);
      toast('完整 API Key 已复制到剪贴板', 'success');
      window.setTimeout(() => setCopiedToken(false), 2500);
    } else {
      toast('复制失败，请手动选中复制', 'error');
    }
  };

  const handleRevoke = async (item: ApiKeyDTO) => {
    setRevokingId(item.id);
    try {
      await api.revokeApiKey(item.id);
      setKeys((prev) =>
        prev.map((k) =>
          k.id === item.id ? { ...k, revokedAt: new Date().toISOString() } : k
        )
      );
      toast(`已吊销密钥「${item.name}」`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '吊销失败', 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const handleDelete = async (item: ApiKeyDTO) => {
    setDeletingId(item.id);
    try {
      await api.deleteApiKey(item.id);
      setKeys((prev) => prev.filter((k) => k.id !== item.id));
      setConfirmDeleteId(null);
      if (newlyCreated?.key.id === item.id) {
        setNewlyCreated(null);
      }
      toast(`已删除密钥「${item.name}」`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const tokenForExample = newlyCreated?.rawToken ?? 'fnk_live_YOUR_API_KEY';
  const sampleGroupId = groups[0]?.id ?? 'GROUP_ID';
  const sampleLinkId = groups[0]?.links?.[0]?.id ?? 'LINK_ID';

  const curlSnippets = useMemo<
    Record<CurlTabId, { label: string; method: string; path: string; code: string }>
  >(
    () => ({
      create: {
        label: '新增网址',
        method: 'POST',
        path: '/api/v1/links',
        code: `curl -X POST "${origin}/api/v1/links" \\
  -H "Authorization: Bearer ${tokenForExample}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "groupId": "${sampleGroupId}",
    "title": "GitHub",
    "description": "代码托管与协作平台",
    "externalUrl": "https://github.com",
    "internalUrl": "",
    "cardSize": "1x1",
    "healthEnabled": true,
    "autoFetchMeta": true
  }'`,
      },
      update: {
        label: '修改网址',
        method: 'PATCH',
        path: '/api/v1/links/:id',
        code: `curl -X PATCH "${origin}/api/v1/links/${sampleLinkId}" \\
  -H "Authorization: Bearer ${tokenForExample}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "1Panel 控制台",
    "description": "服务器运维与容器管理",
    "cardSize": "2x1",
    "tags": ["运维", "Docker"]
  }'`,
      },
      delete: {
        label: '删除网址',
        method: 'DELETE',
        path: '/api/v1/links/:id',
        code: `curl -X DELETE "${origin}/api/v1/links/${sampleLinkId}" \\
  -H "Authorization: Bearer ${tokenForExample}"`,
      },
      sync: {
        label: '声明式同步',
        method: 'PUT',
        path: '/api/v1/sync',
        code: `curl -X PUT "${origin}/api/v1/sync" \\
  -H "Authorization: Bearer ${tokenForExample}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "namespace": "1panel",
    "mode": "replace_namespace",
    "groups": [
      {
        "externalId": "infra",
        "slug": "auto-services",
        "name": "自动化服务",
        "viewMode": "bento",
        "visibility": "public"
      }
    ],
    "links": [
      {
        "externalId": "grafana",
        "groupExternalId": "infra",
        "title": "Grafana 监控",
        "internalUrl": "http://192.168.1.10:3000",
        "externalUrl": "https://grafana.example.com",
        "cardSize": "2x1",
        "healthEnabled": true
      }
    ]
  }'`,
      },
    }),
    [origin, tokenForExample, sampleGroupId, sampleLinkId]
  );

  const activeSnippet = curlSnippets[curlTab];

  const handleCopyCurl = async () => {
    const ok = await copyToClipboard(activeSnippet.code);
    if (ok) {
      setCopiedCurl(true);
      toast('cURL 请求命令已复制到剪贴板', 'success');
      window.setTimeout(() => setCopiedCurl(false), 2000);
    } else {
      toast('复制失败，请手动复制', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* One-Time Plaintext Key Reveal Banner */}
      {newlyCreated && (
        <div
          role="status"
          className="relative overflow-hidden rounded-2xl border border-emerald-400/45 bg-gradient-to-br from-emerald-500/15 via-[#0E1617] to-indigo-500/10 p-5 shadow-xl shadow-emerald-500/10"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30">
                <ShieldAlert className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    新 API Key「{newlyCreated.key.name}」已签发
                  </h3>
                  <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                    仅展示一次
                  </span>
                </div>
                <p className="mt-1 text-xs text-emerald-200/85">
                  出于安全仅展示一次，请妥善保存。关闭或刷新页面后系统将不再展示明文密钥。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNewlyCreated(null)}
              aria-label="关闭提示横幅"
              className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="xterm-preserve-dark flex-1 overflow-x-auto rounded-xl border border-emerald-400/30 bg-[#07090D] px-3.5 py-2.5 font-mono text-xs text-emerald-300 select-all">
              {newlyCreated.rawToken}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyToken()}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-400 active:scale-[0.98]"
            >
              {copiedToken ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>已复制密钥</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>一键复制</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Create API Key Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1118] p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">创建新的 API Key</h2>
              <p className="text-xs text-slate-400">
                为 1Panel、Docker 钩子、CI/CD 或个人脚本分配最小权限访问令牌
              </p>
            </div>
          </div>

          <a
            href="/docs"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-all hover:border-indigo-400/60 hover:bg-indigo-500/20"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Scalar 交互式 OpenAPI 文档 (/docs)</span>
            <ExternalLink className="h-3 w-3 opacity-75" />
          </a>
        </div>

        <form onSubmit={handleCreateKey} className="space-y-5">
          {/* Name & Expiry */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="apikey-name"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                密钥名称 <span className="text-rose-400">*</span>
              </label>
              <input
                id="apikey-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：1Panel 自动同步、个人 CLI 脚本"
                className="w-full rounded-xl border border-white/[0.09] bg-[#090B10] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-all focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                有效期设置
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {EXPIRY_OPTIONS.map((opt) => {
                  const active = expiresInDays === opt.value;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setExpiresInDays(opt.value)}
                      className={`rounded-xl border px-2 py-2.5 text-xs font-medium transition-all ${
                        active
                          ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                          : 'border-white/[0.08] bg-[#090B10] text-slate-400 hover:border-white/[0.16] hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Scopes Selection */}
          <div>
            <label className="mb-2 block text-xs font-medium text-slate-300">
              权限范围 (Scopes)
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {SCOPE_META.map((item) => {
                const checked = scopes.includes(item.scope);
                return (
                  <button
                    key={item.scope}
                    type="button"
                    onClick={() => toggleScope(item.scope)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition-all ${
                      checked
                        ? 'border-indigo-500/55 bg-indigo-500/[0.1] ring-1 ring-indigo-500/25'
                        : 'border-white/[0.08] bg-[#090B10] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        {item.label}
                      </span>
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border text-[10px] ${
                          checked
                            ? 'border-indigo-400 bg-indigo-500 text-white'
                            : 'border-white/20 bg-transparent'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {item.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-indigo-500 to-emerald-500 px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span>{creating ? '正在生成...' : '生成 API Key'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Existing Keys List */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1118] p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">已有 API 密钥</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              共 {keys.length} 个密钥 · 支持随时吊销或永久删除
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadKeys()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
            <span>正在加载密钥列表...</span>
          </div>
        ) : keys.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.09] px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-300">尚未签发任何 API Key</p>
            <p className="mt-1 text-xs text-slate-500">
              在上方填写名称并勾选权限后点击「生成 API Key」，即可通过接口读写导航数据。
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {keys.map((item) => {
              const status = getKeyStatus(item);
              const isConfirming = confirmDeleteId === item.id;
              const isDeleting = deletingId === item.id;
              const isRevoking = revokingId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-[#0B0E14] px-4 py-3.5 transition-colors hover:border-white/[0.13] md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">
                        {item.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${status.className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
                        {status.label}
                      </span>
                      <code className="rounded-md border border-white/[0.07] bg-[#090B10] px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {item.tokenPrefix}••••••••
                      </code>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.scopes.map((sc) => {
                        const meta = SCOPE_META.find((m) => m.scope === sc);
                        return (
                          <span
                            key={sc}
                            className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                              meta?.badgeClass ??
                              'border-white/10 bg-white/5 text-slate-300'
                            }`}
                          >
                            {sc}
                          </span>
                        );
                      })}
                      <span className="ml-1 inline-flex items-center gap-1 text-[11px] text-slate-500">
                        <Clock className="h-3 w-3" />
                        <span>
                          最近使用：
                          {item.lastUsedAt ? formatDateTime(item.lastUsedAt) : '从未调用'}
                        </span>
                      </span>
                      {item.expiresAt && (
                        <span className="text-[11px] text-slate-500">
                          · 到期：{formatDateTime(item.expiresAt)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-2">
                    {!item.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(item)}
                        disabled={isRevoking}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-2.5 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        {isRevoking ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Ban className="h-3.5 w-3.5" />
                        )}
                        <span>吊销</span>
                      </button>
                    )}

                    {isConfirming ? (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => void handleDelete(item)}
                          disabled={isDeleting}
                          className="font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-50"
                        >
                          {isDeleting ? '删除中...' : '确认删除'}
                        </button>
                        <span className="text-rose-500/40">|</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={isDeleting}
                          className="text-slate-400 hover:text-white"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2.5 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>删除</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Built-in Developer API Quick Reference & One-Click cURL Copy */}
      <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0E1118]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
              <Terminal className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-white">
                  开放 API 速查与一键复制
                </h2>
                {newlyCreated && (
                  <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    已自动填入刚生成的密钥
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                标准 RESTful OpenAPI v1 · 自动带入当前站点域名{' '}
                <span className="font-mono text-slate-300">{origin}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyCurl()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 transition-all hover:border-indigo-500/45 hover:bg-indigo-500/15 hover:text-white"
          >
            {copiedCurl ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">已复制 cURL</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>复制 cURL</span>
              </>
            )}
          </button>
        </div>

        {/* 4 Switchable Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.06] bg-[#0A0D13] px-5 py-2.5 sm:px-6">
          {(
            [
              { id: 'create', method: 'POST', label: '新增网址' },
              { id: 'update', method: 'PATCH', label: '修改网址' },
              { id: 'delete', method: 'DELETE', label: '删除网址' },
              { id: 'sync', method: 'PUT', label: '声明式同步' },
            ] as const
          ).map((tab) => {
            const active = curlTab === tab.id;
            const methodColor =
              tab.method === 'POST'
                ? 'text-emerald-400'
                : tab.method === 'PATCH'
                  ? 'text-amber-400'
                  : tab.method === 'DELETE'
                    ? 'text-rose-400'
                    : 'text-indigo-400';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setCurlTab(tab.id);
                  setCopiedCurl(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? 'border-indigo-500/45 bg-indigo-500/15 text-white'
                    : 'border-transparent bg-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                <span className={`font-mono text-[10px] font-bold ${methodColor}`}>
                  {tab.method}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Code Viewer */}
        <div className="bg-[#07090E] p-5 sm:p-6">
          <div className="mb-2.5 flex items-center justify-between text-[11px] text-slate-500">
            <span className="font-mono">
              {activeSnippet.method} {activeSnippet.path}
            </span>
            <span>Bearer Auth</span>
          </div>
          <pre className="xterm-preserve-dark overflow-x-auto rounded-xl border border-white/[0.07] bg-[#0B0E15] p-4 font-mono text-xs leading-relaxed text-slate-200">
            <code>{activeSnippet.code}</code>
          </pre>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              需要在线发送测试请求或查看全部 Schema 定义？
            </span>
            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-medium text-indigo-300 transition-colors hover:text-indigo-200"
            >
              <span>立即打开 Scalar 交互式文档 (/docs)</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}

export default ApiKeysManager;
