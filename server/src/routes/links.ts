import { createRoute, z } from '@hono/zod-openapi';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { LinkDTO } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { toHealthDTO, toLinkDTO } from '../db/mappers.js';
import { groups, healthChecks, links } from '../db/schema.js';
import { fail, ok, requireAuth } from '../middleware/auth.js';
import { genId } from '../services/crypto.js';
import { fetchSiteMeta } from '../services/meta.js';
import {
  CardSizeSchema,
  createOpenAPIApp,
  errorResponse,
  jsonResponse,
  LinkSchema,
  OpenTargetSchema,
  VisibilityModeSchema,
} from './openapi.js';
import { loadSiteSettings } from './settings.js';

const linksRouter = createOpenAPIApp();

const CreateLinkBodySchema = z.object({
  groupId: z.string().min(1),
  title: z.string().trim().max(120).optional().default(''),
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
  namespace: z.string().trim().max(64).nullable().optional(),
  externalId: z.string().trim().max(128).nullable().optional(),
  autoFetchMeta: z.boolean().optional().default(false),
});

const listLinksRoute = createRoute({
  method: 'get',
  path: '/links',
  tags: ['Links'],
  summary: 'List visible links with optional groupId and search filter',
  request: {
    query: z.object({
      groupId: z.string().optional(),
      q: z.string().optional(),
    }),
  },
  responses: {
    200: jsonResponse(z.array(LinkSchema), 'List of links'),
  },
});

linksRouter.openapi(listLinksRoute, (c) => {
  const { groupId, q } = c.req.valid('query');
  const auth = c.get('auth');
  const isAuthenticated = Boolean(auth);

  if (!isAuthenticated && loadSiteSettings().requireLoginForHome) {
    return ok(c, [] as LinkDTO[]);
  }

  const visibleGroupIds = new Set(
    db
      .select()
      .from(groups)
      .all()
      .filter((g) => isAuthenticated || g.visibility === 'public')
      .map((g) => g.id)
  );

  const allLinks = groupId
    ? db
        .select()
        .from(links)
        .where(eq(links.groupId, groupId))
        .orderBy(asc(links.sortOrder), asc(links.createdAt))
        .all()
    : db
        .select()
        .from(links)
        .orderBy(asc(links.sortOrder), asc(links.createdAt))
        .all();

  const allHealth = db.select().from(healthChecks).all();
  const healthMap = new Map(allHealth.map((h) => [h.linkId, toHealthDTO(h)]));

  const keyword = (q || '').trim().toLowerCase();

  const result: LinkDTO[] = allLinks
    .filter((row) => {
      if (!visibleGroupIds.has(row.groupId)) return false;
      if (!isAuthenticated && row.visibility !== 'public') return false;
      if (!keyword) return true;
      return (
        row.title.toLowerCase().includes(keyword) ||
        row.description.toLowerCase().includes(keyword) ||
        row.externalUrl.toLowerCase().includes(keyword) ||
        row.internalUrl.toLowerCase().includes(keyword) ||
        row.tags.toLowerCase().includes(keyword)
      );
    })
    .map((row) => toLinkDTO(row, healthMap.get(row.id)));

  return ok(c, result);
});

const createLinkRoute = createRoute({
  method: 'post',
  path: '/links',
  tags: ['Links'],
  summary: 'Create a new link (optionally auto-fetching site metadata)',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateLinkBodySchema,
        },
      },
    },
  },
  responses: {
    200: jsonResponse(LinkSchema, 'Created link'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Target group not found'),
  },
});

