import { createRoute, z } from '@hono/zod-openapi';
import { and, asc, eq } from 'drizzle-orm';
import type { SiteSettingsDTO } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { toGroupDTO, toLinkDTO } from '../db/mappers.js';
import { groups, links, siteSettings } from '../db/schema.js';
import { DEFAULT_SITE_SETTINGS } from '../db/seed.js';
import { fail, ok, requireAuth } from '../middleware/auth.js';
import { genId } from '../services/crypto.js';
import { importSunPanelData } from '../services/importer.js';
import {
  CardSizeSchema,
  createOpenAPIApp,
  errorResponse,
  GroupSchema,
  GroupViewModeSchema,
  jsonResponse,
  LinkSchema,
  OpenTargetSchema,
  SiteSettingsSchema,
  VisibilityModeSchema,
} from './openapi.js';

const syncRouter = createOpenAPIApp();

const SyncGroupInputSchema = z.object({
  externalId: z.string().trim().min(1).max(128).optional(),
  slug: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(64),
  description: z.string().max(256).optional().default(''),
  icon: z.string().max(256).optional().default('folder'),
  viewMode: GroupViewModeSchema.optional().default('card'),
  visibility: VisibilityModeSchema.optional().default('public'),
  sortOrder: z.number().int().optional(),
});

const SyncLinkInputSchema = z.object({
  externalId: z.string().trim().min(1).max(128),
  groupExternalId: z.string().trim().min(1).max(128).optional(),
  groupSlug: z.string().trim().min(1).max(64).optional(),
  groupId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(120),
  description: z.string().max(300).optional().default(''),
  externalUrl: z.string().trim().max(1024).optional().default(''),
  internalUrl: z.string().trim().max(1024).optional().default(''),
  icon: z.string().max(1024).optional().default(''),
  cardSize: CardSizeSchema.optional().default('1x1'),
  visibility: VisibilityModeSchema.optional().default('public'),
  openTarget: OpenTargetSchema.optional().default('_blank'),
  tags: z.array(z.string().trim().max(32)).max(20).optional().default([]),
  sortOrder: z.number().int().optional(),
  healthEnabled: z.boolean().optional().default(false),
});

const SyncSummarySchema = z.object({
  namespace: z.string(),
  mode: z.enum(['merge', 'replace_namespace']),
  dryRun: z.boolean(),
  groupsCreated: z.number(),
  groupsUpdated: z.number(),
  groupsDeleted: z.number(),
  linksCreated: z.number(),
  linksUpdated: z.number(),
  linksDeleted: z.number(),
});

const declarativeSyncRoute = createRoute({
  method: 'put',
  path: '/sync',
  tags: ['Sync & Import'],
  summary: 'Declarative idempotent sync for automation / CI / Docker discovery',
  middleware: [requireAuth('sync')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            namespace: z.string().trim().min(1).max(64),
            mode: z.enum(['merge', 'replace_namespace']).default('merge'),
            dryRun: z.boolean().default(false),
            groups: z.array(SyncGroupInputSchema).default([]),
            links: z.array(SyncLinkInputSchema).default([]),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(SyncSummarySchema, 'Sync completed'),
    400: errorResponse('Validation or reference resolution error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Insufficient scope'),
  },
});

