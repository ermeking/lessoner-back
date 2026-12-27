import { z } from 'zod';

export const DEFAULT_SMTP_HOST = 'localhost';
export const DEFAULT_MAIL_FROM = 'Lessoner <no-reply@lessoner.local>';

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    // http(s) only: "localhost:3001" parses as a URL with the scheme "localhost:" and an opaque origin.
    APP_URL: z.url({
      protocol: /^https?$/,
      error: 'APP_URL must be a full http(s) URL, e.g. http://localhost:3001',
    }),
    // Lesson pictures: the import writes them, Caddy serves them at /media.
    MEDIA_DIR: z.string().min(1).default('./media'),
    // Mail: the defaults point at mailpit from docker-compose (see .env.example).
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASS: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(1).optional(),
    // Google sign-in is off until both are set.
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [
          env.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID',
        ],
        message:
          'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together',
      });
    }
    // Letters must not silently go to a local mail catcher in production.
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['SMTP_HOST', 'MAIL_FROM'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required in production`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}
