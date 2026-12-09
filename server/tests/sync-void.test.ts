import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { cleanupUser } from './helpers.js';

let app: FastifyInstance;
const created: string[] = [];

afterEach(async () => {
  for (const id of created.splice(0)) await cleanupUser(id);
  if (app) await app.close();
  app = undefined as unknown as FastifyInstance;
});

async function client() {
  app = (await buildApp());
  await app.ready();
  const email = `void-${Date.now()}-${Math.random().toString(36).slice(2)}@kit.test`;
  const res = await app.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { email, password: 'Sup3rSecret!23', name: 'Void' },
  });
  const body = res.json() as { accessToken: string; user: { id: string } };
  created.push(body.user.id);
  return { userId: body.user.id, auth: { authorization: `Bearer ${body.accessToken}` } };
}

const push = (auth: Record<string, string>, ops: unknown[]) =>
  app.inject({ method: 'POST', url: '/sync/push', headers: auth, payload: { ops } });

describe('void propagation', () => {
  it('void beats a stale concurrent edit, restores the balance once, and is visible to another device', async () => {
    const { userId, auth } = await client();
    const account = await prisma.account.create({ data: { userId, name: 'Cash', type: 'cash' } });

    const created_ = await push(auth, [
      {
        opId: 'e1',
        entity: 'transaction',
        kind: 'upsert',
        id: 'txn-void-1',
        updatedAt: new Date(Date.now() - 120_000).toISOString(),
        payload: { accountId: account.id, type: 'expense', amountMinor: 45000, occurredAtUtc: new Date().toISOString() },
      },
    ]);
    const txnId = (created_.json() as { results: { result: { id: string } }[] }).results[0]?.result.id as string;
    expect((await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).balanceMinor).toBe(-45000);

    // Device A voids with a later timestamp.
    await push(auth, [
      { opId: 'v1', entity: 'transaction', kind: 'delete', id: txnId, updatedAt: new Date().toISOString() },
    ]);
    expect((await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).balanceMinor).toBe(0);

    // Device B was offline and replays a stale edit; it must lose to the void.
    const stale = await push(auth, [
      {
        opId: 'e2',
        entity: 'transaction',
        kind: 'upsert',
        id: txnId,
        updatedAt: new Date(Date.now() - 300_000).toISOString(),
        payload: { accountId: account.id, type: 'expense', amountMinor: 99900, occurredAtUtc: new Date().toISOString() },
      },
    ]);
    const rejected = (stale.json() as { results: { result: { rejected?: string } }[] }).results[0]?.result;
    expect(rejected?.rejected).toBe('voided');

    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: txnId } });
    expect(row.status).toBe('void');
    expect(row.amountMinor).toBe(45000);
    expect((await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).balanceMinor).toBe(0);

    // A second device pulling sees the void and the restored balance.
    const pull = await app.inject({ method: 'GET', url: '/sync/pull?since=0', headers: auth });
    const body = pull.json() as {
      transactions: { id: string; status: string }[];
      balances: { id: string; balanceMinor: number }[];
    };
    expect(body.transactions.find((t) => t.id === txnId)?.status).toBe('void');
    expect(body.balances.find((b) => b.id === account.id)?.balanceMinor).toBe(0);
  });
});
