import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { env } from './env.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { authRoutes } from './modules/auth/routes.js';
import { userRoutes } from './modules/users/routes.js';
import { itemRoutes } from './modules/items/routes.js';
import { preferenceRoutes } from './modules/preferences/routes.js';
import { memoryRoutes } from './modules/memory/routes.js';
import { changeRoutes } from './modules/changes/routes.js';
import { syncRoutes } from './modules/sync/routes.js';
import { pushRoutes } from './modules/push/routes.js';
import { exportRoutes } from './modules/export/routes.js';
import { assistantRoutes } from './assistant/routes.js';
import { financeRoutes } from './modules/finance/routes.js';
import { syncPushRoutes } from './sync/routes.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV === 'development' ? { level: 'info' } : { level: 'warn' },
    trustProxy: true,
    bodyLimit: 1_000_000,
  });

  await app.register(cors, { origin: true, credentials: true });
  await app.register(multipart, { limits: { fileSize: 12 * 1024 * 1024 } });
  await app.register(rateLimit, { global: false });
  registerErrorHandler(app);

  app.get('/health', async () => ({ ok: true, uptime: process.uptime() }));

  await app.register(authRoutes);
  await app.register(userRoutes);
  await app.register(itemRoutes);
  await app.register(preferenceRoutes);
  await app.register(memoryRoutes);
  await app.register(changeRoutes);
  await app.register(syncRoutes);
  await app.register(pushRoutes);
  await app.register(exportRoutes);
  await app.register(assistantRoutes);
  await app.register(financeRoutes);
  await app.register(syncPushRoutes);

  return app;
}
