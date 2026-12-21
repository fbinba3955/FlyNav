import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import type { FetchMetaResultDTO } from '../../../shared/types.js';
import { ICONS_DIR } from '../db/index.js';

const CHROME_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_ICON_BYTES = 512 * 1024;
const MAX_HTML_BYTES = 1024 * 1024;

interface KnownSiteFallback {
  title: string;
  description: string;
}

const KNOWN_DOMAINS: Record<string, KnownSiteFallback> = {
  'github.com': { title: 'GitHub', description: '代码托管与开源协作平台' },
  'google.com': { title: 'Google', description: 'Google 搜索引擎' },
  'www.google.com': { title: 'Google', description: 'Google 搜索引擎' },
  'baidu.com': { title: '百度', description: '百度搜索引擎' },
  'www.baidu.com': { title: '百度', description: '百度搜索引擎' },
  'chatgpt.com': { title: 'ChatGPT', description: 'OpenAI 智能对话助手' },
  'claude.ai': { title: 'Claude', description: 'Anthropic AI 编程与写作助手' },
  'cursor.com': { title: 'Cursor', description: 'AI 原生代码编辑器' },
  'www.cursor.com': { title: 'Cursor', description: 'AI 原生代码编辑器' },
  'gemini.google.com': { title: 'Gemini', description: 'Google 多模态 AI 助手' },
  'deepseek.com': { title: 'DeepSeek', description: '深度求索大模型助手' },
  'chat.deepseek.com': { title: 'DeepSeek', description: '深度求索智能对话' },
  'cloudflare.com': { title: 'Cloudflare', description: '全球 CDN 与边缘网络平台' },
  'dash.cloudflare.com': { title: 'Cloudflare', description: 'Cloudflare 控制台' },
  'vercel.com': { title: 'Vercel', description: '前端云托管与部署平台' },
  'x.com': { title: 'X', description: '实时资讯与社交网络' },
  'youtube.com': { title: 'YouTube', description: '视频分享与流媒体平台' },
  'www.youtube.com': { title: 'YouTube', description: '视频分享与流媒体平台' },
  'bilibili.com': { title: '哔哩哔哩', description: '视频弹幕与学习社区' },
  'www.bilibili.com': { title: '哔哩哔哩', description: '视频弹幕与学习社区' },
  'notion.so': { title: 'Notion', description: '一体化知识库与协作文档' },
  'www.notion.so': { title: 'Notion', description: '一体化知识库与协作文档' },
  'figma.com': { title: 'Figma', description: '在线协作界面设计工具' },
  'www.figma.com': { title: 'Figma', description: '在线协作界面设计工具' },
  'huggingface.co': { title: 'Hugging Face', description: '开源 AI 模型与数据集社区' },
  'hub.docker.com': { title: 'Docker Hub', description: 'Docker 容器镜像仓库' },
  'npmjs.com': { title: 'npm', description: 'JavaScript 包管理与注册中心' },
  'www.npmjs.com': { title: 'npm', description: 'JavaScript 包管理与注册中心' },
  'tailscale.com': { title: 'Tailscale', description: '零配置 WireGuard 组网平台' },
  'mail.google.com': { title: 'Gmail', description: 'Google 电子邮箱' },
  'translate.google.com': { title: 'Google 翻译', description: '多语言在线翻译工具' },
};

