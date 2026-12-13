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
  const activeLeases = tenants.length
    ? await Lease.find({
      tenantId: { $in: tenants.map(({ _id }) => _id) },
      status: 'active',
      startDate: { $lte: new Date() },
      endDate: { $gt: new Date() }
    }).populate('propertyId', 'name').select('tenantId propertyId')
    : [];
  const propertyNamesByTenant = new Map();
  const activeTenantIds = new Set(activeLeases.map(({ tenantId }) => String(tenantId)));
  for (const lease of activeLeases) {
    const propertyName = lease.propertyId?.name;
    if (!propertyName) continue;
    const tenantKey = String(lease.tenantId);
    const propertyNames = propertyNamesByTenant.get(tenantKey) ?? [];
    if (!propertyNames.includes(propertyName)) propertyNames.push(propertyName);
    propertyNamesByTenant.set(tenantKey, propertyNames);
  }
  const data = tenants.map((tenant) => {
    const tenantData = typeof tenant.toObject === 'function' ? tenant.toObject() : tenant;
    const tenantId = String(tenant._id);
    const propertyName = propertyNamesByTenant.get(tenantId)?.join(', ') || null;
    return { ...tenantData, propertyName, status: activeTenantIds.has(tenantId) ? 'active' : 'inactive' };
  });
  res.json({ data, pagination: pageInfo(page, limit, total) });
}));

export default router;
