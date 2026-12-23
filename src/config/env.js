import 'dotenv/config';
import { z } from 'zod';

const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value && value.length > 0 ? value : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),

  MONGODB_URI: z.string().trim().min(1, 'MONGODB_URI is required'),
  MONGODB_DB_NAME: z.string().trim().default('pixelmart'),

  CLIENT_URL: z.string().trim().default('http://localhost:3000'),
  BETTER_AUTH_URL: z.string().trim().min(1).default('http://localhost:3000'),

  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,

  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,

  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().trim().default('gemini-3.1-flash-lite'),
  GEMINI_API_VERSION: z.string().trim().default('v1beta'),
  GEMINI_FALLBACK_MODELS: z
    .string()
    .trim()
    .default('gemini-3.5-flash')
    .transform((value) =>
      value
        .split(',')
        .map((model) => model.trim())
        .filter(Boolean),
    ),

  PLATFORM_COMMISSION_RATE: z.coerce.number().min(0).max(1).default(0.1),
  FILE_SIGNING_SECRET: optionalString,
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),

  SEED_ADMIN_NAME: z.string().trim().default('PixelMart Admin'),
  SEED_ADMIN_EMAIL: z.string().trim().default('admin@pixelmart.dev'),
  SEED_ADMIN_PASSWORD: z.string().trim().default('Admin@123'),
  SEED_DEMO_PASSWORD: z.string().trim().default('Seller@123'),
  ALLOW_PROD_SEED: z
    .string()
    .trim()
    .optional()
    .transform((value) => value === 'true'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  • ${issue.path.join('.') || 'ENV'}: ${issue.message}`)
    .join('\n');
  console.error(`\n[env] Invalid environment configuration:\n${issues}\n`);
  process.exit(1);
}

const raw = parsed.data;

const clientOrigins = raw.CLIENT_URL.split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

if (raw.NODE_ENV !== 'production') {
  clientOrigins.push('http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3001');
}

export const env = {
  ...raw,
  isProd: raw.NODE_ENV === 'production',
  isDev: raw.NODE_ENV !== 'production',
  rateLimitMax: raw.RATE_LIMIT_MAX,
  betterAuthBaseUrl: raw.BETTER_AUTH_URL.replace(/\/$/, ''),
  allowedOrigins: [...new Set(clientOrigins)],
  clientOrigin: clientOrigins[0],
  fileSigningSecret:
    raw.FILE_SIGNING_SECRET ||
    `pixelmart-file-signing::${raw.MONGODB_URI}::${raw.BETTER_AUTH_URL}`,
};

export const features = {
  stripe: Boolean(env.STRIPE_SECRET_KEY),
  cloudinary: Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET),
  gemini: Boolean(env.GEMINI_API_KEY),
  stripeWebhook: Boolean(env.STRIPE_WEBHOOK_SECRET),
};

export const envWarnings = Object.entries({
  'Stripe checkout': features.stripe,
  'Stripe webhook': features.stripeWebhook,
  'Cloudinary uploads': features.cloudinary,
  'Gemini recommendations': features.gemini,
})
  .filter(([, enabled]) => !enabled)
  .map(([name]) => `${name} is disabled (missing environment variables)`);

export default env;
