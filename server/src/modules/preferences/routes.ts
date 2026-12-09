import type { FastifyInstance } from 'fastify';
import { preferencesUpdateSchema } from '@kit/shared';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as preferences from './service.js';

export async function preferenceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/preferences', async (req) => preferences.getPreferences(req.userId));

  app.patch('/preferences', async (req) =>
    preferences.updatePreferences(req.userId, parse(preferencesUpdateSchema, req.body)),
  );
}
