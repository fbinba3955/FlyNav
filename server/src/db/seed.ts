import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { count, eq } from 'drizzle-orm';
import type {
  AppearanceConfigDTO,
  GroupViewMode,
  SiteSettingsDTO,
  VisibilityMode,
} from '../../../shared/types.js';
import { genId } from '../services/crypto.js';
import { db, ICONS_DIR } from './index.js';
import { groups, links, siteSettings, sshSnippets } from './schema.js';

export const DEFAULT_APPEARANCE_CONFIG: AppearanceConfigDTO = {
  theme: 'obsidian',
  backgroundType: 'none',
  backgroundValue: '',
  backgroundBlur: 6,
  backgroundDim: 36,
  cardOpacity: 84,
};

export const DEFAULT_SITE_SETTINGS: SiteSettingsDTO = {
  siteTitle: 'FlyNav',
  siteSubtitle: 'Personal Bento Workspace',
  defaultNetworkMode: 'auto',
  lanProbeUrl: '',
  defaultSearchEngine: 'google',
  searchEngines: [
    {
      id: 'google',
      name: 'Google',
      prefix: 'g',
      urlTemplate: 'https://www.google.com/search?q={query}',
    },
    {
      id: 'baidu',
      name: '百度',
      prefix: 'bd',
      urlTemplate: 'https://www.baidu.com/s?wd={query}',
    },
    {
      id: 'github',
      name: 'GitHub',
      prefix: 'gh',
      urlTemplate: 'https://github.com/search?q={query}',
    },
    {
      id: 'local',
      name: '站内',
      prefix: 's',
      urlTemplate: '',
    },
  ],
  showClock: true,
  showHealthMetrics: true,
  requireLoginForHome: false,
  appearance: { ...DEFAULT_APPEARANCE_CONFIG },
};

interface SeedItem {
  id?: number | string;
  title: string;
  description?: string;
  url?: string;
  lanUrl?: string;
  openMethod?: number;
  sort?: number;
  iconSrc?: string;
  localIcon?: string;
  visibility?: VisibilityMode;
}

interface SeedGroup {
  id?: number | string;
  title: string;
  description?: string;
  sort?: number;
  cardStyle?: number;
  visibility?: VisibilityMode;
  items?: SeedItem[];
}

interface SeedFile {
  groups: SeedGroup[];
}

interface GroupPreset {
  slug: string;
  viewMode: GroupViewMode;
  icon: string;
  visibility: VisibilityMode;
}

const GROUP_PRESETS: Record<string, GroupPreset> = {
  常用: { slug: 'common', viewMode: 'dock', icon: 'compass', visibility: 'public' },
  服务: { slug: 'services', viewMode: 'bento', icon: 'server', visibility: 'auth' },
  工作: { slug: 'work', viewMode: 'card', icon: 'briefcase', visibility: 'auth' },
  AI工具: { slug: 'ai-tools', viewMode: 'card', icon: 'sparkles', visibility: 'public' },
  学习: { slug: 'learning', viewMode: 'compact', icon: 'book-open', visibility: 'public' },
  资源: { slug: 'resources', viewMode: 'compact', icon: 'folder-open', visibility: 'public' },
  平台: { slug: 'platforms', viewMode: 'compact', icon: 'globe', visibility: 'public' },
};

const DEFAULT_SSH_SNIPPETS: Array<{
  name: string;
  description: string;
  command: string;
  category: string;
}> = [
  {
    name: '查看 Docker 容器',
    description: '列出运行中的 Docker 容器状态与端口映射',
    command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"',
    category: 'docker',
  },
  {
    name: '检查磁盘空间',
    description: '查看各挂载点磁盘容量与已用空间',
    command: 'df -h',
    category: 'system',
  },
  {
    name: '查看内存状态',
    description: '查看物理内存、缓存与 Swap 使用情况',
    command: 'free -h',
    category: 'system',
  },
  {
    name: '系统负载与运行时间',
    description: '查看主机运行时间、负载均值与内核版本',
    command: 'uptime && uname -a',
    category: 'system',
  },
  {
    name: '查看最新系统日志',
    description: '读取最近 30 行系统日志或内核 dmesg 缓冲',
    command: 'tail -n 30 /var/log/syslog 2>/dev/null || dmesg | tail -n 30',
    category: 'logs',
  },
];

const VALID_VISIBILITIES = new Set<VisibilityMode>(['public', 'auth', 'internal']);

function resolveSeedDir(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'seed'),
    path.resolve(currentDir, '../../../seed'),
    path.resolve(currentDir, '../../../../seed'),
    path.resolve(currentDir, '../../../../../seed'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'sun-panel-seed.json'))) {
      return candidate;
    }
  }
  return null;
}

function slugifyFallback(name: string, index: number): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || `group-${index + 1}`;
}

function copySeedIcons(seedDir: string): number {
  const seedIconsDir = path.join(seedDir, 'icons');
  if (!fs.existsSync(seedIconsDir)) {
    return 0;
  }

  fs.mkdirSync(ICONS_DIR, { recursive: true });
  let copied = 0;
  const entries = fs.readdirSync(seedIconsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const dest = path.join(ICONS_DIR, entry.name);
    if (!fs.existsSync(dest)) {
      fs.copyFileSync(path.join(seedIconsDir, entry.name), dest);
      copied += 1;
    }
  }
  return copied;
}

