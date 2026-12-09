/**
 * End-to-end finance smoke test over the real HTTP surface: signup, default
 * account, expense, balance change, budget, safe-to-spend, void, cleanup.
 */
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';

const app = await buildApp();
await app.ready();

const email = `smoke-${Date.now()}@example.com`;
const results: Array<[string, boolean, unknown?]> = [];
const check = (label: string, ok: boolean, detail?: unknown) => results.push([label, ok, detail]);

const signup = await app.inject({
  method: 'POST',
  url: '/auth/signup',
  payload: { email, password: 'Sup3rSecret!23', name: 'Smoke' },
});
const signupBody = signup.json() as {
  accessToken?: string;
  tokens?: { accessToken?: string };
  user?: { id: string };
};
const token = signupBody.accessToken ?? signupBody.tokens?.accessToken;
const userId = signupBody.user?.id;
check('signup 201', signup.statusCode === 201, signup.statusCode);
check('signup returns access token', Boolean(token));
if (!token || !userId) {
  console.log(results);
  process.exit(1);
}

const auth = { authorization: `Bearer ${token}` };

const accounts = await app.inject({ method: 'GET', url: '/finance/accounts', headers: auth });
const accountList = accounts.json() as { accounts: Array<{ id: string; balanceMinor: number }>; totalMinor: number };
check('GET /finance/accounts 200', accounts.statusCode === 200, accounts.statusCode);
check('default cash account exists', accountList.accounts.length === 1, accountList.accounts.length);

const cashId = accountList.accounts[0]?.id as string;

const created = await app.inject({
  method: 'POST',
  url: '/finance/transactions',
  headers: auth,
  payload: { accountId: cashId, type: 'expense', amountMinor: 45000, merchant: 'Groceries' },
});
check('POST /finance/transactions 201', created.statusCode === 201, created.statusCode);
const txnId = (created.json() as { id: string }).id;

const afterSpend = await app.inject({ method: 'GET', url: '/finance/accounts', headers: auth });
const afterBody = afterSpend.json() as { totalMinor: number };
check('balance reflects the expense', afterBody.totalMinor === -45000, afterBody.totalMinor);

const categories = await app.inject({ method: 'GET', url: '/finance/categories', headers: auth });
check('default categories seeded', (categories.json() as { categories: unknown[] }).categories.length === 9);

const budget = await app.inject({
  method: 'PUT',
  url: '/finance/budget',
  headers: auth,
  payload: { amountMinor: 500000, period: 'week' },
});
check('PUT /finance/budget created', budget.statusCode === 201, budget.statusCode);

const safe = await app.inject({ method: 'GET', url: '/finance/safe-to-spend?period=week', headers: auth });
const safeBody = safe.json() as { safeToSpendMinor: number };
check('safe-to-spend is a number', typeof safeBody.safeToSpendMinor === 'number', safeBody);

const summary = await app.inject({ method: 'GET', url: '/finance/summary?period=week', headers: auth });
check('summary reports the spend', (summary.json() as { spentMinor: number }).spentMinor === 45000);

const voided = await app.inject({ method: 'DELETE', url: `/finance/transactions/${txnId}`, headers: auth });
check('DELETE voids the transaction', voided.statusCode === 200, voided.statusCode);

const restored = await app.inject({ method: 'GET', url: '/finance/accounts', headers: auth });
check('void restores the balance', (restored.json() as { totalMinor: number }).totalMinor === 0);

const rejected = await app.inject({
  method: 'POST',
  url: '/finance/transactions',
  headers: auth,
  payload: { accountId: cashId, type: 'expense', amountMinor: -5 },
});
check('rejects a negative amount', rejected.statusCode === 400, rejected.statusCode);

let failed = false;
for (const [label, ok, detail] of results) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  -> ${JSON.stringify(detail)}`}`);
  if (!ok) failed = true;
}

await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
await app.close();
await prisma.$disconnect();
process.exit(failed ? 1 : 0);
