// Must run before anything imports the Prisma client: prisma reads DATABASE_URL
// at construction, and dotenv (loaded by src/env.ts) never overrides an existing var.
process.env.DATABASE_URL = 'file:./test.db';
process.env.NODE_ENV = 'test';
process.env.JOBS_ENABLED = 'false';
process.env.LLM_PROVIDER = 'mock';
