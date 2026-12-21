import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { GroupViewMode, VisibilityMode } from '../../../shared/types.js';
import { db, ICONS_DIR } from '../db/index.js';
import { groups, links } from '../db/schema.js';
import { genId } from './crypto.js';

interface RawSunPanelItem {
  id?: number | string;
  itemIconGroupId?: number | string;
  groupId?: number | string;
  title?: string;
  name?: string;
  description?: string;
  url?: string;
  externalUrl?: string;
  lanUrl?: string;
  internalUrl?: string;
  openMethod?: number;
  openTarget?: string;
  sort?: number;
  sortOrder?: number;
  visibility?: string;
  publicVisitHide?: boolean;
  icon?: string | { src?: string; text?: string; itemType?: number };
  iconSrc?: string;
  localIcon?: string;
}

interface RawSunPanelGroup {
  id?: number | string;
  title?: string;
  name?: string;
  slug?: string;
  description?: string;
  icon?: string;
  sort?: number;
  sortOrder?: number;
  cardStyle?: number | { style?: number };
  viewMode?: string;
  visibility?: string;
  publicVisitHide?: boolean;
  items?: RawSunPanelItem[];
  children?: RawSunPanelItem[];
  icons?: RawSunPanelItem[];
}

interface NormalizedImportGroup {
  externalId: string | null;
  name: string;
  slugHint: string | null;
  description: string;
  icon: string;
  viewMode: GroupViewMode;
  visibility: VisibilityMode;
  sortOrder: number;
  items: NormalizedImportItem[];
}

interface NormalizedImportItem {
  externalId: string | null;
  title: string;
  description: string;
  externalUrl: string;
  internalUrl: string;
  icon: string;
  visibility: VisibilityMode;
  openTarget: '_blank' | '_self';
  sortOrder: number;
}

export interface ImportSunPanelOptions {
  sunPanelOrigin?: string;
}

export interface ImportSunPanelSummary {
  groupsCreated: number;
  linksCreated: number;
  linksUpdated: number;
  iconsCached: number;
}

const VALID_VIEW_MODES = new Set<GroupViewMode>(['dock', 'card', 'bento', 'compact']);
const VALID_VISIBILITIES = new Set<VisibilityMode>(['public', 'auth', 'internal']);
const MAX_IMPORT_ICON_BYTES = 2 * 1024 * 1024;
const ICON_FETCH_CONCURRENCY = 5;

const GROUP_STYLE_HINTS: Record<
  string,
  { slug: string; viewMode: GroupViewMode; icon: string }
> = {
  常用: { slug: 'common', viewMode: 'dock', icon: 'compass' },
  服务: { slug: 'services', viewMode: 'bento', icon: 'server' },
  工作: { slug: 'work', viewMode: 'card', icon: 'briefcase' },
  AI工具: { slug: 'ai-tools', viewMode: 'card', icon: 'sparkles' },
  学习: { slug: 'learning', viewMode: 'compact', icon: 'book-open' },
  资源: { slug: 'resources', viewMode: 'compact', icon: 'folder-open' },
  平台: { slug: 'platforms', viewMode: 'compact', icon: 'globe' },
};

function slugifyName(name: string, fallbackIndex: number): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || `imported-${fallbackIndex + 1}`;
}

function extractCardStyleNumber(
  cardStyle: RawSunPanelGroup['cardStyle']
): number | undefined {
  if (typeof cardStyle === 'number') return cardStyle;
  if (cardStyle && typeof cardStyle === 'object' && typeof cardStyle.style === 'number') {
    return cardStyle.style;
  }
  return undefined;
}

function resolveVisibility(
  rawVisibility: string | undefined,
  publicVisitHide: boolean | undefined,
  fallback: VisibilityMode = 'public'
): VisibilityMode {
  if (publicVisitHide === true) {
    return 'auth';
  }
  if (rawVisibility && VALID_VISIBILITIES.has(rawVisibility as VisibilityMode)) {
    return rawVisibility as VisibilityMode;
  }
  return fallback;
}

function extractIconString(item: RawSunPanelItem): string {
  if (typeof item.localIcon === 'string' && item.localIcon.trim()) {
    return item.localIcon.trim();
  }
  if (typeof item.icon === 'string' && item.icon.trim()) {
    return item.icon.trim();
  }
  if (item.icon && typeof item.icon === 'object' && typeof item.icon.src === 'string') {
    return item.icon.src.trim();
  }
  if (typeof item.iconSrc === 'string' && item.iconSrc.trim()) {
    return item.iconSrc.trim();
  }
  return '';
}