linksRouter.openapi(createLinkRoute, async (c) => {
  const body = c.req.valid('json');
  const group = db
    .select()
    .from(groups)
    .where(eq(groups.id, body.groupId))
    .get();
  if (!group) {
    return fail(c, 'Target group not found', 404);
  }

  let title = body.title.trim();
  let description = body.description.trim();
  let icon = body.icon.trim();
  let externalUrl = body.externalUrl.trim();
  let internalUrl = body.internalUrl.trim();

  const probeSourceUrl = externalUrl || internalUrl;
  if (
    body.autoFetchMeta &&
    probeSourceUrl &&
    (!title || !icon || !description)
  ) {
    try {
      const meta = await fetchSiteMeta(probeSourceUrl);
      if (!title && meta.title) title = meta.title;
      if (!description && meta.description) description = meta.description;
      if (!icon && meta.icon) icon = meta.icon;
      if (externalUrl && !/^https?:\/\//i.test(externalUrl)) {
        externalUrl = meta.url;
      } else if (!externalUrl && internalUrl && !/^https?:\/\//i.test(internalUrl)) {
        internalUrl = meta.url;
      }
    } catch {
      // fall through gracefully
    }
  }

  if (!title) {
    try {
      const parsed = new URL(
        /^https?:\/\//i.test(probeSourceUrl)
          ? probeSourceUrl
          : `https://${probeSourceUrl}`
      );
      title = parsed.hostname;
    } catch {
      title = probeSourceUrl || 'Untitled';
    }
  }

  let sortOrder = body.sortOrder;
  if (sortOrder === undefined) {
    const row = db
      .select({ maxSort: sql<number>`coalesce(max(${links.sortOrder}), 0)` })
      .from(links)
      .where(eq(links.groupId, body.groupId))
      .get();
    sortOrder = (row?.maxSort ?? 0) + 1;
  }

  const now = new Date().toISOString();
  const id = genId('lnk');

  db.insert(links)
    .values({
      id,
      groupId: body.groupId,
      title,
      description,
      externalUrl,
      internalUrl,
      icon,
      cardSize: body.cardSize,
      visibility: body.visibility,
      openTarget: body.openTarget,
      tags: JSON.stringify(body.tags),
      sortOrder,
      clickCount: 0,
      healthEnabled: body.healthEnabled ? 1 : 0,
      namespace: body.namespace ?? null,
      externalId: body.externalId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const created = db.select().from(links).where(eq(links.id, id)).get();
  return ok(c, toLinkDTO(created!));
});

const batchLinksRoute = createRoute({
  method: 'post',
  path: '/links/batch',
  tags: ['Links'],
  summary: 'Batch create, delete, or move links between groups',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.discriminatedUnion('action', [
            z.object({
              action: z.literal('create'),
              items: z.array(CreateLinkBodySchema).min(1).max(200),
            }),
            z.object({
              action: z.literal('delete'),
              ids: z.array(z.string().min(1)).min(1).max(500),
            }),
            z.object({
              action: z.literal('move'),
              ids: z.array(z.string().min(1)).min(1).max(500),
              groupId: z.string().min(1),
            }),
          ]),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      z.object({
        action: z.enum(['create', 'delete', 'move']),
        affected: z.number(),
        links: z.array(LinkSchema).optional(),
      }),
      'Batch operation completed'
    ),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Target group not found'),
  },
});

