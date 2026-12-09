import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().default('file:./dev.db'),
  JWT_ACCESS_SECRET: z.string().default('dev-access-secret-change-me'),
  JWT_REFRESH_SECRET: z.string().default('dev-refresh-secret-change-me'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().default(30),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  LLM_PROVIDER: z.enum(['openai-compatible', 'ollama', 'mock']).default('ollama'),
  LLM_MODEL: z.string().default('qwen2.5:7b'),
  LLM_BASE_URL: z.string().default('http://localhost:11434/v1'),
  LLM_API_KEY: z.string().optional().default(''),
  LLM_TIMEOUT_MS: z.coerce.number().default(60_000),
  LLM_MAX_RETRIES: z.coerce.number().default(3),
  STT_PROVIDER: z.enum(['whisper', 'none']).default('whisper'),
  STT_BASE_URL: z.string().default('https://api.openai.com/v1'),
  STT_API_KEY: z.string().optional().default(''),
  STT_MODEL: z.string().default('whisper-1'),
  EXPO_PUSH_URL: z.string().default('https://exp.host/--/api/v2/push/send'),
  JOBS_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v !== 'false'),
});

export const env = envSchema.parse(process.env);
export type Env = z.infer<typeof envSchema>;
