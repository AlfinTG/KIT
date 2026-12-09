import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { cleanupUser, createTestUser } from './helpers.js';
import type { FastifyInstance } from 'fastify';

const created: string[] = [];
let app: FastifyInstance;

afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
  await app?.close();
});

async function setup() {
  app = await buildApp();
  await app.ready();

  // Real signup, so the token is minted exactly as production mints it.
  const email = `sync-${Date.now()}-${Math.random().toString(36).slice(2)}@kit.test`;
  const res = await app.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { email, password: 'Sup3rSecret!23', name: 'Sync User' },
  });
  const body = res.json() as { accessToken?: string; user?: { id: string } };
  const userId = body.user?.id as string;
  created.push(userId);

  const auth = { authorization: `Bearer ${body.accessToken}` };
  return { user: { id: userId }, auth };
}

const itemOp = (over: Record<string, unknown> = {}) => ({
  opId: `op-${Math.random().toString(36).slice(2)}`,
  entity: 'item',
  kind: 'upsert',
  id: `client-${Math.random().toString(36).slice(2)}`,
  updatedAt: new Date().toISOString(),
  payload: { type: 'task', title: 'Offline task' },
  ...over,
});

describe('POST /sync/push', () => {
  it('stores a pushed item once and logs source manual', async () => {
    const { user, auth } = await setup();
    const res = await app.inject({ method: 'POST', url: '/sync/push', headers: auth, payload: { ops: [itemOp()] } });
    expect(res.statusCode).toBe(200);

    expect(await prisma.item.count({ where: { userId: user.id } })).toBe(1);
    const log = await prisma.changeLog.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
    expect(log?.action).toBe('create');
    expect(log?.source).toBe('manual');
  });

  it('treats a repeated opId as a no-op, including for an expense balance', async () => {
    const { user, auth } = await setup();
    const account = await prisma.account.create({ data: { userId: user.id, name: 'Cash', type: 'cash' } });
    const op = {
      opId: 'same-op',
      entity: 'transaction',
      kind: 'upsert',
      id: 'txn-1',
      updatedAt: new Date().toISOString(),
      payload: { accountId: account.id, type: 'expense', amountMinor: 45000, occurredAtUtc: new Date().toISOString() },
    };

    const first = await app.inject({ method: 'POST', url: '/sync/push', headers: auth, payload: { ops: [op] } });
    const second = await app.inject({ method: 'POST', url: '/sync/push', headers: auth, payload: { ops: [op] } });

    expect(first.statusCode).toBe(200);
    expect((second.json() as { results: { replayed: boolean }[] }).results[0]?.replayed).toBe(true);
    expect(await prisma.transaction.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.changeLog.count({ where: { userId: user.id } })).toBe(1);
    const after = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(after.balanceMinor).toBe(-45000);
  });

  it('rejects an updatedAt far in the future', async () => {
    const { auth } = await setup();
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const res = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: auth,
      payload: { ops: [itemOp({ updatedAt: future })] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/clock/i);
  });
});

describe('GET /sync/pull', () => {
  it('returns a late-committed row and keeps the cursor monotonic', async () => {
    const { auth } = await setup();
    // A commits first but claims the later timestamp.
    await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: auth,
      payload: { ops: [itemOp({ opId: 'a', payload: { type: 'task', title: 'A' }, updatedAt: new Date(Date.now() - 60_000).toISOString() })] },
    });
    const mid = await app.inject({ method: 'GET', url: '/sync/pull?since=0', headers: auth });
    const cursor = (mid.json() as { cursor: number }).cursor;

    // B commits later (slow device) carrying an earlier timestamp.
    await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: auth,
      payload: { ops: [itemOp({ opId: 'b', payload: { type: 'task', title: 'B' }, updatedAt: new Date(Date.now() - 120_000).toISOString() })] },
    });

    const after = await app.inject({ method: 'GET', url: `/sync/pull?since=${cursor}`, headers: auth });
    const body = after.json() as { items: { title: string }[]; cursor: number };
    expect(body.items.map((i) => i.title)).toEqual(['B']);
    expect(body.cursor).toBeGreaterThan(cursor);
  });

  it('returns a tombstone after a delete op', async () => {
    const { auth } = await setup();
    const push = await app.inject({ method: 'POST', url: '/sync/push', headers: auth, payload: { ops: [itemOp({ opId: 'c' })] } });
    const itemId = (push.json() as { results: { result: { id: string } }[] }).results[0]?.result.id as string;

    await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: auth,
      payload: { ops: [{ opId: 'd', entity: 'item', kind: 'delete', id: itemId, updatedAt: new Date().toISOString() }] },
    });

    const pull = await app.inject({ method: 'GET', url: '/sync/pull?since=0', headers: auth });
    const body = pull.json() as { deleted: string[] };
    expect(body.deleted).toContain(itemId);
  });
});
