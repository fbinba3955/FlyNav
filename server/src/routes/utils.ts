import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRoute, z } from '@hono/zod-openapi';
import type { UploadedBackgroundDTO } from '../../../shared/types.js';
import { BACKGROUNDS_DIR, ICONS_DIR } from '../db/index.js';
import {
  fail,
  ok,
  requireAdminOnly,
  requireAuth,
} from '../middleware/auth.js';
import { fetchSiteMeta } from '../services/meta.js';
import {
  createOpenAPIApp,
  errorResponse,
  FetchMetaResultSchema,
  jsonResponse,
  UploadedBackgroundSchema,
} from './openapi.js';

const utilsRouter = createOpenAPIApp();

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_BG_UPLOAD_BYTES = 10 * 1024 * 1024;

const BG_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
};

const ALLOWED_BG_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/avif',
  'image/gif',
]);

const BG_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|avif|gif)$/i;

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'image/svg+xml': '.svg',
};

function inferUploadExtension(
  buffer: Buffer,
  mimeType: string,
  originalName?: string
): string | null {
  const normalizedMime = mimeType.toLowerCase().split(';')[0]?.trim() || '';
  if (EXT_BY_MIME[normalizedMime]) {
    return EXT_BY_MIME[normalizedMime];
  }

  if (buffer.length >= 4) {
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
    const head = buffer.subarray(0, Math.min(buffer.length, 256)).toString('utf-8').trimStart();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
      return '.svg';
    }
  }

  if (originalName) {
    const ext = path.extname(originalName).toLowerCase();
    if (MIME_BY_EXT[ext]) {
      return ext === '.jpeg' ? '.jpg' : ext;
    }
  }

  return null;
}

