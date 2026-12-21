import { createRoute } from '@hono/zod-openapi';
import { ok, requireAdminOnly } from '../middleware/auth.js';
import { getSystemMetrics } from '../services/systemMetrics.js';
import {
  createOpenAPIApp,
  errorResponse,
  jsonResponse,
  SystemMetricsSchema,
} from './openapi.js';

const systemRouter = createOpenAPIApp();

const getMetricsRoute = createRoute({
  method: 'get',
  path: '/system/metrics',
  tags: ['System'],
  summary: 'Get real-time host/container CPU, memory, disk, Docker, and service health metrics (Admin only)',
  middleware: [requireAdminOnly()] as const,
  responses: {
    200: jsonResponse(SystemMetricsSchema, 'Real-time system metrics'),
    401: errorResponse('Unauthorized'),
    403: errorResponse('Admin session required'),
  },
});

systemRouter.openapi(getMetricsRoute, async (c) => {
  const metrics = await getSystemMetrics();
  return ok(c, metrics);
});

export default systemRouter;
