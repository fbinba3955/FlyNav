import { createRoute, z } from '@hono/zod-openapi';
import { asc, eq, sql } from 'drizzle-orm';
import type { GroupDTO, LinkDTO } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { toGroupDTO, toHealthDTO, toLinkDTO } from '../db/mappers.js';
import { groups, healthChecks, links } from '../db/schema.js';
import { fail, ok, requireAuth } from '../middleware/auth.js';
import { genId } from '../services/crypto.js';
import {
  createOpenAPIApp,
  errorResponse,
  GroupSchema,
  GroupViewModeSchema,
  jsonResponse,
  VisibilityModeSchema,
} from './openapi.js';
import { loadSiteSettings } from './settings.js';

const groupsRouter = createOpenAPIApp();

function makeSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const asciiOnly = cleaned.replace(/[^a-z0-9-]+/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return asciiOnly || `group-${Date.now().toString(36)}`;
}

function generateUniqueSlug(preferred: string): string {
  const existing = new Set(
    db
      .select({ slug: groups.slug })
      .from(groups)
      .all()
      .map((r) => r.slug)
  );
  let candidate = preferred;
  let counter = 2;
  while (existing.has(candidate)) {
    candidate = `${preferred}-${counter++}`;
  }
  return candidate;
}

const listGroupsRoute = createRoute({
  method: 'get',
  path: '/groups',
  tags: ['Groups'],
  summary: 'List visible groups (optionally with links and health status)',
  request: {
    query: z.object({
      includeLinks: z.string().optional(),
    }),
  },
  responses: {
    200: jsonResponse(z.array(GroupSchema), 'List of groups'),
  },
});

groupsRouter.openapi(listGroupsRoute, (c) => {
  const { includeLinks } = c.req.valid('query');
  const auth = c.get('auth');
  const isAuthenticated = Boolean(auth);

  if (!isAuthenticated && loadSiteSettings().requireLoginForHome) {
    return ok(c, [] as GroupDTO[]);
  }

  const allGroups = db
    .select()
    .from(groups)
    .orderBy(asc(groups.sortOrder), asc(groups.createdAt))
    .all();

  const visibleGroups = isAuthenticated
    ? allGroups
    : allGroups.filter((g) => g.visibility === 'public');

  const withLinks = includeLinks === 'true' || includeLinks === '1';

  if (!withLinks) {
    return ok(
      c,
      visibleGroups.map((g) => toGroupDTO(g))
    );
  }

  const visibleGroupIds = new Set(visibleGroups.map((g) => g.id));
  const allLinks = db
    .select()
    .from(links)
    .orderBy(asc(links.sortOrder), asc(links.createdAt))
    .all();
  const allHealth = db.select().from(healthChecks).all();
  const healthMap = new Map(allHealth.map((h) => [h.linkId, toHealthDTO(h)]));

  const linksByGroup = new Map<string, LinkDTO[]>();
  for (const row of allLinks) {
    if (!visibleGroupIds.has(row.groupId)) continue;
    if (!isAuthenticated && row.visibility !== 'public') continue;
    const dto = toLinkDTO(row, healthMap.get(row.id));
    const bucket = linksByGroup.get(row.groupId);
    if (bucket) {
      bucket.push(dto);
    } else {
      linksByGroup.set(row.groupId, [dto]);
    }
  }

  const result: GroupDTO[] = visibleGroups.map((g) =>
    toGroupDTO(g, linksByGroup.get(g.id) ?? [])
  );
  return ok(c, result);
});

const createGroupRoute = createRoute({
  method: 'post',
  path: '/groups',
  tags: ['Groups'],
  summary: 'Create a new navigation group',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(64),
            slug: z.string().trim().min(1).max(64).optional(),
            description: z.string().max(256).default(''),
            icon: z.string().max(256).default('folder'),
            viewMode: GroupViewModeSchema.default('card'),
            visibility: VisibilityModeSchema.default('public'),
            sortOrder: z.number().int().optional(),
            namespace: z.string().trim().max(64).nullable().optional(),
            externalId: z.string().trim().max(128).nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(GroupSchema, 'Created group'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    409: errorResponse('Group slug already exists'),
  },
});

