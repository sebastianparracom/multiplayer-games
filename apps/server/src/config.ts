import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** postgres://… in production; "pglite:memory" or "pglite:<dir>" for local dev and tests. */
  DATABASE_URL: z.string().default('pglite:./.data/pglite'),
  /** Public origin of the app, e.g. https://games.example.com (used for CSRF checks). */
  APP_ORIGIN: z.string().url().default('http://localhost:5173'),
  SESSION_SECRET: z.string().min(32).default('dev-only-secret-change-me-dev-only-secret'),
  R2_ACCOUNT_ID: optional,
  R2_ACCESS_KEY_ID: optional,
  R2_SECRET_ACCESS_KEY: optional,
  R2_BUCKET: optional,
  /** Public base URL for uploaded images, e.g. https://media.example.com */
  MEDIA_BASE_URL: optional,
  SUPERADMIN_EMAIL: optional,
  SUPERADMIN_PASSWORD: optional,
  /** Folder with the built web app; empty disables static serving (dev uses Vite). */
  WEB_DIST: optional,
});

export type Config = z.infer<typeof envSchema> & { mediaEnabled: boolean; isProd: boolean };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.parse(env);
  if (parsed.NODE_ENV === 'production' && parsed.SESSION_SECRET.startsWith('dev-only')) {
    throw new Error('SESSION_SECRET must be set in production');
  }
  const mediaEnabled = !!(
    parsed.R2_ACCOUNT_ID &&
    parsed.R2_ACCESS_KEY_ID &&
    parsed.R2_SECRET_ACCESS_KEY &&
    parsed.R2_BUCKET &&
    parsed.MEDIA_BASE_URL
  );
  return { ...parsed, mediaEnabled, isProd: parsed.NODE_ENV === 'production' };
}
