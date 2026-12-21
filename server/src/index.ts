import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Scalar } from '@scalar/hono-api-reference';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { seedIfEmpty } from './db/seed.js';
import { attachAuth, fail } from './middleware/auth.js';
import authRouter from './routes/auth.js';
import groupsRouter from './routes/groups.js';
import healthRouter from './routes/health.js';
import keysRouter from './routes/keys.js';
import linksRouter from './routes/links.js';
import { createOpenAPIApp } from './routes/openapi.js';
import serversRouter from './routes/servers.js';
import settingsRouter from './routes/settings.js';
import syncRouter from './routes/sync.js';
import systemRouter from './routes/system.js';
import utilsRouter from './routes/utils.js';
import {
  startHealthScheduler,
  stopHealthScheduler,
} from './services/health.js';
import {
  startServerMonitorScheduler,
  stopServerMonitorScheduler,
} from './services/sshManager.js';
import { attachSshTerminalWebSocket } from './services/sshTerminal.js';

const app = createOpenAPIApp();

// OpenAPI security schemes
app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT or FlyNav API Key (fnk_live_...)',
});

app.openAPIRegistry.registerComponent('securitySchemes', 'ApiKeyAuth', {
  type: 'apiKey',
  in: 'header',
  name: 'X-API-Key',
});

// Global CORS (dev & cross-origin friendly)
app.use(
  '/api/*',
  cors({
    origin: (origin) => origin || '*',
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
    maxAge: 86400,
  })
);

// Resolve auth principal for every API request
app.use('/api/v1/*', attachAuth);

// Mount all API v1 routes
app.route('/api/v1', authRouter);
app.route('/api/v1', groupsRouter);
app.route('/api/v1', linksRouter);
app.route('/api/v1', keysRouter);
app.route('/api/v1', syncRouter);
app.route('/api/v1', utilsRouter);
app.route('/api/v1', healthRouter);
app.route('/api/v1', settingsRouter);
app.route('/api/v1', systemRouter);
app.route('/api/v1', serversRouter);

// OpenAPI 3.1 JSON & Scalar interactive API reference
app.doc31('/api/v1/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'FlyNav API',
    version: '1.0.0',
    description:
      'Personal Bento Navigation & HomeLab Workspace API with JWT + Scoped API Key auth, site metadata auto-fetch, health probes, declarative sync, and real-time host metrics.',
  },
  servers: [{ url: '/', description: 'Current server' }],
});

app.get(
  '/docs',
  Scalar({
    url: '/api/v1/openapi.json',
    pageTitle: 'FlyNav API Reference',
  })
);

// Unified API 404
app.all('/api/*', (c) => fail(c, 'API endpoint not found', 404));

// Production SPA static hosting when dist/client/index.html is built
function resolveClientDistDir(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'dist/client'),
    path.resolve(currentDir, '../../../client'),
    path.resolve(currentDir, '../../../../dist/client'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

const clientDistDir = resolveClientDistDir();
if (clientDistDir) {
  const relativeRoot = path.relative(process.cwd(), clientDistDir) || '.';
  const indexHtmlPath = path.join(clientDistDir, 'index.html');

  app.use('*', serveStatic({ root: relativeRoot }));

  app.get('*', (c) => {
    if (c.req.path.startsWith('/api') || c.req.path.startsWith('/docs')) {
      return c.notFound();
    }
    const html = fs.readFileSync(indexHtmlPath, 'utf-8');
    return c.html(html);
  });
}

// Global error handler
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json(
      { code: err.status, message: err.message, data: null },
      err.status
    );
  }
  console.error('[FlyNav] Unhandled error:', err);
  const message =
    process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err instanceof Error
        ? err.message
        : 'Internal server error';
  return fail(c, message, 500);
});

// Bootstrap database seed & background schedulers
seedIfEmpty();
startHealthScheduler();
startServerMonitorScheduler();

const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOST || '0.0.0.0';

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(`[FlyNav] Server listening on http://${hostname}:${info.port}`);
    console.log(`[FlyNav] API Docs available at http://${hostname}:${info.port}/docs`);
    if (clientDistDir) {
      console.log(`[FlyNav] Serving frontend static bundle from ${clientDistDir}`);
    }
  }
);

const sshWss = attachSshTerminalWebSocket(server);

function shutdown() {
  stopHealthScheduler();
  stopServerMonitorScheduler();
  sshWss.close();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export default app;
