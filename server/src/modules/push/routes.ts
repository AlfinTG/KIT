import type { FastifyInstance } from 'fastify';
import { pushTokenSchema } from '@kit/shared';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as push from './service.js';

export async function pushRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.post('/push/register', async (req, reply) => {
    await push.registerToken(req.userId, parse(pushTokenSchema, req.body));
    return reply.status(201).send({ ok: true });
  });

  app.delete('/push/register', async (req) => {
    const body = parse(pushTokenSchema, req.body);
    await push.removeToken(req.userId, body.token);
    return { ok: true };
  });
}