groupsRouter.openapi(createGroupRoute, (c) => {
  const body = c.req.valid('json');
  let slug: string;

  if (body.slug) {
    slug = body.slug.toLowerCase();
    const conflict = db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.slug, slug))
      .get();
    if (conflict) {
      return fail(c, `Group slug '${slug}' already exists`, 409);
    }
  } else {
    slug = generateUniqueSlug(makeSlug(body.name));
  }

  let sortOrder = body.sortOrder;
  if (sortOrder === undefined) {
    const row = db
      .select({ maxSort: sql<number>`coalesce(max(${groups.sortOrder}), 0)` })
      .from(groups)
      .get();
    sortOrder = (row?.maxSort ?? 0) + 1;
  }

  const now = new Date().toISOString();
  const id = genId('grp');

  db.insert(groups)
    .values({
      id,
      slug,
      name: body.name,
      description: body.description,
      icon: body.icon,
      viewMode: body.viewMode,
      visibility: body.visibility,
      sortOrder,
      namespace: body.namespace ?? null,
      externalId: body.externalId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const created = db.select().from(groups).where(eq(groups.id, id)).get();
  return ok(c, toGroupDTO(created!));
});

const reorderGroupsRoute = createRoute({
  method: 'patch',
  path: '/groups/reorder',
  tags: ['Groups'],
  summary: 'Reorder groups by ordered list of IDs',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            ids: z.array(z.string().min(1)).min(1),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(z.object({ reordered: z.number() }), 'Groups reordered'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

groupsRouter.openapi(reorderGroupsRoute, (c) => {
  const { ids } = c.req.valid('json');
  const now = new Date().toISOString();

  db.transaction((tx) => {
    ids.forEach((id, idx) => {
      tx.update(groups)
        .set({ sortOrder: idx + 1, updatedAt: now })
        .where(eq(groups.id, id))
        .run();
    });
  });

  return ok(c, { reordered: ids.length });
});

const updateGroupRoute = createRoute({
  method: 'patch',
  path: '/groups/{id}',
  tags: ['Groups'],
  summary: 'Update an existing group',
  middleware: [requireAuth('write')] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().trim().min(1).max(64).optional(),
            slug: z.string().trim().min(1).max(64).optional(),
            description: z.string().max(256).optional(),
            icon: z.string().max(256).optional(),
            viewMode: GroupViewModeSchema.optional(),
            visibility: VisibilityModeSchema.optional(),
            sortOrder: z.number().int().optional(),
            namespace: z.string().trim().max(64).nullable().optional(),
            externalId: z.string().trim().max(128).nullable().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(GroupSchema, 'Updated group'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Group not found'),
    409: errorResponse('Group slug already exists'),
  },
});

groupsRouter.openapi(updateGroupRoute, (c) => {
  const { id } = c.req.valid('param');
  const body = c.req.valid('json');

  const existing = db.select().from(groups).where(eq(groups.id, id)).get();
  if (!existing) {
    return fail(c, 'Group not found', 404);
  }

  if (body.slug && body.slug.toLowerCase() !== existing.slug) {
    const normalizedSlug = body.slug.toLowerCase();
    const conflict = db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.slug, normalizedSlug))
      .get();
    if (conflict && conflict.id !== id) {
      return fail(c, `Group slug '${normalizedSlug}' already exists`, 409);
    }
  }

  const now = new Date().toISOString();
  db.update(groups)
    .set({
      name: body.name ?? existing.name,
      slug: body.slug ? body.slug.toLowerCase() : existing.slug,
      description: body.description ?? existing.description,
      icon: body.icon ?? existing.icon,
      viewMode: body.viewMode ?? existing.viewMode,
      visibility: body.visibility ?? existing.visibility,
      sortOrder: body.sortOrder ?? existing.sortOrder,
      namespace: body.namespace !== undefined ? body.namespace : existing.namespace,
      externalId: body.externalId !== undefined ? body.externalId : existing.externalId,
      updatedAt: now,
    })
    .where(eq(groups.id, id))
    .run();

  const updated = db.select().from(groups).where(eq(groups.id, id)).get();
  return ok(c, toGroupDTO(updated!));
});

const deleteGroupRoute = createRoute({
  method: 'delete',
  path: '/groups/{id}',
  tags: ['Groups'],
  summary: 'Delete a group and all its links',
  middleware: [requireAuth('write')] as const,
  request: {
    params: z.object({
      id: z.string().min(1),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({ deleted: z.boolean(), id: z.string() }),
      'Group deleted'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Group not found'),
  },
});

groupsRouter.openapi(deleteGroupRoute, (c) => {
  const { id } = c.req.valid('param');
  const existing = db.select().from(groups).where(eq(groups.id, id)).get();
  if (!existing) {
    return fail(c, 'Group not found', 404);
  }

  db.delete(groups).where(eq(groups.id, id)).run();
  return ok(c, { deleted: true, id });
});

export default groupsRouter;
