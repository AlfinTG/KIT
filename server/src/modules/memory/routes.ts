import type { FastifyInstance } from 'fastify';
import { memoryFactCreateSchema, memoryFactUpdateSchema } from '@kit/shared';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as memory from './service.js';

export async function memoryRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/memory', async (req) => ({ facts: await memory.listMemory(req.userId) }));

  app.post('/memory', async (req, reply) =>
    reply.status(201).send(await memory.upsertMemory(req.userId, parse(memoryFactCreateSchema, req.body))),
  );

  app.patch<{ Params: { id: string } }>('/memory/:id', async (req) =>
    memory.updateMemory(req.userId, req.params.id, parse(memoryFactUpdateSchema, req.body)),
  );

  app.delete<{ Params: { id: string } }>('/memory/:id', async (req) => {
    await memory.deleteMemory(req.userId, req.params.id);
    return { ok: true };
  });
}
