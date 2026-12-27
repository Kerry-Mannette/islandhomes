// HTTP security middleware: CORS, CSRF-origin checks, sanitization, and rate limits.
import cors from 'cors';
import mongoSanitize from 'express-mongo-sanitize';
import rateLimit from 'express-rate-limit';
import { allowedOrigins } from '../config/env.js';
import { ApiError } from '../utils/apiError.js';

export const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
});

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { message: 'Too many authentication attempts; try again later' } }
});

export function csrfProtection(req, res, next) {
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (isMutation && req.cookies?.token && !allowedOrigins.includes(req.get('origin'))) {
    return next(new ApiError(403, 'Request origin is not allowed'));
  }
  next();
}

export { mongoSanitize };
// HTTP security middleware: CORS, CSRF-origin checks, sanitization, and rate limits.