function detectImageExtension(
  buffer: Buffer,
  contentType: string | null,
  sourcePath: string
): string | null {
  if (buffer.length < 4) return null;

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
  if (
    buffer[0] === 0x00 &&
    buffer[1] === 0x00 &&
    (buffer[2] === 0x01 || buffer[2] === 0x02) &&
    buffer[3] === 0x00
  ) {
    return '.ico';
  }

  const head = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf-8').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return '.svg';
  }
  if (head.toLowerCase().startsWith('<!doctype') || head.toLowerCase().startsWith('<html')) {
    return null;
  }

  const ct = (contentType || '').toLowerCase();
  if (ct.includes('image/svg')) return '.svg';
  if (ct.includes('image/png')) return '.png';
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return '.jpg';
  if (ct.includes('image/webp')) return '.webp';
  if (ct.includes('image/gif')) return '.gif';
  if (ct.includes('image/x-icon') || ct.includes('image/vnd.microsoft.icon')) return '.ico';

  const ext = path.extname(sourcePath.split('?')[0] || '').toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg'].includes(ext)) {
    return ext === '.jpeg' ? '.jpg' : ext;
  }

  return null;
}

function normalizeSunPanelOrigin(rawOrigin?: string): string | null {
  if (!rawOrigin || typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

async function resolveRelativeIcons(
  parsedGroups: NormalizedImportGroup[],
  sunPanelOrigin?: string
): Promise<number> {
  const origin = normalizeSunPanelOrigin(sunPanelOrigin);
  const relativePaths = new Set<string>();

  for (const group of parsedGroups) {
    for (const item of group.items) {
      if (
        item.icon.startsWith('/uploads/') ||
        (item.icon.startsWith('/') && !item.icon.startsWith('/api/v1/assets/icons/'))
      ) {
        relativePaths.add(item.icon);
      }
    }
  }

  if (relativePaths.size === 0) return 0;

  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const resolvedMap = new Map<string, string>();
  const toDownload: string[] = [];

  for (const relPath of relativePaths) {
    const baseName = path.basename(relPath.split('?')[0] || '');
    if (
      baseName &&
      /^[a-zA-Z0-9._-]+$/.test(baseName) &&
      !baseName.includes('..') &&
      !baseName.startsWith('.')
    ) {
      const existingLocal = path.join(ICONS_DIR, baseName);
      if (fs.existsSync(existingLocal)) {
        resolvedMap.set(relPath, `/api/v1/assets/icons/${baseName}`);
        continue;
      }
    }
    if (origin && relPath.startsWith('/uploads/')) {
      toDownload.push(relPath);
    }
  }

  let iconsCached = 0;

  if (origin && toDownload.length > 0) {
    let cursor = 0;
    const workerCount = Math.min(ICON_FETCH_CONCURRENCY, toDownload.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < toDownload.length) {
        const idx = cursor++;
        const relPath = toDownload[idx];
        if (!relPath) break;
        try {
          const url = `${origin}${relPath}`;
          const res = await fetch(url, {
            method: 'GET',
            redirect: 'follow',
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) continue;
          const contentLength = Number(res.headers.get('content-length') || '0');
          if (contentLength > MAX_IMPORT_ICON_BYTES) continue;

          const ab = await res.arrayBuffer();
          if (ab.byteLength === 0 || ab.byteLength > MAX_IMPORT_ICON_BYTES) continue;

          const buf = Buffer.from(ab);
          const ext = detectImageExtension(buf, res.headers.get('content-type'), relPath);
          if (!ext) continue;

          const baseName = path.basename(relPath.split('?')[0] || '');
          const safeBase =
            baseName &&
            /^[a-zA-Z0-9._-]+$/.test(baseName) &&
            !baseName.includes('..') &&
            !baseName.startsWith('.') &&
            path.extname(baseName).toLowerCase() === ext
              ? baseName
              : `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 24)}${ext}`;

          const destPath = path.join(ICONS_DIR, safeBase);
          if (!fs.existsSync(destPath)) {
            fs.writeFileSync(destPath, buf);
            iconsCached += 1;
          }
          resolvedMap.set(relPath, `/api/v1/assets/icons/${safeBase}`);
        } catch {
          // ignore individual icon fetch failure
        }
      }
    });

    await Promise.all(workers);
  }

  if (resolvedMap.size > 0) {
    for (const group of parsedGroups) {
      for (const item of group.items) {
        const mapped = resolvedMap.get(item.icon);
        if (mapped) {
          item.icon = mapped;
        }
      }
    }
  }

  return iconsCached;
}

function normalizeItem(
  raw: RawSunPanelItem,
  index: number,
  groupVisibility: VisibilityMode
): NormalizedImportItem | null {
  const title = (raw.title || raw.name || '').trim();
  const externalUrl = (raw.externalUrl || raw.url || '').trim();
  const internalUrl = (raw.internalUrl || raw.lanUrl || '').trim();

  if (!title && !externalUrl && !internalUrl) return null;

  let openTarget: '_blank' | '_self' = '_blank';
  if (raw.openTarget === '_self' || raw.openMethod === 1) {
    openTarget = '_self';
  }

  return {
    externalId: raw.id !== undefined && raw.id !== null ? String(raw.id) : null,
    title: title || externalUrl || internalUrl,
    description: (raw.description || '').trim(),
    externalUrl,
    internalUrl,
    icon: extractIconString(raw),
    visibility: resolveVisibility(raw.visibility, raw.publicVisitHide, groupVisibility),
    openTarget,
    sortOrder:
      typeof raw.sortOrder === 'number'
        ? raw.sortOrder
        : typeof raw.sort === 'number'
          ? raw.sort
          : index + 1,
  };
}

function isOfficialSunPanelGroupIconsArray(container: Record<string, unknown>): boolean {
  if (!Array.isArray(container.icons) || container.icons.length === 0) {
    return false;
  }
  const first = container.icons[0];
  if (first && typeof first === 'object' && Array.isArray((first as Record<string, unknown>).children)) {
    return true;
  }
  if (
    container.appName === 'Sun-Panel-Config' &&
    !Array.isArray(container.groups) &&
    !Array.isArray(container.itemIconGroups)
  ) {
    return true;
  }
  return false;
}

function normalizePayload(payload: unknown): NormalizedImportGroup[] {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid import payload: expected JSON object or array');
  }

  const root = payload as Record<string, unknown>;
  const container =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const iconsAreGroups = isOfficialSunPanelGroupIconsArray(container);

  const rawGroups = (
    Array.isArray(payload)
      ? payload
      : Array.isArray(container.groups)
        ? container.groups
        : Array.isArray(container.itemIconGroups)
          ? container.itemIconGroups
          : iconsAreGroups
            ? container.icons
            : Array.isArray(container.list)
              ? container.list
              : []
  ) as RawSunPanelGroup[];

  const flatIcons = (
    iconsAreGroups
      ? []
      : Array.isArray(container.icons)
        ? container.icons
        : Array.isArray(container.itemIcons)
          ? container.itemIcons
          : []
  ) as RawSunPanelItem[];

  const normalizedGroups: NormalizedImportGroup[] = [];
  const groupByExtId = new Map<string, NormalizedImportGroup>();

  rawGroups.forEach((rg, idx) => {
    const name = (rg.name || rg.title || `Group ${idx + 1}`).trim();
    const hint = GROUP_STYLE_HINTS[name];
    const styleNum = extractCardStyleNumber(rg.cardStyle);

    let viewMode: GroupViewMode = 'card';
    if (rg.viewMode && VALID_VIEW_MODES.has(rg.viewMode as GroupViewMode)) {
      viewMode = rg.viewMode as GroupViewMode;
    } else if (styleNum === 1) {
      viewMode = 'dock';
    } else if (hint) {
      viewMode = hint.viewMode;
    }

    const visibility = resolveVisibility(rg.visibility, rg.publicVisitHide, 'public');

    const nestedRaw = Array.isArray(rg.items)
      ? rg.items
      : Array.isArray(rg.children)
        ? rg.children
        : Array.isArray(rg.icons)
          ? rg.icons
          : [];

    const items = nestedRaw
      .map((item, i) => normalizeItem(item, i, visibility))
      .filter((item): item is NormalizedImportItem => item !== null);

    const extId = rg.id !== undefined && rg.id !== null ? String(rg.id) : null;
    const normalized: NormalizedImportGroup = {
      externalId: extId,
      name,
      slugHint: rg.slug?.trim() || hint?.slug || null,
      description: (rg.description || '').trim(),
      icon: (rg.icon || '').trim() || hint?.icon || 'folder',
      viewMode,
      visibility,
      sortOrder:
        typeof rg.sortOrder === 'number'
          ? rg.sortOrder
          : typeof rg.sort === 'number'
            ? rg.sort
            : idx + 1,
      items,
    };

    normalizedGroups.push(normalized);
    if (extId) {
      groupByExtId.set(extId, normalized);
    }
  });

  if (flatIcons.length > 0) {
    let defaultGroup: NormalizedImportGroup | null = null;
    flatIcons.forEach((rawItem, idx) => {
      const refGroupId =
        rawItem.itemIconGroupId !== undefined
          ? String(rawItem.itemIconGroupId)
          : rawItem.groupId !== undefined
            ? String(rawItem.groupId)
            : null;

      const targetGroup = refGroupId ? groupByExtId.get(refGroupId) : undefined;
      const targetVisibility = targetGroup?.visibility ?? 'public';
      const normalized = normalizeItem(rawItem, idx, targetVisibility);
      if (!normalized) return;

      if (targetGroup) {
        targetGroup.items.push(normalized);
      } else {
        if (!defaultGroup) {
          defaultGroup = {
            externalId: 'sun-panel-default',
            name: '导入分组',
            slugHint: 'imported',
            description: 'Sun-Panel 导入条目',
            icon: 'folder',
            viewMode: 'card',
            visibility: 'public',
            sortOrder: normalizedGroups.length + 1,
            items: [],
          };
          normalizedGroups.push(defaultGroup);
        }
        defaultGroup.items.push(normalized);
      }
    });
  }

  return normalizedGroups;
}

