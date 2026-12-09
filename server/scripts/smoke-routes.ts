/**
 * Boot smoke test: builds the real Fastify app, registers every route, and
 * asserts the finance surface exists and is protected. Catches route
 * registration failures that a type check cannot see.
 */
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';

const app = await buildApp();
await app.ready();

const health = await app.inject({ method: 'GET', url: '/health' });
const guarded = await app.inject({ method: 'GET', url: '/finance/accounts' });
const missing = await app.inject({ method: 'GET', url: '/finance/not-a-route' });

const checks = [
  ['health 200', health.statusCode === 200],
  ['finance route registered', guarded.statusCode === 401],
  ['unknown route 404', missing.statusCode === 404],
] as const;

let failed = false;
for (const [label, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failed = true;
}

await app.close();
await prisma.$disconnect();
process.exit(failed ? 1 : 0);
