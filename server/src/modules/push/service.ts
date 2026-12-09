import type { z } from 'zod';
import type { pushTokenSchema } from '@kit/shared';
import { env } from '../../env.js';
import { prisma } from '../../db.js';

export async function registerToken(userId: string, input: z.infer<typeof pushTokenSchema>): Promise<void> {
  // A device token is globally unique; re-registering it moves it to the current user.
  await prisma.devicePushToken.upsert({
    where: { token: input.token },
    update: { userId, platform: input.platform },
    create: { userId, token: input.token, platform: input.platform },
  });
}

export async function removeToken(userId: string, token: string): Promise<void> {
  await prisma.devicePushToken.deleteMany({ where: { userId, token } });
}

export async function listTokens(userId: string): Promise<{ token: string; platform: string }[]> {
  return prisma.devicePushToken.findMany({ where: { userId }, select: { token: true, platform: true } });
}

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
}

/**
 * Sends via Expo's push service, which fans out to FCM/APNs. Failures are logged
 * and swallowed: a push outage must never break the scheduler, and the on-device
 * notification is the primary delivery path anyway.
 */
export async function sendPush(messages: PushMessage[]): Promise<void> {
  if (messages.length === 0) return;
  try {
    const res = await fetch(env.EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.warn(JSON.stringify({ evt: 'push.failed', status: res.status }));
  } catch (err) {
    console.warn(JSON.stringify({ evt: 'push.error', message: err instanceof Error ? err.message : 'unknown' }));
  }
}

export async function pushToUser(
  userId: string,
  title: string,
  body: string,
  data?: Record<string, unknown>,
): Promise<void> {
  const tokens = await listTokens(userId);
  await sendPush(tokens.map((t) => ({ to: t.token, title, body, data, sound: 'default' as const })));
}