const KNOWN_PORTS: Record<string, KnownSiteFallback> = {
  '8096': { title: 'Emby', description: '自托管个人影音媒体服务器' },
  '8920': { title: 'Emby HTTPS', description: '自托管加密影音媒体服务' },
  '5666': { title: '飞牛 NAS', description: '飞牛 fnOS 私有云控制台' },
  '5667': { title: '飞牛 NAS', description: '飞牛 fnOS 私有云控制台' },
  '3000': { title: 'Web 服务', description: '本地 / 自托管 Web 应用' },
  '3001': { title: 'Uptime Kuma', description: '自托管服务状态监控面板' },
  '5244': { title: 'AList', description: '多网盘聚合文件列表服务' },
  '8080': { title: 'Web 控制台', description: '自托管 Web 服务管理面板' },
  '8123': { title: 'Home Assistant', description: '开源智能家居控制中枢' },
  '9000': { title: 'Portainer', description: 'Docker 容器可视化管理平台' },
  '9443': { title: 'Portainer', description: 'Docker 容器可视化管理平台' },
  '5000': { title: 'Synology DSM', description: '群晖 NAS 管理系统' },
  '5001': { title: 'Synology DSM', description: '群晖 NAS 管理系统' },
  '8006': { title: 'Proxmox VE', description: '虚拟化与容器管理平台' },
  '32400': { title: 'Plex', description: '个人流媒体影音服务器' },
  '81': { title: 'Nginx Proxy Manager', description: '反向代理与 SSL 证书管理' },
  '19999': { title: '管理面板', description: '自托管系统监控 / 导航面板' },
};

export function isInternalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.home') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  }

  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }

  return false;
}

export function normalizeUrlInput(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('URL cannot be empty');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const hostPart = trimmed.split('/')[0] || '';
  const hostname = hostPart.replace(/:\d+$/, '');
  const protocol = isInternalHostname(hostname) ? 'http://' : 'https://';
  return `${protocol}${trimmed}`;
}

function matchKnownSite(urlObj: URL): KnownSiteFallback {
  const hostLower = urlObj.hostname.toLowerCase();
  const direct = KNOWN_DOMAINS[hostLower] || KNOWN_DOMAINS[hostLower.replace(/^www\./, '')];
  if (direct) return direct;

  if (urlObj.port && KNOWN_PORTS[urlObj.port]) {
    return KNOWN_PORTS[urlObj.port];
  }

  if (isInternalHostname(hostLower)) {
    if (hostLower.endsWith('.1') && (!urlObj.port || urlObj.port === '80' || urlObj.port === '443')) {
      return { title: '路由器管理', description: `内网网关管理界面 (${hostLower})` };
    }
    return {
      title: urlObj.port ? `${hostLower}:${urlObj.port}` : hostLower,
      description: '内网自托管服务',
    };
  }

  const parts = hostLower.replace(/^www\./, '').split('.');
  const label = parts[0] || hostLower;
  const titled = label.charAt(0).toUpperCase() + label.slice(1);
  return {
    title: titled,
    description: `${urlObj.hostname}`,
  };
}

function cleanTitle(raw: string): string {
  let title = raw.replace(/\s+/g, ' ').trim();
  if (!title) return '';

  if (title.length > 24) {
    const separators = [' - ', ' | ', ' — ', ' – ', ' :: ', ' · ', ' _ '];
    for (const sep of separators) {
      const idx = title.indexOf(sep);
      if (idx > 1) {
        const left = title.slice(0, idx).trim();
        if (left.length >= 2) {
          title = left;
          break;
        }
      }
    }
  }

  if (title.length > 48) {
    title = `${title.slice(0, 47).trim()}…`;
  }
  return title;
}

function cleanDescription(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= 80) return normalized;
  return `${normalized.slice(0, 79).trim()}…`;
}

