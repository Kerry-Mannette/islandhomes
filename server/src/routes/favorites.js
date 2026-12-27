// Authenticated tenant favorite-unit routes.
import { Router } from 'express';
import { z } from 'zod';
import { Unit } from '../models/Unit.js';
import { Lease } from '../models/Lease.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { depositReservedLeaseFilter, hasPaidSecurityDepositReservation } from '../utils/access.js';

const router = Router();
const unitParams = z.object({ unitId: z.string().regex(/^[a-f\d]{24}$/i) });
router.use(authenticate, authorize('tenant'));

router.get('/', asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('favoriteUnitIds').lean();
  const favoriteUnitIds = (user?.favoriteUnitIds ?? []).map(String);
  const reservedUnitIds = await Lease.distinct('unitId', depositReservedLeaseFilter());
  const units = favoriteUnitIds.length
    ? await Unit.find({ _id: { $in: favoriteUnitIds, $nin: reservedUnitIds } })
      .populate({ path: 'propertyId', select: 'name type address image images isActive' })
      .lean()
    : [];
  const unitsById = new Map(units.map((unit) => [String(unit._id), unit]));
  const data = favoriteUnitIds.map((unitId) => unitsById.get(unitId)).filter(Boolean);
  res.json({ favoriteUnitIds, data });
}));

router.put('/:unitId', validate(z.object({
  body: z.object({}),
  params: unitParams,
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const depositReserved = await hasPaidSecurityDepositReservation(req.params.unitId);
  if (depositReserved) throw new ApiError(404, 'Available listing not found');
  const unit = await Unit.findById(req.params.unitId).populate({
    path: 'propertyId',
    match: { isActive: true },
    select: '_id'
  });
  if (!unit || !unit.propertyId || !['vacant', 'available'].includes(unit.status)) {
    throw new ApiError(404, 'Available listing not found');
  }
  await User.updateOne(
    { _id: req.user._id },
    { $addToSet: { favoriteUnitIds: unit._id } },
    { timestamps: false }
  );
  res.json({ favoriteUnitId: String(unit._id), saved: true });
}));

router.delete('/:unitId', validate(z.object({
  body: z.object({}),
  params: unitParams,
  query: z.object({})
})), asyncHandler(async (req, res) => {
  await User.updateOne(
    { _id: req.user._id },
    { $pull: { favoriteUnitIds: req.params.unitId } },
    { timestamps: false }
  );
  res.json({ favoriteUnitId: req.params.unitId, saved: false });
}));

export default router;
// Authenticated tenant favorite-unit routes.