syncRouter.openapi(declarativeSyncRoute, (c) => {
  const body = c.req.valid('json');
  const { namespace, mode, dryRun } = body;
  const now = new Date().toISOString();

  const existingAllGroups = db.select().from(groups).all();
  const existingNsGroups = existingAllGroups.filter((g) => g.namespace === namespace);
  const existingNsLinks = db
    .select()
    .from(links)
    .where(eq(links.namespace, namespace))
    .all();

  const groupBySlug = new Map(existingAllGroups.map((g) => [g.slug, g]));
  const groupById = new Map(existingAllGroups.map((g) => [g.id, g]));
  const nsGroupByExtId = new Map(
    existingNsGroups
      .filter((g) => g.externalId)
      .map((g) => [g.externalId as string, g])
  );
  const nsLinkByExtId = new Map(
    existingNsLinks
      .filter((l) => l.externalId)
      .map((l) => [l.externalId as string, l])
  );

  let groupsCreated = 0;
  let groupsUpdated = 0;
  let groupsDeleted = 0;
  let linksCreated = 0;
  let linksUpdated = 0;
  let linksDeleted = 0;

  const resolvedGroupIdByExtId = new Map<string, string>();
  const resolvedGroupIdBySlug = new Map<string, string>();
  const keptGroupIds = new Set<string>();
  const keptLinkIds = new Set<string>();

  for (const g of existingAllGroups) {
    resolvedGroupIdBySlug.set(g.slug, g.id);
    if (g.namespace === namespace && g.externalId) {
      resolvedGroupIdByExtId.set(g.externalId, g.id);
    }
  }

  const groupOps: Array<{
    kind: 'create' | 'update';
    id: string;
    input: z.infer<typeof SyncGroupInputSchema>;
    extId: string;
    sortOrder: number;
  }> = [];

  body.groups.forEach((input, idx) => {
    const slug = input.slug.toLowerCase();
    const extId = input.externalId || slug;
    const match = nsGroupByExtId.get(extId) || groupBySlug.get(slug);
    const sortOrder = input.sortOrder ?? idx + 1;

    if (match) {
      groupsUpdated += 1;
      keptGroupIds.add(match.id);
      resolvedGroupIdByExtId.set(extId, match.id);
      resolvedGroupIdBySlug.set(slug, match.id);
      groupOps.push({ kind: 'update', id: match.id, input, extId, sortOrder });
    } else {
      const id = genId('grp');
      groupsCreated += 1;
      keptGroupIds.add(id);
      resolvedGroupIdByExtId.set(extId, id);
      resolvedGroupIdBySlug.set(slug, id);
      groupOps.push({ kind: 'create', id, input, extId, sortOrder });
    }
  });

  const linkOps: Array<{
    kind: 'create' | 'update';
    id: string;
    groupId: string;
    input: z.infer<typeof SyncLinkInputSchema>;
    sortOrder: number;
  }> = [];

  for (let idx = 0; idx < body.links.length; idx++) {
    const input = body.links[idx];
    const resolvedGroupId =
      (input.groupExternalId && resolvedGroupIdByExtId.get(input.groupExternalId)) ||
      (input.groupSlug && resolvedGroupIdBySlug.get(input.groupSlug.toLowerCase())) ||
      (input.groupId && groupById.has(input.groupId) ? input.groupId : undefined);

    if (!resolvedGroupId) {
      return fail(
        c,
        `Cannot resolve target group for link externalId='${input.externalId}'`,
        400
      );
    }

    const existing = nsLinkByExtId.get(input.externalId);
    const sortOrder = input.sortOrder ?? idx + 1;
    if (existing) {
      linksUpdated += 1;
      keptLinkIds.add(existing.id);
      linkOps.push({
        kind: 'update',
        id: existing.id,
        groupId: resolvedGroupId,
        input,
        sortOrder,
      });
    } else {
      const id = genId('lnk');
      linksCreated += 1;
      keptLinkIds.add(id);
      linkOps.push({
        kind: 'create',
        id,
        groupId: resolvedGroupId,
        input,
        sortOrder,
      });
    }
  }

  const linkIdsToDelete: string[] = [];
  const groupIdsToDelete: string[] = [];

  if (mode === 'replace_namespace') {
    for (const row of existingNsLinks) {
      if (!keptLinkIds.has(row.id)) {
        linkIdsToDelete.push(row.id);
      }
    }
    for (const row of existingNsGroups) {
      if (!keptGroupIds.has(row.id)) {
        groupIdsToDelete.push(row.id);
      }
    }
    linksDeleted = linkIdsToDelete.length;
    groupsDeleted = groupIdsToDelete.length;
  }

  if (!dryRun) {
    db.transaction((tx) => {
      for (const op of groupOps) {
        const slug = op.input.slug.toLowerCase();
        if (op.kind === 'create') {
          tx.insert(groups)
            .values({
              id: op.id,
              slug,
              name: op.input.name,
              description: op.input.description,
              icon: op.input.icon,
              viewMode: op.input.viewMode,
              visibility: op.input.visibility,
              sortOrder: op.sortOrder,
              namespace,
              externalId: op.extId,
              createdAt: now,
              updatedAt: now,
            })
            .run();
        } else {
          tx.update(groups)
            .set({
              slug,
              name: op.input.name,
              description: op.input.description,
              icon: op.input.icon,
              viewMode: op.input.viewMode,
              visibility: op.input.visibility,
              sortOrder: op.sortOrder,
              namespace,
              externalId: op.extId,
              updatedAt: now,
            })
            .where(eq(groups.id, op.id))
            .run();
        }
      }

      for (const op of linkOps) {
        if (op.kind === 'create') {
          tx.insert(links)
            .values({
              id: op.id,
              groupId: op.groupId,
              title: op.input.title,
              description: op.input.description,
              externalUrl: op.input.externalUrl,
              internalUrl: op.input.internalUrl,
              icon: op.input.icon,
              cardSize: op.input.cardSize,
              visibility: op.input.visibility,
              openTarget: op.input.openTarget,
              tags: JSON.stringify(op.input.tags),
              sortOrder: op.sortOrder,
              clickCount: 0,
              healthEnabled: op.input.healthEnabled ? 1 : 0,
              namespace,
              externalId: op.input.externalId,
              createdAt: now,
              updatedAt: now,
            })
            .run();
        } else {
          tx.update(links)
            .set({
              groupId: op.groupId,
              title: op.input.title,
              description: op.input.description,
              externalUrl: op.input.externalUrl,
              internalUrl: op.input.internalUrl,
              icon: op.input.icon,
              cardSize: op.input.cardSize,
              visibility: op.input.visibility,
              openTarget: op.input.openTarget,
              tags: JSON.stringify(op.input.tags),
              sortOrder: op.sortOrder,
              healthEnabled: op.input.healthEnabled ? 1 : 0,
              namespace,
              externalId: op.input.externalId,
              updatedAt: now,
            })
            .where(eq(links.id, op.id))
            .run();
        }
      }

      for (const linkId of linkIdsToDelete) {
        tx.delete(links)
          .where(and(eq(links.id, linkId), eq(links.namespace, namespace)))
          .run();
      }
      for (const groupId of groupIdsToDelete) {
        tx.delete(groups)
          .where(and(eq(groups.id, groupId), eq(groups.namespace, namespace)))
          .run();
      }
    });
  }

  return ok(c, {
    namespace,
    mode,
    dryRun,
    groupsCreated,
    groupsUpdated,
    groupsDeleted,
    linksCreated,
    linksUpdated,
    linksDeleted,
  });
});

