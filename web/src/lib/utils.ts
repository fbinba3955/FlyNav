import type { LinkDTO } from '../../../shared/types';

export type NetworkChannel = 'lan' | 'wan';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export interface ResolvedLinkResult {
  url: string;
  channel: NetworkChannel;
  hasDualUrl: boolean;
}

/**
 * Resolve the effective destination URL for a link given the active network mode ('lan' | 'wan').
 * Prefers the matching channel URL and gracefully falls back to the other if absent.
 */
export function resolveLinkUrl(
  link: Pick<LinkDTO, 'internalUrl' | 'externalUrl'>,
  networkMode: NetworkChannel,
): ResolvedLinkResult {
  const lan = (link.internalUrl || '').trim();
  const wan = (link.externalUrl || '').trim();
  const hasDualUrl = Boolean(lan && wan);

  if (networkMode === 'lan') {
    if (lan) {
      return { url: lan, channel: 'lan', hasDualUrl };
    }
    return { url: wan, channel: 'wan', hasDualUrl };
  }

  if (wan) {
    return { url: wan, channel: 'wan', hasDualUrl };
  }
  return { url: lan, channel: 'lan', hasDualUrl };
}

/**
 * Elegantly extract a compact hostname or IP:Port for display in Bento cards.
 */
export function extractHost(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname.replace(/^www\./i, '');
    return parsed.port ? `${host}:${parsed.port}` : host;
  } catch {
    return trimmed
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split('/')[0];
  }
}

/**
 * Format uptime seconds into a concise human-readable duration (e.g. "12d 4h", "3h 25m", "18m").
 */
export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const totalSec = Math.floor(seconds);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);

  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${Math.max(1, minutes)}m`;
}

/**
 * Format byte sizes into clean units (e.g. "14.2 GB", "512 MB").
 */
export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const k = 1024;
  const i = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(k)),
  );
  const value = bytes / Math.pow(k, i);
  const precision = i === 0 ? 0 : value >= 100 ? 0 : decimals;
  return `${value.toFixed(precision)} ${units[i]}`;
}

export interface HashColorStyle {
  from: string;
  to: string;
  text: string;
  border: string;
}

const MUTED_PALETTE: HashColorStyle[] = [
  { from: '#162832', to: '#0F1B24', text: '#6EE7B7', border: 'rgba(52, 211, 153, 0.24)' },
  { from: '#1C223B', to: '#121629', text: '#A5B4FC', border: 'rgba(129, 140, 248, 0.24)' },
  { from: '#172738', to: '#0F1A28', text: '#7DD3FC', border: 'rgba(56, 189, 248, 0.24)' },
  { from: '#281F36', to: '#191324', text: '#D8B4FE', border: 'rgba(192, 132, 252, 0.24)' },
  { from: '#2E241C', to: '#1E1712', text: '#FCD34D', border: 'rgba(251, 191, 36, 0.22)' },
  { from: '#311D28', to: '#1F121A', text: '#FDA4AF', border: 'rgba(251, 113, 133, 0.22)' },
  { from: '#182C2A', to: '#101E1D', text: '#5EEAD4', border: 'rgba(45, 212, 191, 0.24)' },
  { from: '#222633', to: '#151822', text: '#CBD5E1', border: 'rgba(148, 163, 184, 0.24)' },
];

/**
 * Deterministic low-saturation Obsidian studio gradient palette for icon-less services.
 */
export function hashColor(str: string): HashColorStyle {
  const input = str || 'FlyNav';
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % MUTED_PALETTE.length;
  return MUTED_PALETTE[index];
}

/**
 * Determine whether a hostname belongs to a private/LAN network.
 */
export function isPrivateHostname(hostname: string): boolean {
  const h = (hostname || '').toLowerCase().trim();
  if (!h) return false;
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === '[::1]' ||
    h.endsWith('.local') ||
    h.endsWith('.lan') ||
    h.endsWith('.home') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!ipv4Match) return false;
  const a = Number(ipv4Match[1]);
  const b = Number(ipv4Match[2]);
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale / CGNAT
  return false;
}
