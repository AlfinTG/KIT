import type { FastifyInstance } from 'fastify';
import { authenticate } from '../../plugins/auth.js';
import { parse } from '../../lib/validate.js';
import { z } from 'zod';
import { deleteAccount, exportIcs, exportJson } from './service.js';

export async function exportRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/export/json', async (req, reply) => {
    const data = await exportJson(req.userId);
    void reply.header('content-disposition', 'attachment; filename="kit-export.json"');
    return data;
  });

  app.get('/export/ics', async (req, reply) => {
    const ics = await exportIcs(req.userId);
    void reply.header('content-type', 'text/calendar; charset=utf-8');
    void reply.header('content-disposition', 'attachment; filename="kit-calendar.ics"');
    return ics;
  });

  app.delete('/account', async (req) => {
    const body = parse(z.object({ confirm: z.literal('DELETE') }), req.body);
    void body;
    await deleteAccount(req.userId);
    return { ok: true };
  });
}
