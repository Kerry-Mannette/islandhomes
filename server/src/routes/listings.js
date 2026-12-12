import { Router } from 'express';
import { z } from 'zod';
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getPagination, pageInfo } from '../utils/pagination.js';

const router = Router();
const listingQuerySchema = z.object({
  city: z.string().trim().min(1).max(100).optional(),
  region: z.string().trim().min(1).max(100).optional(),
  type: z.enum(['apartment', 'house', 'townhouse', 'condo', 'other']).optional(),
  minBedrooms: z.coerce.number().int().min(0).max(30).optional(),
  minRent: z.coerce.number().finite().min(0).optional(),
  maxRent: z.coerce.number().finite().min(0).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
}).refine((query) => query.minRent === undefined || query.maxRent === undefined || query.minRent <= query.maxRent, {
  message: 'minRent must not exceed maxRent',
  path: ['minRent']
});

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildListingFilters(query) {
  const propertyFilter = { isActive: true };
  if (query.city) propertyFilter['address.city'] = new RegExp(escapeRegex(query.city), 'i');
  if (query.region) {
    const regionRegex = new RegExp(escapeRegex(query.region), 'i');
    propertyFilter.$and = [{ $or: [{ 'address.region': regionRegex }, { 'address.state': regionRegex }] }];
  }
  if (query.type) propertyFilter.type = query.type;
  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), 'i');
    propertyFilter.$or = [
      { name: searchRegex },
      { 'address.street': searchRegex },
      { 'address.city': searchRegex },
      { 'address.region': searchRegex },
      { 'address.state': searchRegex },
      { 'address.postalCode': searchRegex },
      { 'address.country': searchRegex }
    ];
  }

  const unitFilter = { status: { $in: ['vacant', 'available'] } };
  if (query.minBedrooms !== undefined) unitFilter.bedrooms = { $gte: query.minBedrooms };
  if (query.minRent !== undefined || query.maxRent !== undefined) {
    const rentFilter = {};
    if (query.minRent !== undefined) rentFilter.$gte = query.minRent;
    if (query.maxRent !== undefined) rentFilter.$lte = query.maxRent;
    unitFilter.$or = [
      { monthlyRent: rentFilter },
      { monthlyRent: { $exists: false }, rent: rentFilter }
    ];
  }
  return { propertyFilter, unitFilter };
}

router.get('/', validate(z.object({
  body: z.object({}),
  params: z.object({}),
  query: listingQuerySchema
})), asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const { page, limit, skip } = getPagination(query);
  const { propertyFilter, unitFilter } = buildListingFilters(query);
  const properties = await Property.find(propertyFilter).select('_id');
  unitFilter.propertyId = { $in: properties.map(({ _id }) => _id) };

  const [units, total] = await Promise.all([
    Unit.find(unitFilter).populate({ path: 'propertyId', select: 'name type address amenities description image images.0' }).sort({ monthlyRent: 1, rent: 1, createdAt: -1 }).skip(skip).limit(limit),
    Unit.countDocuments(unitFilter)
  ]);
  res.json({ data: units, pagination: pageInfo(page, limit, total) });
}));

router.get('/:unitId', validate(z.object({
  body: z.object({}),
  params: z.object({ unitId: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const unit = await Unit.findOne({
    _id: req.params.unitId,
    status: { $in: ['vacant', 'available'] }
  }).populate({
    path: 'propertyId',
    match: { isActive: true },
    select: 'name type address amenities description image images'
  });
  if (!unit || !unit.propertyId) throw new ApiError(404, 'Listing not found');
  res.json({ data: unit });
}));

export { listingQuerySchema };
export default router;
