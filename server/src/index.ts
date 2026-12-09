import { buildApp } from './app.js';
import { env } from './env.js';
import { prisma } from './db.js';
import { startJobs, stopJobs } from './jobs/scheduler.js';

async function main(): Promise<void> {
  const app = await buildApp();
  try {
    await app.listen({ port: env.PORT, host: env.HOST });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }

  // Jobs follow the server: one box runs both; a scaled API sets JOBS_ENABLED=false.
  if (env.JOBS_ENABLED) startJobs();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    stopJobs();
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
