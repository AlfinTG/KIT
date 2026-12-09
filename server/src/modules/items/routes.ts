import type { FastifyInstance } from 'fastify';
import { itemCreateSchema, itemUpdateSchema, itemScopeSchema } from '@kit/shared';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as items from './service.js';

export async function itemRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/items', async (req) => {
    const q = req.query as { from?: string; to?: string; type?: string; status?: string };
    return { items: await items.listItems(req.userId, q) };
  });

  app.get<{ Params: { id: string } }>('/items/:id', async (req) => items.getItem(req.userId, req.params.id));

  app.post('/items', async (req, reply) => {
    const body = parse(itemCreateSchema, req.body);
    return reply.status(201).send(await items.createItem(req.userId, body, 'manual'));
  });

  app.patch<{ Params: { id: string } }>('/items/:id', async (req) => {
    const body = parse(itemUpdateSchema, req.body);
    return items.updateItem(req.userId, req.params.id, body, 'manual');
  });

  app.post<{ Params: { id: string } }>('/items/:id/complete', async (req) =>
    items.setStatus(req.userId, req.params.id, 'done', 'manual'),
  );

  app.delete<{ Params: { id: string }; Querystring: { scope?: string } }>('/items/:id', async (req) => {
    const scope = parse(itemScopeSchema, req.query.scope ?? 'all');
    await items.deleteItem(req.userId, req.params.id, scope, 'manual');
    return { ok: true };
  });
}
