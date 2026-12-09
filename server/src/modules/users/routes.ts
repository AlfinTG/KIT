import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as users from './service.js';

const userUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  timezone: z.string().min(1).optional(),
  locale: z.string().min(2).max(20).optional(),
  onboardingCompleted: z.boolean().optional(),
});

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);

  app.get('/me', async (req) => users.getUser(req.userId));

  app.patch('/me', async (req) => users.updateUser(req.userId, parse(userUpdateSchema, req.body)));
}
