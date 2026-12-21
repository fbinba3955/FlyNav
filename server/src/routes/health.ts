import { createRoute, z } from '@hono/zod-openapi';
import type { LinkHealthDTO } from '../../../shared/types.js';
import { db } from '../db/index.js';
import { toHealthDTO } from '../db/mappers.js';
import { groups, healthChecks, links } from '../db/schema.js';
import { fail, ok, requireAuth } from '../middleware/auth.js';
import { checkAllLinks, checkSingleLink } from '../services/health.js';
import {
  createOpenAPIApp,
  errorResponse,
  jsonResponse,
  LinkHealthSchema,
} from './openapi.js';
import { loadSiteSettings } from './settings.js';

const healthRouter = createOpenAPIApp();

const pingRoute = createRoute({
  method: 'get',
  path: '/ping',
  tags: ['Health'],
  summary: 'Lightweight health check and LAN probe endpoint',
  responses: {
    200: jsonResponse(
      z.object({
        ok: z.boolean(),
        time: z.string(),
      }),
      'Service is alive'
    ),
  },
});

healthRouter.openapi(pingRoute, (c) => {
  return ok(c, {
    ok: true,
    time: new Date().toISOString(),
  });
});

const getLinksHealthRoute = createRoute({
  method: 'get',
  path: '/health/links',
  tags: ['Health'],
  summary: 'Get latest health check map keyed by linkId',
  responses: {
    200: jsonResponse(
      z.record(z.string(), LinkHealthSchema),
      'Health status map by link ID'
    ),
  },
});

healthRouter.openapi(getLinksHealthRoute, (c) => {
  const isAuthenticated = Boolean(c.get('auth'));
  if (!isAuthenticated && loadSiteSettings().requireLoginForHome) {
    return ok(c, {} as Record<string, LinkHealthDTO>);
  }

  const visibleGroupIds = new Set(
    db
      .select()
      .from(groups)
      .all()
      .filter((g) => isAuthenticated || g.visibility === 'public')
      .map((g) => g.id)
  );
  const visibleLinkIds = new Set(
    db
      .select()
      .from(links)
      .all()
      .filter(
        (l) =>
          visibleGroupIds.has(l.groupId) &&
          (isAuthenticated || l.visibility === 'public')
      )
      .map((l) => l.id)
  );

  const rows = db.select().from(healthChecks).all();
  const map: Record<string, LinkHealthDTO> = {};
  for (const row of rows) {
    if (visibleLinkIds.has(row.linkId)) {
      map[row.linkId] = toHealthDTO(row);
    }
  }

  return ok(c, map);
});

const triggerCheckRoute = createRoute({
  method: 'post',
  path: '/health/check',
  tags: ['Health'],
  summary: 'Trigger on-demand health probe for one link or all monitored links',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z
            .object({
              linkId: z.string().min(1).optional(),
            })
            .optional(),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      z.object({
        checked: z.number(),
        results: z.record(z.string(), LinkHealthSchema),
      }),
      'Health probe results'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Link not found'),
  },
});

healthRouter.openapi(triggerCheckRoute, async (c) => {
  let linkId: string | undefined;
  try {
    const raw = await c.req.text();
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as { linkId?: unknown };
      if (typeof parsed.linkId === 'string' && parsed.linkId.trim()) {
        linkId = parsed.linkId.trim();
      }
    }
  } catch {
    // treat empty/non-json body as full sweep
  }

  if (linkId) {
    const result = await checkSingleLink(linkId);
    if (!result) {
      return fail(c, 'Link not found', 404);
    }
    return ok(c, {
      checked: 1,
      results: { [linkId]: result },
    });
  }

  const results = await checkAllLinks();
  return ok(c, {
    checked: Object.keys(results).length,
    results,
  });
});

export default healthRouter;
