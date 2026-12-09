import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Creates a throwaway SQLite schema once per vitest run. */
export default function globalSetup(): void {
  const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  execSync('npx prisma db push --skip-generate --force-reset', {
    cwd,
    env: { ...process.env, DATABASE_URL: 'file:./test.db' },
    stdio: 'pipe',
  });
}
