// Public rental-listing search and listing-detail routes.
import { Router } from 'express';
import { z } from 'zod';
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { Lease } from '../models/Lease.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getPagination, pageInfo } from '../utils/pagination.js';
import { depositReservedLeaseFilter, hasPaidSecurityDepositReservation } from '../utils/access.js';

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
  const depositReservedUnitIds = await Lease.distinct('unitId', {
    ...depositReservedLeaseFilter()
  });
  unitFilter._id = { $nin: depositReservedUnitIds };

  const [units, total] = await Promise.all([
    Unit.find(unitFilter).sort({ monthlyRent: 1, rent: 1, createdAt: -1 }).skip(skip).limit(limit),
    Unit.countDocuments(unitFilter)
  ]);
  const pagePropertyIds = [...new Set(units.map((unit) => String(unit.propertyId)))];
  const listingProperties = pagePropertyIds.length
    ? await Property.find({ _id: { $in: pagePropertyIds } })
      .select('_id name type address amenities description image')
      .slice('images', 4)
    : [];
  const propertiesById = new Map(listingProperties.map((property) => {
    const { images, ...propertyData } = property.toObject();
    const photos = [...new Set([propertyData.image, ...(images ?? [])].filter(Boolean))];
    return [String(property._id), { propertyData, photos }];
  }));
  const nextPhotoIndexByProperty = new Map();
  const data = units.map((unit) => {
    const unitData = unit.toObject();
    const propertyId = String(unitData.propertyId?._id || unitData.propertyId);
    const listingProperty = propertiesById.get(propertyId);
    if (!listingProperty) return unitData;
    const { propertyData, photos } = listingProperty;

    const nextPhotoIndex = nextPhotoIndexByProperty.get(propertyId) ?? 0;
    nextPhotoIndexByProperty.set(propertyId, nextPhotoIndex + 1);
    const photoOffset = photos.length
      ? [...propertyId].reduce((sum, character) => sum + character.charCodeAt(0), 0) % photos.length
      : 0;
    const image = photos.length
      ? photos[(photoOffset + nextPhotoIndex) % photos.length]
      : undefined;
    return { ...unitData, propertyId: { ...propertyData, image } };
  });
  res.json({ data, pagination: pageInfo(page, limit, total) });
}));

router.get('/:unitId', validate(z.object({
  body: z.object({}),
  params: z.object({ unitId: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const depositReserved = await hasPaidSecurityDepositReservation(req.params.unitId);
  if (depositReserved) throw new ApiError(404, 'Listing not found');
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
// Public rental-listing search and listing-detail routes.