const importSunPanelRoute = createRoute({
  method: 'post',
  path: '/import/sun-panel',
  tags: ['Sync & Import'],
  summary: 'Import groups and links from Sun-Panel JSON export',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.any(),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      z.object({
        groupsCreated: z.number(),
        linksCreated: z.number(),
        linksUpdated: z.number(),
        iconsCached: z.number().optional(),
      }),
      'Sun-Panel import summary'
    ),
    400: errorResponse('Invalid import payload'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

syncRouter.openapi(importSunPanelRoute, async (c) => {
  try {
    const rawBody: unknown = await c.req.json();
    let payload: unknown = rawBody;
    let sunPanelOrigin: string | undefined;

    if (
      rawBody &&
      typeof rawBody === 'object' &&
      !Array.isArray(rawBody)
    ) {
      const record = rawBody as Record<string, unknown>;
      if (typeof record.sunPanelOrigin === 'string') {
        sunPanelOrigin = record.sunPanelOrigin;
      }
      if (record.payload !== undefined && typeof record.payload === 'object' && record.payload !== null) {
        payload = record.payload;
      }
    }

    const summary = await importSunPanelData(payload, { sunPanelOrigin });
    return ok(c, summary);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to parse import JSON';
    return fail(c, message, 400);
  }
});

const exportRoute = createRoute({
  method: 'get',
  path: '/export',
  tags: ['Sync & Import'],
  summary: 'Export complete FlyNav configuration as JSON',
  middleware: [requireAuth('read')] as const,
  responses: {
    200: jsonResponse(
      z.object({
        version: z.number(),
        exportedAt: z.string(),
        settings: SiteSettingsSchema,
        groups: z.array(GroupSchema),
        links: z.array(LinkSchema),
      }),
      'Full FlyNav configuration snapshot'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

syncRouter.openapi(exportRoute, (c) => {
  const settingsRow = db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, 'main'))
    .get();

  let settings: SiteSettingsDTO = { ...DEFAULT_SITE_SETTINGS };
  if (settingsRow) {
    try {
      settings = {
        ...DEFAULT_SITE_SETTINGS,
        ...(JSON.parse(settingsRow.value) as Partial<SiteSettingsDTO>),
      };
    } catch {
      // keep defaults
    }
  }

  const allGroups = db
    .select()
    .from(groups)
    .orderBy(asc(groups.sortOrder), asc(groups.createdAt))
    .all()
    .map((g) => toGroupDTO(g));

  const allLinks = db
    .select()
    .from(links)
    .orderBy(asc(links.sortOrder), asc(links.createdAt))
    .all()
    .map((l) => toLinkDTO(l));

  return ok(c, {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    groups: allGroups,
    links: allLinks,
  });
});

export default syncRouter;