function ensureDefaultSettings(): void {
  const existing = db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, 'main'))
    .get();

  if (!existing) {
    db.insert(siteSettings)
      .values({
        key: 'main',
        value: JSON.stringify(DEFAULT_SITE_SETTINGS),
        updatedAt: new Date().toISOString(),
      })
      .run();
  }
}

function ensureDefaultSshSnippets(): void {
  const [{ total }] = db.select({ total: count() }).from(sshSnippets).all();
  if (total > 0) return;

  const now = new Date().toISOString();
  db.transaction((tx) => {
    DEFAULT_SSH_SNIPPETS.forEach((item, idx) => {
      tx.insert(sshSnippets)
        .values({
          id: genId('snp'),
          name: item.name,
          description: item.description,
          command: item.command,
          category: item.category,
          sortOrder: idx + 1,
          createdAt: now,
        })
        .run();
    });
  });
}

export function seedIfEmpty(): {
  seeded: boolean;
  groupsCreated: number;
  linksCreated: number;
  iconsCopied: number;
} {
  ensureDefaultSettings();
  ensureDefaultSshSnippets();

  const seedDir = resolveSeedDir();
  const iconsCopied = seedDir ? copySeedIcons(seedDir) : 0;

  const [{ total }] = db.select({ total: count() }).from(groups).all();
  if (total > 0) {
    return { seeded: false, groupsCreated: 0, linksCreated: 0, iconsCopied };
  }

  if (!seedDir) {
    console.warn('[FlyNav] Seed directory not found, skipping initial seed.');
    return { seeded: false, groupsCreated: 0, linksCreated: 0, iconsCopied };
  }

  const seedPath = path.join(seedDir, 'sun-panel-seed.json');
  const raw = fs.readFileSync(seedPath, 'utf-8');
  const parsed = JSON.parse(raw) as SeedFile;

  const now = new Date().toISOString();
  const usedSlugs = new Set<string>();
  let groupsCreated = 0;
  let linksCreated = 0;

  db.transaction((tx) => {
    const seedGroups = parsed.groups ?? [];
    seedGroups.forEach((sg, groupIdx) => {
      const preset = GROUP_PRESETS[sg.title];
      let baseSlug = preset?.slug ?? slugifyFallback(sg.title, groupIdx);
      let slug = baseSlug;
      let suffix = 2;
      while (usedSlugs.has(slug)) {
        slug = `${baseSlug}-${suffix++}`;
      }
      usedSlugs.add(slug);

      const viewMode: GroupViewMode =
        preset?.viewMode ?? (sg.cardStyle === 1 ? 'dock' : 'card');
      const groupIcon = preset?.icon ?? 'folder';
      const groupVisibility: VisibilityMode =
        sg.visibility && VALID_VISIBILITIES.has(sg.visibility)
          ? sg.visibility
          : (preset?.visibility ?? 'public');
      const groupId = genId('grp');

      tx.insert(groups)
        .values({
          id: groupId,
          slug,
          name: sg.title,
          description: sg.description ?? '',
          icon: groupIcon,
          viewMode,
          visibility: groupVisibility,
          sortOrder: typeof sg.sort === 'number' ? sg.sort : groupIdx + 1,
          namespace: 'sun-panel-seed',
          externalId: sg.id !== undefined ? String(sg.id) : null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      groupsCreated += 1;

      const isServicesGroup = sg.title === '服务' || slug === 'services';
      const items = sg.items ?? [];
      items.forEach((item, itemIdx) => {
        const externalUrl = (item.url ?? '').trim();
        const internalUrl = (item.lanUrl ?? '').trim();
        const isFeaturedBento =
          isServicesGroup &&
          (itemIdx < 2 ||
            item.title === 'HomeWrt路由器' ||
            item.title === 'EmbyVip');
        const healthEnabled = isServicesGroup || internalUrl.length > 0 ? 1 : 0;
        const openTarget = item.openMethod === 1 ? '_self' : '_blank';
        const icon = item.localIcon || '';
        const itemVisibility: VisibilityMode =
          item.visibility && VALID_VISIBILITIES.has(item.visibility)
            ? item.visibility
            : groupVisibility;

        tx.insert(links)
          .values({
            id: genId('lnk'),
            groupId,
            title: item.title,
            description: (item.description ?? '').trim(),
            externalUrl,
            internalUrl,
            icon,
            cardSize: isFeaturedBento ? '2x1' : '1x1',
            visibility: itemVisibility,
            openTarget,
            tags: '[]',
            sortOrder: typeof item.sort === 'number' ? item.sort : itemIdx + 1,
            clickCount: 0,
            healthEnabled,
            namespace: 'sun-panel-seed',
            externalId: item.id !== undefined ? String(item.id) : null,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        linksCreated += 1;
      });
    });
  });

  console.log(
    `[FlyNav] Seeded ${groupsCreated} groups, ${linksCreated} links, copied ${iconsCopied} icons.`
  );
  return { seeded: true, groupsCreated, linksCreated, iconsCopied };
}
