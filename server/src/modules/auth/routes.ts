import type { FastifyInstance } from 'fastify';
import { googleLoginSchema, loginSchema, refreshSchema, signupSchema } from '@kit/shared';
import { parse } from '../../lib/validate.js';
import { authenticate } from '../../plugins/auth.js';
import * as auth from './service.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/auth/signup', limit, async (req, reply) => {
    const body = parse(signupSchema, req.body);
    return reply.status(201).send(await auth.signup(body));
  });

  app.post('/auth/login', limit, async (req) => {
    const body = parse(loginSchema, req.body);
    return auth.login(body);
  });

  app.post('/auth/google', limit, async (req) => {
    const body = parse(googleLoginSchema, req.body);
    return auth.loginWithGoogle(body.idToken);
  });

  app.post('/auth/refresh', limit, async (req) => {
    const body = parse(refreshSchema, req.body);
    return auth.refresh(body.refreshToken);
  });

  app.post('/auth/logout', limit, async (req) => {
    const body = parse(refreshSchema, req.body);
    await auth.logout(body.refreshToken);
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: authenticate }, async (req) => {
    return auth.me(req.userId);
  });
}
