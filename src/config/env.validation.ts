import { z } from 'zod';

const baseEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  JWT_ISSUER: z.string().min(1).default('billiard-crm-api'),
  JWT_AUDIENCE: z.string().min(1).default('billiard-crm-client'),
  REFRESH_REUSE_GRACE_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(60_000)
    .default(5000),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  TOKEN_CLEANUP_ENABLED: z.enum(['true', 'false']).optional(),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().email().default('noreply@billiard-crm.local'),
  PAYMENT_PROVIDER: z
    .enum(['stub', 'stripe', 'liqpay', 'wayforpay'])
    .default('stub'),
  PAYMENT_API_KEY: z.string().optional().default(''),
  PAYMENT_WEBHOOK_SECRET: z
    .string()
    .default('stub-webhook-secret-change-me-32-bytes-minimum'),
  PAYMENT_HOLD_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(15),
  PAYMENT_CURRENCY: z
    .string()
    .length(3)
    .transform(val => val.toUpperCase())
    .default('UAH'),
  PAYMENT_RECONCILE_ENABLED: z.enum(['true', 'false']).optional(),
});

const envSchema = baseEnvSchema
  .transform(data => ({
    ...data,
    COOKIE_SECURE:
      data.COOKIE_SECURE !== undefined
        ? data.COOKIE_SECURE === 'true'
        : data.NODE_ENV === 'production',
    TOKEN_CLEANUP_ENABLED:
      data.TOKEN_CLEANUP_ENABLED !== undefined
        ? data.TOKEN_CLEANUP_ENABLED === 'true'
        : data.NODE_ENV !== 'test',
    PAYMENT_RECONCILE_ENABLED:
      data.PAYMENT_RECONCILE_ENABLED !== undefined
        ? data.PAYMENT_RECONCILE_ENABLED === 'true'
        : data.NODE_ENV !== 'test',
  }))
  .superRefine((data, ctx) => {
    if (data.PAYMENT_PROVIDER !== 'stub') {
      if (data.PAYMENT_API_KEY.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PAYMENT_API_KEY'],
          message:
            'PAYMENT_API_KEY is required when PAYMENT_PROVIDER is not stub',
        });
      }

      if (data.PAYMENT_WEBHOOK_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['PAYMENT_WEBHOOK_SECRET'],
          message:
            'PAYMENT_WEBHOOK_SECRET must be at least 32 characters when PAYMENT_PROVIDER is not stub',
        });
      }
    }

    if (data.NODE_ENV !== 'production') {
      return;
    }

    if (data.PAYMENT_PROVIDER === 'stub') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PAYMENT_PROVIDER'],
        message: 'PAYMENT_PROVIDER cannot be stub in production',
      });
    }

    if (!data.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE must be true in production',
      });
    }

    if (!data.APP_URL.startsWith('https://')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_URL'],
        message: 'APP_URL must use https:// in production',
      });
    }

    if (!data.FRONTEND_URL.startsWith('https://')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL must use https:// in production',
      });
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | undefined;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map(issue => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${formatted}`);
  }
  cachedEnv = parsed.data;
  return parsed.data;
}

export function getValidatedEnv(): EnvConfig {
  return cachedEnv ?? validateEnv(process.env);
}
