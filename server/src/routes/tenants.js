import { Router } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { Lease } from '../models/Lease.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/apiError.js';
import { getPagination, pageInfo } from '../utils/pagination.js';

const router = Router();
router.use(authenticate, authorize('landlord', 'admin'));
export const tenantQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(120).optional()
});

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildTenantFilter({ role, managerTenantIds = [], search }) {
  const filter = { role: 'tenant' };
  if (role !== 'admin') filter._id = { $in: managerTenantIds };
  if (search) {
    const matcher = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: matcher }, { email: matcher }];
  }
  return filter;
}

router.get('/', validate(z.object({
  body: z.object({}), params: z.object({}), query: tenantQuerySchema
})), asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const { page, limit, skip } = getPagination(query);
  const managerTenantIds = req.user.role === 'admin'
    ? []
    : await Lease.distinct('tenantId', { landlordId: req.user._id });
  const filter = buildTenantFilter({ role: req.user.role, managerTenantIds, search: query.search });
  const [tenants, total] = await Promise.all([
    User.find(filter).select('name email phone role createdAt').sort({ name: 1 }).skip(skip).limit(limit),
    User.countDocuments(filter)
  ]);
  res.json({ data: tenants, pagination: pageInfo(page, limit, total) });
}));

export default router;