function decodeHtmlBuffer(buffer: Buffer, contentType: string | null): string {
  const ct = (contentType || '').toLowerCase();
  let charset = '';

  const ctMatch = ct.match(/charset=([a-z0-9_-]+)/i);
  if (ctMatch) {
    charset = ctMatch[1].toLowerCase();
  } else {
    const headLatin = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('latin1');
    const metaMatch =
      headLatin.match(/<meta[^>]+charset=["']?\s*([a-z0-9_-]+)/i) ||
      headLatin.match(/content=["'][^"']*charset=([a-z0-9_-]+)/i);
    if (metaMatch) {
      charset = metaMatch[1].toLowerCase();
    }
  }

  if (charset === 'gbk' || charset === 'gb2312' || charset === 'gb18030') {
    try {
      return new TextDecoder('gb18030').decode(buffer);
    } catch {
      // fall through to utf-8
    }
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
}

function detectImageExtension(buffer: Buffer, contentType: string | null, sourceUrl: string): string | null {
  if (buffer.length < 4) return null;

  // Magic byte checks
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return '.png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return '.gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && (buffer[2] === 0x01 || buffer[2] === 0x02) && buffer[3] === 0x00) {
    return '.ico';
  }

  const headStr = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf-8').trimStart();
  if (headStr.startsWith('<svg') || (headStr.startsWith('<?xml') && headStr.includes('<svg'))) {
    return '.svg';
  }

  // Fallback to content-type if it's an image MIME
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('image/svg')) return '.svg';
  if (ct.includes('image/png')) return '.png';
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return '.jpg';
  if (ct.includes('image/webp')) return '.webp';
  if (ct.includes('image/gif')) return '.gif';
  if (ct.includes('image/x-icon') || ct.includes('image/vnd.microsoft.icon')) return '.ico';

  // Reject HTML error pages disguised as .ico
  if (headStr.toLowerCase().startsWith('<!doctype') || headStr.toLowerCase().startsWith('<html')) {
    return null;
  }

  const extFromUrl = path.extname(sourceUrl.split('?')[0] || '').toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg'].includes(extFromUrl) && ct.startsWith('image/')) {
    return extFromUrl === '.jpeg' ? '.jpg' : extFromUrl;
  }

  return null;
}

function saveIconBuffer(buffer: Buffer, ext: string): string {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24);
  const filename = `${hash}${ext}`;
  const fullPath = path.join(ICONS_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    fs.writeFileSync(fullPath, buffer);
  }
  return `/api/v1/assets/icons/${filename}`;
}

async function downloadAndCacheIcon(iconUrl: string): Promise<string | null> {
  try {
    if (iconUrl.startsWith('data:image/')) {
      const match = iconUrl.match(/^data:(image\/[a-z0-9.+-]+)(;base64)?,(.*)$/i);
      if (!match) return null;
      const mime = match[1];
      const isBase64 = Boolean(match[2]);
      const payload = match[3];
      const buf = isBase64
        ? Buffer.from(payload, 'base64')
        : Buffer.from(decodeURIComponent(payload), 'utf-8');
      if (buf.length === 0 || buf.length > MAX_ICON_BYTES) return null;
      const ext = detectImageExtension(buf, mime, '');
      if (!ext) return null;
      return saveIconBuffer(buf, ext);
    }

    const res = await fetch(iconUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
      headers: {
        'User-Agent': CHROME_USER_AGENT,
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      },
    });
    if (!res.ok) return null;

    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > MAX_ICON_BYTES) return null;

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_ICON_BYTES) {
      return null;
    }

    const buf = Buffer.from(arrayBuf);
    const ext = detectImageExtension(buf, res.headers.get('content-type'), iconUrl);
    if (!ext) return null;

    return saveIconBuffer(buf, ext);
  } catch {
    return null;
  }
}

function collectIconCandidates($: cheerio.CheerioAPI, baseUrl: string): string[] {
  const scored: Array<{ href: string; priority: number }> = [];

  $('link[rel]').each((_idx, el) => {
    const rel = ($(el).attr('rel') || '').toLowerCase();
    const href = ($(el).attr('href') || '').trim();
    if (!href) return;
    const type = ($(el).attr('type') || '').toLowerCase();
    const sizes = ($(el).attr('sizes') || '').toLowerCase();

    if (rel.includes('apple-touch-icon')) {
      scored.push({ href, priority: 100 });
    } else if (rel.includes('icon') && (type.includes('svg') || href.toLowerCase().endsWith('.svg'))) {
      scored.push({ href, priority: 95 });
    } else if (rel.includes('icon')) {
      let priority = 70;
      const sizeMatch = sizes.match(/(\d+)x\d+/);
      if (sizeMatch) {
        const px = Number(sizeMatch[1]);
        if (px >= 128) priority = 90;
        else if (px >= 64) priority = 82;
        else if (px >= 32) priority = 76;
      }
      scored.push({ href, priority });
    }
  });

  scored.sort((a, b) => b.priority - a.priority);

  const resolved: string[] = [];
  const seen = new Set<string>();

  for (const item of scored) {
    try {
      const abs = item.href.startsWith('data:')
        ? item.href
        : new URL(item.href, baseUrl).href;
      if (!seen.has(abs)) {
        seen.add(abs);
        resolved.push(abs);
      }
    } catch {
      // ignore invalid URL
    }
  }

  try {
    const defaultFavicon = new URL('/favicon.ico', baseUrl).href;
    if (!seen.has(defaultFavicon)) {
      resolved.push(defaultFavicon);
    }
  } catch {
    // ignore
  }

  return resolved.slice(0, 6);
}

