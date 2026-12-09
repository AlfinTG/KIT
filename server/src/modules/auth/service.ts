import argon2 from 'argon2';
import { OAuth2Client } from 'google-auth-library';
import type { z } from 'zod';
import type { loginSchema, signupSchema } from '@kit/shared';
import { prisma } from '../../db.js';
import { env } from '../../env.js';
import { conflict, unauthorized } from '../../lib/errors.js';
import { hashRefreshToken, newRefreshToken, signAccessToken } from '../../lib/jwt.js';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  timezone: string;
  locale: string;
  onboardingCompleted: boolean;
}

/** Explicit whitelist: never serialise the whole Prisma row (it holds passwordHash). */
function toPublicUser(user: PublicUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    locale: user.locale,
    onboardingCompleted: user.onboardingCompleted,
  };
}

async function issueTokens(user: PublicUser): Promise<AuthTokens> {
  const accessToken = await signAccessToken({ sub: user.id, email: user.email });
  const { token, hash } = newRefreshToken();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.refreshToken.create({ data: { userId: user.id, tokenHash: hash, expiresAt } });
  return { accessToken, refreshToken: token, user: toPublicUser(user) };
}

export async function signup(input: z.infer<typeof signupSchema>): Promise<AuthTokens> {
  const existing = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (existing) throw conflict('An account with this email already exists');

  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
  const user = await prisma.user.create({
    data: {
      email: input.email.toLowerCase(),
      name: input.name,
      passwordHash,
      timezone: input.timezone,
      locale: input.locale,
      preferences: { create: {} },
    },
  });
  return issueTokens(user);
}

export async function login(input: z.infer<typeof loginSchema>): Promise<AuthTokens> {
  const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (!user?.passwordHash) throw unauthorized('Invalid email or password');
  const ok = await argon2.verify(user.passwordHash, input.password);
  if (!ok) throw unauthorized('Invalid email or password');
  return issueTokens(user);
}

export async function loginWithGoogle(idToken: string): Promise<AuthTokens> {
  if (!env.GOOGLE_CLIENT_ID) throw unauthorized('Google sign-in is not configured');
  const client = new OAuth2Client(env.GOOGLE_CLIENT_ID);
  const ticket = await client.verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_ID });
  const payload = ticket.getPayload();
  if (!payload?.sub || !payload.email) throw unauthorized('Invalid Google token');

  let user = await prisma.user.findFirst({
    where: { OR: [{ googleSub: payload.sub }, { email: payload.email.toLowerCase() }] },
  });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: payload.email.toLowerCase(),
        name: payload.name ?? payload.email.split('@')[0] ?? 'Friend',
        googleSub: payload.sub,
        preferences: { create: {} },
      },
    });
  } else if (!user.googleSub) {
    user = await prisma.user.update({ where: { id: user.id }, data: { googleSub: payload.sub } });
  }
  return issueTokens(user);
}

/** Rotates a refresh token: old one is revoked, a new pair is issued. */
export async function refresh(refreshTokenRaw: string): Promise<AuthTokens> {
  const hash = hashRefreshToken(refreshTokenRaw);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hash }, include: { user: true } });
  if (!stored || stored.revoked || stored.expiresAt < new Date()) {
    throw unauthorized('Refresh token is invalid or expired');
  }
  await prisma.refreshToken.update({ where: { id: stored.id }, data: { revoked: true } });
  return issueTokens(stored.user);
}

export async function me(userId: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw unauthorized('User not found');
  return toPublicUser(user);
}

export async function logout(refreshTokenRaw: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashRefreshToken(refreshTokenRaw) },
    data: { revoked: true },
  });
}