const fetchMetaRoute = createRoute({
  method: 'post',
  path: '/utils/fetch-meta',
  tags: ['Utilities'],
  summary: 'Fetch website title, description, and cached icon automatically',
  middleware: [requireAuth('write')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            url: z.string().trim().min(1).max(1024),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(FetchMetaResultSchema, 'Fetched site metadata'),
    400: errorResponse('Invalid URL'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

utilsRouter.openapi(fetchMetaRoute, async (c) => {
  const { url } = c.req.valid('json');
  try {
    const meta = await fetchSiteMeta(url);
    return ok(c, meta);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid URL';
    return fail(c, message, 400);
  }
});

const getIconRoute = createRoute({
  method: 'get',
  path: '/assets/icons/{filename}',
  tags: ['Utilities'],
  summary: 'Serve a locally cached or uploaded icon file',
  request: {
    params: z.object({
      filename: z.string().min(1).max(128),
    }),
  },
  responses: {
    200: {
      description: 'Icon binary asset',
    },
    400: errorResponse('Invalid filename'),
    404: errorResponse('Icon not found'),
  },
});

utilsRouter.openapi(getIconRoute, (c) => {
  const { filename } = c.req.valid('param');
  if (
    !/^[a-zA-Z0-9._-]+$/.test(filename) ||
    filename.includes('..') ||
    filename.startsWith('.')
  ) {
    return fail(c, 'Invalid icon filename', 400);
  }

  const baseDir = path.resolve(ICONS_DIR);
  const fullPath = path.resolve(baseDir, filename);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    return fail(c, 'Invalid icon path', 400);
  }

  if (!fs.existsSync(fullPath)) {
    return fail(c, 'Icon not found', 404);
  }

  const ext = path.extname(filename).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const fileBuffer = fs.readFileSync(fullPath);

  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=604800, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (ext === '.svg') {
    headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  }

  return new Response(new Uint8Array(fileBuffer), { status: 200, headers });
});

const uploadIconRoute = createRoute({
  method: 'post',
  path: '/assets/icons/upload',
  tags: ['Utilities'],
  summary: 'Upload an icon image via multipart/form-data or base64 JSON',
  middleware: [requireAuth('write')] as const,
  responses: {
    200: jsonResponse(
      z.object({
        url: z.string(),
        filename: z.string(),
      }),
      'Uploaded icon URL'
    ),
    400: errorResponse('Invalid image upload'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

utilsRouter.openapi(uploadIconRoute, async (c) => {
  const contentType = (c.req.header('content-type') || '').toLowerCase();
  let buffer: Buffer | null = null;
  let mimeType = '';
  let originalName = '';

  try {
    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const fileEntry = formData.get('file') || formData.get('icon');
      if (!fileEntry || typeof fileEntry === 'string') {
        return fail(c, 'Missing file field in multipart form data', 400);
      }
      if (fileEntry.size === 0 || fileEntry.size > MAX_UPLOAD_BYTES) {
        return fail(c, 'Icon file must be between 1 byte and 2MB', 400);
      }
      mimeType = fileEntry.type || '';
      originalName = fileEntry.name || '';
      buffer = Buffer.from(await fileEntry.arrayBuffer());
    } else {
      const body = (await c.req.json()) as {
        dataUrl?: string;
        base64?: string;
        mimeType?: string;
        filename?: string;
      };
      originalName = body.filename || '';

      if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:')) {
        const match = body.dataUrl.match(/^data:([^;]+);base64,(.+)$/i);
        if (!match) {
          return fail(c, 'Invalid dataUrl format', 400);
        }
        mimeType = match[1];
        buffer = Buffer.from(match[2], 'base64');
      } else if (typeof body.base64 === 'string' && body.base64.trim()) {
        mimeType = body.mimeType || '';
        buffer = Buffer.from(body.base64.trim(), 'base64');
      } else {
        return fail(c, 'Expected multipart file or JSON dataUrl/base64', 400);
      }
    }
  } catch {
    return fail(c, 'Failed to parse upload payload', 400);
  }

  if (!buffer || buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return fail(c, 'Icon file must be between 1 byte and 2MB', 400);
  }

  const ext = inferUploadExtension(buffer, mimeType, originalName);
  if (!ext) {
    return fail(
      c,
      'Unsupported image format (allowed: png, jpg, webp, gif, ico, svg)',
      400
    );
  }

  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24);
  const filename = `${hash}${ext}`;
  const destPath = path.join(ICONS_DIR, filename);
  if (!fs.existsSync(destPath)) {
    fs.writeFileSync(destPath, buffer);
  }

  return ok(c, {
    url: `/api/v1/assets/icons/${filename}`,
    filename,
  });
});

function isAvifBuffer(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (buffer.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
  const majorBrand = buffer.subarray(8, 12).toString('ascii');
  if (majorBrand === 'avif' || majorBrand === 'avis') return true;
  const boxSize = buffer.readUInt32BE(0);
  const scanEnd = Math.min(buffer.length, boxSize >= 16 ? boxSize : 64, 128);
  for (let offset = 16; offset + 4 <= scanEnd; offset += 4) {
    const brand = buffer.subarray(offset, offset + 4).toString('ascii');
    if (brand === 'avif' || brand === 'avis') return true;
  }
  return false;
}

function detectBackgroundExtension(
  buffer: Buffer,
  mimeType: string
): string | null {
  const normalizedMime = mimeType.toLowerCase().split(';')[0]?.trim() || '';
  if (
    normalizedMime &&
    normalizedMime !== 'application/octet-stream' &&
    !ALLOWED_BG_MIMES.has(normalizedMime)
  ) {
    return null;
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return '.jpg';
  }
  if (
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buffer.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return '.gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  if (isAvifBuffer(buffer)) {
    return '.avif';
  }
  return null;
}

function resolveSafeBackgroundPath(filename: string): string | null {
  if (
    !filename ||
    filename.length > 128 ||
    !BG_FILENAME_REGEX.test(filename) ||
    filename.includes('..') ||
    filename.includes('/') ||
    filename.includes('\\')
  ) {
    return null;
  }
  const baseDir = path.resolve(BACKGROUNDS_DIR);
  const fullPath = path.resolve(baseDir, filename);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    return null;
  }
  return fullPath;
}

const uploadBackgroundRoute = createRoute({
  method: 'post',
  path: '/assets/backgrounds/upload',
  tags: ['Utilities'],
  summary: 'Upload a custom background image via multipart/form-data or JSON dataUrl',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(UploadedBackgroundSchema, 'Uploaded background metadata'),
    400: errorResponse('Invalid background upload'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

utilsRouter.openapi(uploadBackgroundRoute, async (c) => {
  const contentType = (c.req.header('content-type') || '').toLowerCase();
  let buffer: Buffer | null = null;
  let mimeType = '';

  try {
    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const fileEntry = formData.get('file');
      if (!fileEntry || typeof fileEntry === 'string') {
        return fail(c, 'Missing file field in multipart form data', 400);
      }
      if (fileEntry.size === 0 || fileEntry.size > MAX_BG_UPLOAD_BYTES) {
        return fail(c, 'Background file must be between 1 byte and 10MB', 400);
      }
      mimeType = fileEntry.type || '';
      buffer = Buffer.from(await fileEntry.arrayBuffer());
    } else {
      const body = (await c.req.json()) as {
        dataUrl?: string;
        filename?: string;
      };
      if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:')) {
        const match = body.dataUrl.match(/^data:([^;]+);base64,(.+)$/is);
        if (!match) {
          return fail(c, 'Invalid dataUrl format', 400);
        }
        mimeType = match[1];
        const base64Payload = match[2].replace(/\s+/g, '');
        if (
          base64Payload.length >
          Math.ceil((MAX_BG_UPLOAD_BYTES * 4) / 3) + 16
        ) {
          return fail(c, 'Background file must be between 1 byte and 10MB', 400);
        }
        buffer = Buffer.from(base64Payload, 'base64');
      } else {
        return fail(c, 'Expected multipart file or JSON dataUrl', 400);
      }
    }
  } catch {
    return fail(c, 'Failed to parse upload payload', 400);
  }

  if (!buffer || buffer.length === 0 || buffer.length > MAX_BG_UPLOAD_BYTES) {
    return fail(c, 'Background file must be between 1 byte and 10MB', 400);
  }

  const ext = detectBackgroundExtension(buffer, mimeType);
  if (!ext) {
    return fail(
      c,
      'Unsupported image format (allowed: png, jpg, webp, avif, gif)',
      400
    );
  }

  fs.mkdirSync(BACKGROUNDS_DIR, { recursive: true });
  const filename = `bg_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const destPath = path.join(BACKGROUNDS_DIR, filename);
  await fs.promises.writeFile(destPath, buffer);

  const uploadedAt = new Date().toISOString();
  const payload: UploadedBackgroundDTO = {
    filename,
    url: `/api/v1/assets/backgrounds/${filename}`,
    sizeBytes: buffer.length,
    uploadedAt,
  };

  return ok(c, payload);
});

const listBackgroundsRoute = createRoute({
  method: 'get',
  path: '/assets/backgrounds',
  tags: ['Utilities'],
  summary: 'List uploaded custom background images sorted by newest first',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(
      z.array(UploadedBackgroundSchema),
      'Uploaded background images'
    ),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
  },
});

utilsRouter.openapi(listBackgroundsRoute, (c) => {
  fs.mkdirSync(BACKGROUNDS_DIR, { recursive: true });
  const entries = fs.readdirSync(BACKGROUNDS_DIR, { withFileTypes: true });
  const items: Array<UploadedBackgroundDTO & { mtimeMs: number }> = [];

  for (const entry of entries) {
    if (!entry.isFile() || !BG_FILENAME_REGEX.test(entry.name)) {
      continue;
    }
    const fullPath = resolveSafeBackgroundPath(entry.name);
    if (!fullPath) continue;
    try {
      const stat = fs.statSync(fullPath);
      items.push({
        filename: entry.name,
        url: `/api/v1/assets/backgrounds/${entry.name}`,
        sizeBytes: stat.size,
        uploadedAt: stat.mtime.toISOString(),
        mtimeMs: stat.mtimeMs,
      });
    } catch {
      // skip files that may have been removed concurrently
    }
  }

  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const result: UploadedBackgroundDTO[] = items.map(
    ({ filename, url, sizeBytes, uploadedAt }) => ({
      filename,
      url,
      sizeBytes,
      uploadedAt,
    })
  );

  return ok(c, result);
});

const getBackgroundRoute = createRoute({
  method: 'get',
  path: '/assets/backgrounds/{filename}',
  tags: ['Utilities'],
  summary: 'Serve an uploaded custom background image',
  request: {
    params: z.object({
      filename: z.string().min(1).max(128),
    }),
  },
  responses: {
    200: {
      description: 'Background binary asset',
    },
    400: errorResponse('Invalid filename'),
    404: errorResponse('Background not found'),
  },
});

utilsRouter.openapi(getBackgroundRoute, (c) => {
  const { filename } = c.req.valid('param');
  const fullPath = resolveSafeBackgroundPath(filename);
  if (!fullPath) {
    return fail(c, 'Invalid background filename', 400);
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(fullPath);
  } catch {
    return fail(c, 'Background not found', 404);
  }

  if (!stat.isFile()) {
    return fail(c, 'Background not found', 404);
  }

  const ext = path.extname(filename).toLowerCase();
  const contentType = BG_MIME_BY_EXT[ext] || 'application/octet-stream';
  const stream = fs.createReadStream(fullPath);
  const webStream = Readable.toWeb(stream) as unknown as BodyInit;

  return new Response(webStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(stat.size),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

const deleteBackgroundRoute = createRoute({
  method: 'delete',
  path: '/assets/backgrounds/{filename}',
  tags: ['Utilities'],
  summary: 'Delete an uploaded custom background image',
  middleware: [requireAdminOnly()] as const,
  request: {
    params: z.object({
      filename: z.string().min(1).max(128),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        deleted: z.boolean(),
      }),
      'Background deleted'
    ),
    400: errorResponse('Invalid filename'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Forbidden'),
    404: errorResponse('Background not found'),
  },
});

utilsRouter.openapi(deleteBackgroundRoute, (c) => {
  const { filename } = c.req.valid('param');
  const fullPath = resolveSafeBackgroundPath(filename);
  if (!fullPath) {
    return fail(c, 'Invalid background filename', 400);
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(fullPath);
  } catch {
    return fail(c, 'Background not found', 404);
  }

  if (!stat.isFile()) {
    return fail(c, 'Background not found', 404);
  }

  fs.unlinkSync(fullPath);
  return ok(c, { deleted: true });
});

export default utilsRouter;