export async function importSunPanelData(
  payload: unknown,
  options?: ImportSunPanelOptions
): Promise<ImportSunPanelSummary> {
  const parsedGroups = normalizePayload(payload);
  const iconsCached = await resolveRelativeIcons(parsedGroups, options?.sunPanelOrigin);

  const namespace = 'sun-panel';
  const now = new Date().toISOString();

  let groupsCreated = 0;
  let linksCreated = 0;
  let linksUpdated = 0;

  db.transaction((tx) => {
    const existingSlugs = new Set(
      tx
        .select({ slug: groups.slug })
        .from(groups)
        .all()
        .map((r) => r.slug)
    );

    const makeUniqueSlug = (base: string): string => {
      let candidate = base;
      let n = 2;
      while (existingSlugs.has(candidate)) {
        candidate = `${base}-${n++}`;
      }
      existingSlugs.add(candidate);
      return candidate;
    };

    parsedGroups.forEach((ig, idx) => {
      let existingGroup =
        (ig.externalId
          ? tx
              .select()
              .from(groups)
              .where(
                and(
                  eq(groups.namespace, namespace),
                  eq(groups.externalId, ig.externalId)
                )
              )
              .get()
          : undefined) ||
        (ig.slugHint
          ? tx
              .select()
              .from(groups)
              .where(eq(groups.slug, ig.slugHint))
              .get()
          : undefined) ||
        tx.select().from(groups).where(eq(groups.name, ig.name)).get();

      let groupId: string;
      if (existingGroup) {
        groupId = existingGroup.id;
        if (ig.visibility === 'auth' && existingGroup.visibility === 'public') {
          tx.update(groups)
            .set({ visibility: 'auth', updatedAt: now })
            .where(eq(groups.id, existingGroup.id))
            .run();
        }
      } else {
        groupId = genId('grp');
        const slug = makeUniqueSlug(ig.slugHint || slugifyName(ig.name, idx));
        tx.insert(groups)
          .values({
            id: groupId,
            slug,
            name: ig.name,
            description: ig.description,
            icon: ig.icon,
            viewMode: ig.viewMode,
            visibility: ig.visibility,
            sortOrder: ig.sortOrder,
            namespace,
            externalId: ig.externalId,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        groupsCreated += 1;
      }

      const isServices = ig.name === '服务' || ig.viewMode === 'bento';

      for (const item of ig.items) {
        let existingLink = item.externalId
          ? tx
              .select()
              .from(links)
              .where(
                and(
                  eq(links.namespace, namespace),
                  eq(links.externalId, item.externalId)
                )
              )
              .get()
          : undefined;

        if (!existingLink) {
          const candidates = tx
            .select()
            .from(links)
            .where(and(eq(links.groupId, groupId), eq(links.title, item.title)))
            .all();
          existingLink = candidates.find(
            (c) =>
              c.externalUrl === item.externalUrl ||
              (item.internalUrl && c.internalUrl === item.internalUrl)
          );
        }

        const healthEnabled = isServices || item.internalUrl.length > 0 ? 1 : 0;

        if (existingLink) {
          tx.update(links)
            .set({
              groupId,
              title: item.title,
              description: item.description || existingLink.description,
              externalUrl: item.externalUrl || existingLink.externalUrl,
              internalUrl: item.internalUrl || existingLink.internalUrl,
              icon: item.icon || existingLink.icon,
              visibility:
                item.visibility === 'auth' ? 'auth' : existingLink.visibility,
              openTarget: item.openTarget,
              sortOrder: item.sortOrder,
              updatedAt: now,
            })
            .where(eq(links.id, existingLink.id))
            .run();
          linksUpdated += 1;
        } else {
          tx.insert(links)
            .values({
              id: genId('lnk'),
              groupId,
              title: item.title,
              description: item.description,
              externalUrl: item.externalUrl,
              internalUrl: item.internalUrl,
              icon: item.icon,
              cardSize: '1x1',
              visibility: item.visibility,
              openTarget: item.openTarget,
              tags: '[]',
              sortOrder: item.sortOrder,
              clickCount: 0,
              healthEnabled,
              namespace,
              externalId: item.externalId,
              createdAt: now,
              updatedAt: now,
            })
            .run();
          linksCreated += 1;
        }
      }
    });
  });

  return { groupsCreated, linksCreated, linksUpdated, iconsCached };
}
