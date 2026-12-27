// Account registration, login, logout, profile, password, and session-cookie authentication.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env, cookieSecure, cookieSameSite } from '../config/env.js';
import { User } from '../models/User.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';

const router = Router();
const credentials = z.object({
  body: z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) }),
  params: z.object({}), query: z.object({})
});
const registration = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().email().max(254),
    password: z.string().min(10).max(128),
    phone: z.string().trim().max(30).optional()
  }),
  params: z.object({}), query: z.object({})
});
export const profilePatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  phone: z.string().trim().max(30).optional()
}).refine((value) => Object.keys(value).length > 0);
export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(10).max(128)
}).refine((value) => value.currentPassword !== value.newPassword, {
  path: ['newPassword'],
  message: 'New password must differ from current password'
});

function setToken(res, user) {
  const token = jwt.sign({ sub: user.id, role: user.role }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });
  res.cookie('token', token, {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: cookieSameSite,
    maxAge: 24 * 60 * 60 * 1000,
    path: '/'
  });
}

router.post('/register', authLimiter, validate(registration), asyncHandler(async (req, res) => {
  const { name, email, password, phone } = req.body;
  const user = await User.create({ name, email, phone, passwordHash: await bcrypt.hash(password, 12), role: 'tenant' });
  setToken(res, user);
  res.status(201).json({ user });
}));

router.post('/login', authLimiter, validate(credentials), asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: req.body.email.toLowerCase() }).select('+passwordHash');
  if (!user || !user.isActive || !(await bcrypt.compare(req.body.password, user.passwordHash))) {
    throw new ApiError(401, 'Invalid email or password');
  }
  setToken(res, user);
  res.json({ user });
}));

router.post('/logout', (_req, res) => {
  res.clearCookie('token', { httpOnly: true, secure: cookieSecure, sameSite: cookieSameSite, path: '/' });
  res.status(204).end();
});

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));

router.patch('/me', authenticate, validate(z.object({
  body: profilePatchSchema, params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  Object.assign(req.user, req.body);
  await req.user.save();
  res.json({ user: req.user });
}));

router.patch('/password', authenticate, validate(z.object({
  body: passwordChangeSchema, params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user || !(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
    throw new ApiError(401, 'Current password is incorrect');
  }
  user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
  await user.save();
  res.json({ message: 'Password updated' });
}));

export default router;
// Account registration, login, logout, profile, password, and session-cookie authentication.
