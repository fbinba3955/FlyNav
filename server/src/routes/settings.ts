import { createRoute, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import type {
  AppearanceConfigDTO,
  SiteSettingsDTO,
} from '../../../shared/types.js';
import { db } from '../db/index.js';
import { siteSettings } from '../db/schema.js';
import {
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_SITE_SETTINGS,
} from '../db/seed.js';
import { ok, requireAuth } from '../middleware/auth.js';
import {
  AppearanceConfigSchema,
  createOpenAPIApp,
  errorResponse,
  jsonResponse,
  SearchEngineItemSchema,
  SiteSettingsSchema,
} from './openapi.js';

const settingsRouter = createOpenAPIApp();

function mergeAppearance(
  base: AppearanceConfigDTO,
  patch?: Partial<AppearanceConfigDTO>
): AppearanceConfigDTO {
  if (!patch || typeof patch !== 'object') {
    return { ...base };
  }

  const merged: AppearanceConfigDTO = {
    theme: patch.theme !== undefined ? patch.theme : base.theme,
    backgroundType:
      patch.backgroundType !== undefined
        ? patch.backgroundType
        : base.backgroundType,
    backgroundValue:
      patch.backgroundValue !== undefined
        ? patch.backgroundValue
        : base.backgroundValue,
    backgroundBlur:
      patch.backgroundBlur !== undefined
        ? patch.backgroundBlur
        : base.backgroundBlur,
    backgroundDim:
      patch.backgroundDim !== undefined
        ? patch.backgroundDim
        : base.backgroundDim,
    cardOpacity:
      patch.cardOpacity !== undefined ? patch.cardOpacity : base.cardOpacity,
  };

  const validated = AppearanceConfigSchema.safeParse(merged);
  return validated.success ? validated.data : { ...base };
}

export function loadSiteSettings(): SiteSettingsDTO {
  const row = db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, 'main'))
    .get();

  if (!row) {
    return {
      ...DEFAULT_SITE_SETTINGS,
      appearance: { ...DEFAULT_APPEARANCE_CONFIG },
    };
  }

  try {
    const parsed = JSON.parse(row.value) as Partial<SiteSettingsDTO>;
    return {
      ...DEFAULT_SITE_SETTINGS,
      ...parsed,
      requireLoginForHome: Boolean(
        parsed.requireLoginForHome ?? DEFAULT_SITE_SETTINGS.requireLoginForHome
      ),
      searchEngines:
        Array.isArray(parsed.searchEngines) && parsed.searchEngines.length > 0
          ? parsed.searchEngines
          : DEFAULT_SITE_SETTINGS.searchEngines,
      appearance: mergeAppearance(
        DEFAULT_APPEARANCE_CONFIG,
        parsed.appearance
      ),
    };
  } catch {
    return {
      ...DEFAULT_SITE_SETTINGS,
      appearance: { ...DEFAULT_APPEARANCE_CONFIG },
    };
  }
}

const getSettingsRoute = createRoute({
  method: 'get',
  path: '/settings',
  tags: ['Settings'],
  summary: 'Get public site workspace settings',
  responses: {
    200: jsonResponse(SiteSettingsSchema, 'Current site settings'),
  },
});

settingsRouter.openapi(getSettingsRoute, (c) => {
  return ok(c, loadSiteSettings());
});

const patchSettingsRoute = createRoute({
  method: 'patch',
  path: '/settings',
  tags: ['Settings'],
  summary: 'Update site workspace settings',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            siteTitle: z.string().trim().min(1).max(64).optional(),
            siteSubtitle: z.string().trim().max(128).optional(),
            defaultNetworkMode: z.enum(['auto', 'lan', 'wan']).optional(),
            lanProbeUrl: z.string().trim().max(512).optional(),
            defaultSearchEngine: z.string().trim().min(1).max(32).optional(),
            searchEngines: z.array(SearchEngineItemSchema).min(1).max(20).optional(),
            showClock: z.boolean().optional(),
            showHealthMetrics: z.boolean().optional(),
            requireLoginForHome: z.boolean().optional(),
            appearance: AppearanceConfigSchema.partial().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(SiteSettingsSchema, 'Updated site settings'),
    400: errorResponse('Validation error'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

settingsRouter.openapi(patchSettingsRoute, (c) => {
  const patch = c.req.valid('json');
  const { appearance: appearancePatch, ...restPatch } = patch;
  const current = loadSiteSettings();
  const baseAppearance = current.appearance ?? DEFAULT_APPEARANCE_CONFIG;
  const next: SiteSettingsDTO = {
    ...current,
    ...restPatch,
    appearance: mergeAppearance(baseAppearance, appearancePatch),
  };

  const now = new Date().toISOString();
  db.insert(siteSettings)
    .values({
      key: 'main',
      value: JSON.stringify(next),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: {
        value: JSON.stringify(next),
        updatedAt: now,
      },
    })
    .run();

  return ok(c, next);
});

export default settingsRouter;
