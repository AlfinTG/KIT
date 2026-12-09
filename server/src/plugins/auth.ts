import type { FastifyReply, FastifyRequest } from 'fastify';
import { verifyAccessToken } from '../lib/jwt.js';
import { unauthorized } from '../lib/errors.js';

/** Resolves the Bearer access token into `request.userId`. */
export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized('Missing bearer token');
  try {
    const claims = await verifyAccessToken(header.slice(7));
    request.userId = claims.sub;
  } catch {
    throw unauthorized('Invalid or expired token');
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}
