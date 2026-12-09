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
  // A closed Fastify instance cannot be reused, so the next test builds its own.
  app = undefined as unknown as FastifyInstance;
});

async function client() {
  app = app ?? (await buildApp());
  await app.ready();
  const email = `hard-${Date.now()}-${Math.random().toString(36).slice(2)}@kit.test`;
  const res = await app.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { email, password: 'Sup3rSecret!23', name: 'Hardening' },
  });
  const body = res.json() as { accessToken: string; user: { id: string } };
  created.push(body.user.id);
  return { userId: body.user.id, auth: { authorization: `Bearer ${body.accessToken}` } };
}

const push = (auth: Record<string, string>, ops: unknown[]) =>
  app.inject({ method: 'POST', url: '/sync/push', headers: auth, payload: { ops } });

const pull = (auth: Record<string, string>, since = 0) =>
  app.inject({ method: 'GET', url: `/sync/pull?since=${since}`, headers: auth });

describe('LWW on push', () => {
  it('ignores a stale op and writes nothing', async () => {
    const { auth } = await client();
    const id = 'lww-item';
    const newer = new Date().toISOString();
    const older = new Date(Date.now() - 60_000).toISOString();

    await push(auth, [
      { opId: 'n1', entity: 'item', kind: 'upsert', id, updatedAt: newer, payload: { type: 'task', title: 'Newer' } },
    ]);
    const stale = await push(auth, [
      { opId: 'n2', entity: 'item', kind: 'upsert', id, updatedAt: older, payload: { type: 'task', title: 'Stale' } },
    ]);

    const result = (stale.json() as { results: { result: { stale?: boolean } }[] }).results[0]?.result;
    expect(result?.stale).toBe(true);
    const row = await prisma.item.findUniqueOrThrow({ where: { id } });
    expect(row.title).toBe('Newer');
  });

  it('applies a newer op', async () => {
    const { auth } = await client();
    const id = 'lww-item-2';
    await push(auth, [
      { opId: 'o1', entity: 'item', kind: 'upsert', id, updatedAt: new Date(Date.now() - 60_000).toISOString(), payload: { type: 'task', title: 'Old' } },
    ]);
    await push(auth, [
      { opId: 'o2', entity: 'item', kind: 'upsert', id, updatedAt: new Date().toISOString(), payload: { type: 'task', title: 'Fresh' } },
    ]);

    const row = await prisma.item.findUniqueOrThrow({ where: { id } });
    expect(row.title).toBe('Fresh');
  });
});

describe('tenant isolation', () => {
  it('refuses a push against another user\'s item and never returns their rows', async () => {
    const a = await client();
    const b = await client();

    const aPush = await push(a.auth, [
      { opId: 'a1', entity: 'item', kind: 'upsert', id: 'a-owned', updatedAt: new Date().toISOString(), payload: { type: 'task', title: 'A secret' } },
    ]);
    const aItemId = (aPush.json() as { results: { result: { id: string } }[] }).results[0]?.result.id as string;

    const attack = await push(b.auth, [
      { opId: 'b1', entity: 'item', kind: 'upsert', id: aItemId, updatedAt: new Date().toISOString(), payload: { type: 'task', title: 'hijacked' } },
    ]);
    expect(attack.statusCode).toBeGreaterThanOrEqual(400);

    const stolen = await prisma.item.findUniqueOrThrow({ where: { id: aItemId } });
    expect(stolen.title).toBe('A secret');
    expect(stolen.userId).toBe(a.userId);

    const bPull = await pull(b.auth);
    expect((bPull.json() as { items: unknown[] }).items).toHaveLength(0);
  });
});

describe('transactions in pull', () => {
  it('returns a pushed transaction and the recomputed balance', async () => {
    const { userId, auth } = await client();
    const account = await prisma.account.create({ data: { userId, name: 'Cash', type: 'cash' } });

    await push(auth, [
      {
        opId: 't1',
        entity: 'transaction',
        kind: 'upsert',
        id: 'txn-x',
        updatedAt: new Date().toISOString(),
        payload: { accountId: account.id, type: 'expense', amountMinor: 25000, occurredAtUtc: new Date().toISOString() },
      },
    ]);

    const body = (await pull(auth)).json() as {
      transactions: { amountMinor: number; syncSeq: number | null }[];
      balances: { id: string; balanceMinor: number }[];
    };

    expect(body.transactions).toHaveLength(1);
    expect(body.transactions[0]?.syncSeq).toBeGreaterThan(0);
    expect(body.balances.find((b) => b.id === account.id)?.balanceMinor).toBe(-25000);
  });
});
