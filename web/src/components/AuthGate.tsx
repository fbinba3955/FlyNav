import React, { useState } from 'react';
import {
  ArrowLeft,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
} from 'lucide-react';
import type { AuthStatusDTO } from '../../../shared/types';
import { api } from '../lib/api';
import { AppearancePopover } from './AppearancePopover';
import { useToast } from './Toast';

export interface AuthGateProps {
  auth: AuthStatusDTO;
  onAuthSuccess: () => Promise<void>;
  onBackHome: () => void;
}

function FlyNavLogo() {
  return (
    <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#111520] shadow-lg shadow-indigo-500/10">
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <defs>
          <linearGradient id="flynav-auth-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34D399" />
            <stop offset="100%" stopColor="#818CF8" />
          </linearGradient>
        </defs>
        <path
          d="M16 4l11 9-11 15L5 13l11-9z"
          fill="url(#flynav-auth-grad)"
          fillOpacity="0.22"
          stroke="url(#flynav-auth-grad)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function AuthGate({ auth, onAuthSuccess, onBackHome }: AuthGateProps) {
  const { toast } = useToast();
  const isSetup = !auth.initialized;

  const [username, setUsername] = useState(isSetup ? 'admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setErrorMsg('请输入管理员用户名');
      return;
    }

    if (isSetup) {
      if (trimmedUsername.length < 2) {
        setErrorMsg('管理员用户名至少需要 2 个字符');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('密码长度至少需要 6 位');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('两次输入的密码不一致');
        return;
      }
    } else if (!password) {
      setErrorMsg('请输入登录密码');
      return;
    }

    setSubmitting(true);
    try {
      if (isSetup) {
        await api.setupAdmin(trimmedUsername, password);
        toast('管理员账户创建成功，欢迎进入 FlyNav Studio', 'success');
      } else {
        await api.login(trimmedUsername, password);
        toast('欢迎回来，已进入管理后台', 'success');
      }
      await onAuthSuccess();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isSetup
            ? '初始化失败，请检查输入并重试'
            : '登录失败，请检查用户名或密码';
      setErrorMsg(msg);
      toast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="obsidian-canvas relative z-10 flex min-h-screen flex-col overflow-x-clip text-slate-100">
      {/* Ambient background glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute -top-40 left-1/2 h-[460px] w-[720px] -translate-x-1/2 rounded-full bg-gradient-to-r from-emerald-500/15 via-indigo-500/15 to-violet-500/10 blur-3xl" />
        <div className="absolute bottom-[-180px] right-[-120px] h-[360px] w-[360px] rounded-full bg-indigo-500/10 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.9) 1px, transparent 0)',
            backgroundSize: '28px 28px',
          }}
        />
      </div>

      {/* Top Navigation Bar */}
      <header className="relative z-20 flex items-center justify-between px-6 py-5 sm:px-10">
        <button
          type="button"
          onClick={onBackHome}
          className="group inline-flex items-center gap-3 text-left transition-opacity hover:opacity-90"
        >
          <FlyNavLogo />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-white">
                FlyNav
              </span>
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                Studio
              </span>
            </div>
            <p className="text-xs text-slate-500">Bento 私有导航与开放控制台</p>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <AppearancePopover compact />
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-300 transition-all hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回导航首页</span>
          </button>
        </div>
      </header>

      {/* Main Centered Auth Card */}
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 sm:px-6">
        <div className="w-full max-w-[440px]">
          <div className="relative overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0E1118]/90 p-7 shadow-[0_24px_80px_-20px_rgba(0,0,0,0.85)] backdrop-blur-xl sm:p-8">
            {/* Subtle top hairline gradient */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/50 to-indigo-400/50"
            />

            {/* Badge & Header */}
            <div className="mb-6">
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 text-[11px] font-medium tracking-wide text-slate-300">
                {isSetup ? (
                  <>
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    <span className="text-emerald-300">初次初始化向导</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
                    <span className="text-indigo-300">管理员身份验证</span>
                  </>
                )}
              </div>

              <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                {isSetup ? '欢迎使用 FlyNav · 创建管理员账户' : '登录 FlyNav 管理后台'}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                {isSetup
                  ? '设置您的首个管理员凭证，即可解锁可视化导航编排、智能网址解析与开放 API 控制台。'
                  : '输入管理员账号与密码，管理导航站点、分组布局与开放 API 密钥。'}
              </p>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="auth-username"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  管理员用户名
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="auth-username"
                    type="text"
                    autoComplete="username"
                    autoFocus
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10]/80 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder-slate-500 outline-none transition-all focus:border-indigo-500/60 focus:bg-[#090B10] focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-slate-300"
                  >
                    {isSetup ? '设置密码' : '密码'}
                  </label>
                  {isSetup && (
                    <span
                      className={`text-[11px] tabular-nums ${
                        password.length >= 6 ? 'text-emerald-400' : 'text-slate-500'
                      }`}
                    >
                      {password.length >= 6 ? '长度已满足要求' : '至少 6 位字符'}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={isSetup ? '请输入至少 6 位安全密码' : '请输入管理员密码'}
                    className="w-full rounded-xl border border-white/[0.09] bg-[#090B10]/80 py-2.5 pl-10 pr-10 text-sm text-white placeholder-slate-500 outline-none transition-all focus:border-indigo-500/60 focus:bg-[#090B10] focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 transition-colors hover:text-slate-300"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {isSetup && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    确认密码
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      id="auth-confirm-password"
                      type={showConfirm ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="请再次输入密码以确认"
                      className="w-full rounded-xl border border-white/[0.09] bg-[#090B10]/80 py-2.5 pl-10 pr-10 text-sm text-white placeholder-slate-500 outline-none transition-all focus:border-indigo-500/60 focus:bg-[#090B10] focus:ring-2 focus:ring-indigo-500/20"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={showConfirm ? '隐藏确认密码' : '显示确认密码'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 transition-colors hover:text-slate-300"
                    >
                      {showConfirm ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
                >
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-indigo-500 to-emerald-500 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/20 transition-all hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{isSetup ? '正在初始化账户...' : '正在验证身份...'}</span>
                  </>
                ) : isSetup ? (
                  <>
                    <UserPlus className="h-4 w-4" />
                    <span>创建管理员并进入后台</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>登录管理后台</span>
                  </>
                )}
              </button>
            </form>

            {/* Footer Callout */}
            {isSetup ? (
              <div className="mt-6 flex items-start gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-3.5">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <Database className="h-3.5 w-3.5" />
                </div>
                <p className="text-xs leading-relaxed text-emerald-200/90">
                  创建管理员后即可添加站点、导入 Sun-Panel 备份并签发 API Key
                </p>
              </div>
            ) : (
              <div className="mt-6 flex items-center justify-between border-t border-white/[0.07] pt-4 text-xs text-slate-500">
                <span>私有部署 · 本地 SQLite 持久化</span>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="font-medium text-slate-300 transition-colors hover:text-white"
                >
                  返回导航首页
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default AuthGate;