linksRouter.openapi(batchLinksRoute, (c) => {
  const body = c.req.valid('json');
  const now = new Date().toISOString();

  if (body.action === 'delete') {
    const existing = db
      .select({ id: links.id })
      .from(links)
      .where(inArray(links.id, body.ids))
      .all();
    if (existing.length > 0) {
      db.delete(links).where(inArray(links.id, body.ids)).run();
    }
    return ok(c, { action: 'delete' as const, affected: existing.length });
  }

  if (body.action === 'move') {
    const group = db
      .select()
      .from(groups)
      .where(eq(groups.id, body.groupId))
      .get();
    if (!group) {
      return fail(c, 'Target group not found', 404);
    }
    const existing = db
      .select({ id: links.id })
      .from(links)
      .where(inArray(links.id, body.ids))
      .all();
    if (existing.length > 0) {
      db.update(links)
        .set({ groupId: body.groupId, updatedAt: now })
        .where(inArray(links.id, body.ids))
        .run();
    }
    return ok(c, { action: 'move' as const, affected: existing.length });
  }

  const groupIds = Array.from(new Set(body.items.map((item) => item.groupId)));
  const foundGroups = db
    .select({ id: groups.id })
    .from(groups)
    .where(inArray(groups.id, groupIds))
    .all();
  if (foundGroups.length !== groupIds.length) {
    return fail(c, 'One or more target groups not found', 404);
  }

  const createdIds: string[] = [];
  db.transaction((tx) => {
    body.items.forEach((item, idx) => {
      const id = genId('lnk');
      createdIds.push(id);
      tx.insert(links)
        .values({
          id,
          groupId: item.groupId,
          title: item.title || item.externalUrl || item.internalUrl || 'Untitled',
          description: item.description,
          externalUrl: item.externalUrl,
          internalUrl: item.internalUrl,
          icon: item.icon,
          cardSize: item.cardSize,
          visibility: item.visibility,
          openTarget: item.openTarget,
          tags: JSON.stringify(item.tags),
          sortOrder: item.sortOrder ?? idx + 1,
          clickCount: 0,
          healthEnabled: item.healthEnabled ? 1 : 0,
          namespace: item.namespace ?? null,
          externalId: item.externalId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
  });

  const createdRows = db
    .select()
    .from(links)
    .where(inArray(links.id, createdIds))
    .all();

  return ok(c, {
    action: 'create' as const,
    affected: createdRows.length,
    links: createdRows.map((row) => toLinkDTO(row)),
  });
});

const reorderLinksRoute = createRoute({
  method: 'patch',
  path: '/links/reorder',
  tags: ['Links'],
  summary: 'Reorder links and optionally move them across groups',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            items: z
              .array(
                z.object({
                  id: z.string().min(1),
                  groupId: z.string().min(1),
                  sortOrder: z.number().int(),
                })
              )
              .min(1),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(z.object({ updated: z.number() }), 'Links reordered'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

linksRouter.openapi(reorderLinksRoute, (c) => {
  const { items } = c.req.valid('json');
  const now = new Date().toISOString();

  db.transaction((tx) => {
    for (const item of items) {
      tx.update(links)
        .set({
          groupId: item.groupId,
          sortOrder: item.sortOrder,
          updatedAt: now,
        })
        .where(eq(links.id, item.id))
        .run();
    }
  });

  return ok(c, { updated: items.length });
});

const updateLinkRoute = createRoute({
  method: 'patch',
  path: '/links/{id}',
  tags: ['Links'],
  summary: 'Update an existing link',
  middleware: [requireAuth('write')] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            groupId: z.string().min(1).optional(),
            title: z.string().trim().min(1).max(120).optional(),
            description: z.string().max(300).optional(),
            externalUrl: z.string().trim().max(1024).optional(),
            internalUrl: z.string().trim().max(1024).optional(),
            icon: z.string().max(1024).optional(),
            cardSize: CardSizeSchema.optional(),
            visibility: VisibilityModeSchema.optional(),
            openTarget: OpenTargetSchema.optional(),
            tags: z.array(z.string().trim().max(32)).max(20).optional(),
            sortOrder: z.number().int().optional(),
            healthEnabled: z.boolean().optional(),
            namespace: z.string().trim().max(64).nullable().optional(),
            externalId: z.string().trim().max(128).nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(LinkSchema, 'Updated link'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Link or target group not found'),
  },
});

linksRouter.openapi(updateLinkRoute, (c) => {
  const { id } = c.req.valid('param');
  const body = c.req.valid('json');

  const existing = db.select().from(links).where(eq(links.id, id)).get();
  if (!existing) {
    return fail(c, 'Link not found', 404);
  }

  if (body.groupId && body.groupId !== existing.groupId) {
    const group = db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.id, body.groupId))
      .get();
    if (!group) {
      return fail(c, 'Target group not found', 404);
    }
  }

  const now = new Date().toISOString();
  db.update(links)
    .set({
      groupId: body.groupId ?? existing.groupId,
      title: body.title ?? existing.title,
      description: body.description ?? existing.description,
      externalUrl: body.externalUrl ?? existing.externalUrl,
      internalUrl: body.internalUrl ?? existing.internalUrl,
      icon: body.icon ?? existing.icon,
      cardSize: body.cardSize ?? existing.cardSize,
      visibility: body.visibility ?? existing.visibility,
      openTarget: body.openTarget ?? existing.openTarget,
      tags: body.tags !== undefined ? JSON.stringify(body.tags) : existing.tags,
      sortOrder: body.sortOrder ?? existing.sortOrder,
      healthEnabled:
        body.healthEnabled !== undefined
          ? body.healthEnabled
            ? 1
            : 0
          : existing.healthEnabled,
      namespace: body.namespace !== undefined ? body.namespace : existing.namespace,
      externalId: body.externalId !== undefined ? body.externalId : existing.externalId,
      updatedAt: now,
    })
    .where(eq(links.id, id))
    .run();

  const updated = db.select().from(links).where(eq(links.id, id)).get();
  const healthRow = db
    .select()
    .from(healthChecks)
    .where(eq(healthChecks.linkId, id))
    .get();
  return ok(c, toLinkDTO(updated!, healthRow ? toHealthDTO(healthRow) : undefined));
});

const deleteLinkRoute = createRoute({
  method: 'delete',
  path: '/links/{id}',
  tags: ['Links'],
  summary: 'Delete a link',
  middleware: [requireAuth('write')] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({ deleted: z.boolean(), id: z.string() }),
      'Link deleted'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Link not found'),
  },
});

linksRouter.openapi(deleteLinkRoute, (c) => {
  const { id } = c.req.valid('param');
  const existing = db.select().from(links).where(eq(links.id, id)).get();
  if (!existing) {
    return fail(c, 'Link not found', 404);
  }

  db.delete(links).where(eq(links.id, id)).run();
  return ok(c, { deleted: true, id });
});

const clickLinkRoute = createRoute({
  method: 'post',
  path: '/links/{id}/click',
  tags: ['Links'],
  summary: 'Increment link click counter',
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({ id: z.string(), clickCount: z.number() }),
      'Click count incremented'
    ),
    404: errorResponse('Link not found'),
  },
});

linksRouter.openapi(clickLinkRoute, (c) => {
  const { id } = c.req.valid('param');
  const isAuthenticated = Boolean(c.get('auth'));
  if (!isAuthenticated && loadSiteSettings().requireLoginForHome) {
    return fail(c, 'Link not found', 404);
  }

  const existing = db.select().from(links).where(eq(links.id, id)).get();
  if (!existing) {
    return fail(c, 'Link not found', 404);
  }

  if (!isAuthenticated) {
    const parentGroup = db
      .select({ visibility: groups.visibility })
      .from(groups)
      .where(eq(groups.id, existing.groupId))
      .get();
    if (
      existing.visibility !== 'public' ||
      !parentGroup ||
      parentGroup.visibility !== 'public'
    ) {
      return fail(c, 'Link not found', 404);
    }
  }

  db.update(links)
    .set({
      clickCount: sql`${links.clickCount} + 1`,
    })
    .where(eq(links.id, id))
    .run();

  const updated = db.select().from(links).where(eq(links.id, id)).get();
  return ok(c, { id, clickCount: updated?.clickCount ?? existing.clickCount + 1 });
});

export default linksRouter;
