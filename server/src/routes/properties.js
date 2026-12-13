import { Router } from 'express';
import { z } from 'zod';
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getOwnedProperty, managerPropertyFilter } from '../utils/access.js';
import { getPagination, pageInfo } from '../utils/pagination.js';

const router = Router();
router.use(authenticate);
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const location = z.object({
  street: z.string().trim().min(1).max(200), city: z.string().trim().min(1).max(100),
  region: z.string().trim().min(1).max(100), postalCode: z.string().trim().max(20).optional(),
  country: z.literal('TT').default('TT')
});
const legacyPropertyImage = z.string().max(500000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
const propertyGalleryImage = z.string().max(300000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
export const propertyBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(3000).optional(),
  image: legacyPropertyImage.optional(),
  images: z.array(propertyGalleryImage).max(4).optional(),
  type: z.enum(['apartment', 'house', 'townhouse', 'condo', 'other']).optional(),
  address: location,
  amenities: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  isActive: z.boolean().optional(),
  managerId: z.string().regex(/^[a-f\d]{24}$/i).optional()
});

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = req.user.role === 'admin' ? {} : managerPropertyFilter(req.user);
  if (req.query.city) filter['address.city'] = new RegExp(String(req.query.city).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (req.query.region) filter['address.region'] = new RegExp(String(req.query.region).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const [properties, total] = await Promise.all([
    Property.find(filter).select('-image -images').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Property.countDocuments(filter)
  ]);
  const unitMetrics = properties.length
    ? await Unit.aggregate([
      {
        $match: {
          propertyId: { $in: properties.map(({ _id }) => _id) },
          status: { $in: ['vacant', 'occupied', 'maintenance', 'available', 'rented'] }
        }
      },
      {
        $group: {
          _id: '$propertyId',
          unitCount: { $sum: 1 },
          occupiedUnits: {
            $sum: { $cond: [{ $in: ['$status', ['occupied', 'rented']] }, 1, 0] }
          }
        }
      }
    ])
    : [];
  const metricsByProperty = new Map(unitMetrics.map(({ _id, unitCount, occupiedUnits }) => [
    String(_id),
    { unitCount, occupiedUnits }
  ]));
  const data = properties.map((property) => {
    const metrics = metricsByProperty.get(String(property._id)) ?? { unitCount: 0, occupiedUnits: 0 };
    return {
      ...property.toObject(),
      ...metrics,
      occupancyRate: metrics.unitCount
        ? Math.round((metrics.occupiedUnits / metrics.unitCount) * 100)
        : 0
    };
  });
  res.json({ data, pagination: pageInfo(page, limit, total) });
}));

router.post('/', authorize('landlord', 'admin'), validate(z.object({
  body: propertyBodySchema, params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  const { managerId, ...body } = req.body;
  if (req.user.role === 'admin' && managerId) {
    const manager = await User.findOne({ _id: managerId, role: { $in: ['admin', 'landlord'] }, isActive: true });
    if (!manager) throw new ApiError(400, 'Property manager must be an active landlord or admin');
  }
  const assignedManager = req.user.role === 'admin' && managerId ? managerId : req.user._id;
  const property = await Property.create({ ...body, managerId: assignedManager, ownerId: assignedManager });
  res.status(201).json({ property });
}));

router.get('/:id', validate(z.object({ body: z.object({}), params: idParams, query: z.object({}) })), asyncHandler(async (req, res) => {
  const property = await getOwnedProperty(req.params.id, req.user);
  const units = await Unit.find({ propertyId: property._id }).sort({ unitNumber: 1 });
  res.json({ property, units });
}));

router.patch('/:id', validate(z.object({
  body: propertyBodySchema.partial().refine((value) => Object.keys(value).length > 0),
  params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const property = await getOwnedProperty(req.params.id, req.user);
  const { managerId, ...updates } = req.body;
  if (managerId) {
    if (req.user.role !== 'admin') throw new ApiError(403, 'Only administrators can assign a property manager');
    const manager = await User.findOne({ _id: managerId, role: 'landlord', isActive: true });
    if (!manager) throw new ApiError(400, 'Property manager must be an active landlord');
    property.managerId = manager._id;
    property.ownerId = manager._id;
  }
  if (req.body.isActive === false && await Unit.exists({ propertyId: property._id, status: { $in: ['occupied', 'rented'] } })) {
    throw new ApiError(409, 'Property with occupied units cannot be deactivated');
  }
  property.managerId = property.managerId || property.ownerId;
  Object.assign(property, updates);
  await property.save();
  res.json({ property });
}));

router.delete('/:id', authorize('landlord', 'admin'), validate(z.object({
  body: z.object({}), params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const property = await getOwnedProperty(req.params.id, req.user);
  const occupied = await Unit.exists({ propertyId: property._id, status: { $in: ['occupied', 'rented'] } });
  if (occupied) throw new ApiError(409, 'Property with occupied units cannot be deactivated');
  property.managerId = property.managerId || property.ownerId;
  property.isActive = false;
  await property.save();
  res.status(204).end();
}));

export default router;
