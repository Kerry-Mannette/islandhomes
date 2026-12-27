// Unit listing and mutation routes for properties managed by the signed-in role.
import { Router } from 'express';
import { z } from 'zod';
import { Unit } from '../models/Unit.js';
import { Lease } from '../models/Lease.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getOwnedProperty, depositReservedLeaseFilter } from '../utils/access.js';
import { positiveTtdAmount } from '../utils/money.js';

const router = Router();
const paramsSchema = z.object({ propertyId: z.string().regex(/^[a-f\d]{24}$/i) });
export const unitBodySchema = z.object({
  unitNumber: z.string().trim().min(1).max(30),
  bedrooms: z.number().int().min(0).max(10),
  bathrooms: z.number().min(0).max(30),
  squareFeet: z.number().min(0).max(100000).optional(),
  monthlyRent: positiveTtdAmount,
  securityDeposit: positiveTtdAmount,
  status: z.enum(['vacant', 'maintenance', 'inactive']).optional(),
  description: z.string().trim().max(2000).optional()
});

router.get('/properties/:propertyId/units', authenticate, authorize('landlord', 'admin'), validate(z.object({
  body: z.object({}), params: paramsSchema, query: z.object({})
})), asyncHandler(async (req, res) => {
  const property = await getOwnedProperty(req.params.propertyId, req.user);
  const [units, reservedUnitIds] = await Promise.all([
    Unit.find({ propertyId: property._id }).sort({ unitNumber: 1 }),
    Lease.distinct('unitId', { propertyId: property._id, ...depositReservedLeaseFilter() })
  ]);
  const reservedIds = new Set(reservedUnitIds.map(String));
  res.json({ data: units.map((unit) => ({
    ...unit.toObject(),
    depositReserved: reservedIds.has(String(unit._id))
  })) });
}));

router.post('/properties/:propertyId/units', authenticate, authorize('landlord', 'admin'), validate(z.object({
  body: unitBodySchema, params: paramsSchema, query: z.object({})
})), asyncHandler(async (req, res) => {
  const property = await getOwnedProperty(req.params.propertyId, req.user);
  if (!property.isActive) throw new ApiError(409, 'Cannot add a unit to an inactive property');
  const unit = await Unit.create({ ...req.body, propertyId: property._id });
  res.status(201).json({ unit });
}));

router.patch('/units/:id', authenticate, authorize('landlord', 'admin'), validate(z.object({
  body: unitBodySchema.partial().refine((value) => Object.keys(value).length > 0),
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }), query: z.object({})
})), asyncHandler(async (req, res) => {
  const unit = await Unit.findById(req.params.id);
  if (!unit) throw new ApiError(404, 'Unit not found');
  await getOwnedProperty(unit.propertyId, req.user);
  if (req.body.status && await Lease.exists({ unitId: unit._id, status: 'active' })) {
    throw new ApiError(409, 'Unit status cannot change while an active lease exists');
  }
  if (['occupied', 'rented'].includes(unit.status) && req.body.status) {
    throw new ApiError(409, 'An occupied unit must be released through its lease');
  }
  Object.assign(unit, req.body);
  await unit.save();
  res.json({ unit });
}));

router.delete('/units/:id', authenticate, authorize('landlord', 'admin'), validate(z.object({
  body: z.object({}),
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const unit = await Unit.findById(req.params.id);
  if (!unit) throw new ApiError(404, 'Unit not found');
  await getOwnedProperty(unit.propertyId, req.user);
  if (await Lease.exists({ unitId: unit._id, status: 'active' })) {
    throw new ApiError(409, 'Unit cannot be deleted while an active lease exists');
  }
  unit.status = 'inactive';
  await unit.save();
  res.status(204).end();
}));

export default router;
// Unit listing and mutation routes for properties managed by the signed-in role.