export async function fetchSiteMeta(rawUrl: string): Promise<FetchMetaResultDTO> {
  const normalizedUrl = normalizeUrlInput(rawUrl);
  const urlObj = new URL(normalizedUrl);
  const isInternalGuess = isInternalHostname(urlObj.hostname);
  const fallback = matchKnownSite(urlObj);

  const allowPrivate = process.env.ALLOW_PRIVATE_NETWORK_FETCH !== 'false';
  if (isInternalGuess && !allowPrivate) {
    return {
      url: normalizedUrl,
      title: fallback.title,
      description: fallback.description,
      icon: '',
      isInternalGuess,
    };
  }

  let title = '';
  let description = '';
  let icon = '';
  let iconCandidates: string[] = [];

  try {
    const res = await fetch(normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
      headers: {
        'User-Agent': CHROME_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });

    const finalUrl = res.url || normalizedUrl;
    const contentType = res.headers.get('content-type') || '';

    if (res.ok && (contentType.includes('text/html') || contentType.includes('application/xhtml') || contentType === '')) {
      const reader = res.body?.getReader();
      let htmlBuffer: Buffer;

      if (reader) {
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < MAX_HTML_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            total += value.byteLength;
          }
        }
        reader.cancel().catch(() => undefined);
        htmlBuffer = Buffer.concat(chunks);
      } else {
        const ab = await res.arrayBuffer();
        htmlBuffer = Buffer.from(ab.slice(0, MAX_HTML_BYTES));
      }

      const html = decodeHtmlBuffer(htmlBuffer, contentType);
      const $ = cheerio.load(html);

      const ogSiteName = $('meta[property="og:site_name"]').attr('content') || '';
      const appName = $('meta[name="application-name"]').attr('content') || '';
      const rawTitleTag = $('title').first().text() || '';
      const ogTitle = $('meta[property="og:title"]').attr('content') || '';

      title =
        cleanTitle(ogSiteName) ||
        cleanTitle(appName) ||
        cleanTitle(rawTitleTag) ||
        cleanTitle(ogTitle);

      const metaDesc =
        $('meta[name="description"]').attr('content') ||
        $('meta[property="og:description"]').attr('content') ||
        $('meta[name="twitter:description"]').attr('content') ||
        '';
      description = cleanDescription(metaDesc);

      iconCandidates = collectIconCandidates($, finalUrl);
    } else {
      iconCandidates = [new URL('/favicon.ico', finalUrl).href];
    }
  } catch {
    iconCandidates = [new URL('/favicon.ico', normalizedUrl).href];
  }

  for (const candidate of iconCandidates) {
    const cached = await downloadAndCacheIcon(candidate);
    if (cached) {
      icon = cached;
      break;
    }
  }

  if (!icon && !isInternalGuess) {
    const googleFaviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
      urlObj.hostname
    )}&sz=128`;
    const cached = await downloadAndCacheIcon(googleFaviconUrl);
    if (cached) {
      icon = cached;
    }
  }

  return {
    url: normalizedUrl,
    title: title || fallback.title,
    description: description || fallback.description,
    icon,
    isInternalGuess,
  };
}
