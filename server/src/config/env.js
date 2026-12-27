// Loads and validates environment variables used by the API.
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/island_homes'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('1d'),
  COOKIE_SECURE: z.string().optional(),
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('lax'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173')
});

export const env = envSchema.parse(process.env);
export const isProduction = env.NODE_ENV === 'production';
export const cookieSecure = env.COOKIE_SECURE
  ? env.COOKIE_SECURE.toLowerCase() === 'true'
  : isProduction;
export const cookieSameSite = env.COOKIE_SAME_SITE;
export const allowedOrigins = env.CLIENT_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
// Loads and validates environment variables used by the API.
