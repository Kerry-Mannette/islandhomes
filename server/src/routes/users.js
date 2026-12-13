import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getPagination, pageInfo } from '../utils/pagination.js';

const router = Router();
router.use(authenticate, authorize('admin'));

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.active === 'true' || req.query.active === 'false') filter.isActive = req.query.active === 'true';
  const [users, total] = await Promise.all([
    User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter)
  ]);
  res.json({ data: users, pagination: pageInfo(page, limit, total) });
}));

router.post('/', validate(z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().email().max(254),
    password: z.string().min(10).max(128),
    phone: z.string().trim().max(30).optional(),
    role: z.enum(['admin', 'landlord', 'tenant'])
  }),
  params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  const { name, email, password, phone, role } = req.body;
  const user = await User.create({ name, email, phone, role, passwordHash: await bcrypt.hash(password, 12) });
  res.status(201).json({ user });
}));

const userUpdate = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().max(30).optional(),
    role: z.enum(['admin', 'landlord', 'tenant']).optional(),
    isActive: z.boolean().optional()
  }).refine((value) => Object.keys(value).length > 0),
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
});

router.patch('/:id', validate(userUpdate), asyncHandler(async (req, res) => {
  if (req.body.isActive === false && String(req.params.id) === String(req.user._id)) {
    throw new ApiError(403, 'You cannot deactivate your own account');
  }
  const user = await User.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true }).select('-passwordHash');
  if (!user) return res.status(404).json({ error: { message: 'User not found' } });
  res.json({ user });
}));

export default router;
