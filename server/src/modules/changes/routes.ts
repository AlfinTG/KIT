import type { FastifyInstance } from 'fastify';
import { authenticate } from '../../plugins/auth.js';
import * as changes from './service.js';

export async function changeRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get<{ Querystring: { itemId?: string } }>('/changes', async (req) =>
    ({ changes: await changes.listChanges(req.userId, req.query.itemId) }),
  );

  app.post('/undo', async (req) => changes.undoLastChange(req.userId));
}
