import type { FastifyInstance } from 'fastify';
import { syncPullSchema } from '@kit/shared';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as sync from './service.js';

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.post('/sync/pull', async (req) => sync.pull(req.userId, parse(syncPullSchema, req.body ?? {})));
}
