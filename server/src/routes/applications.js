// Rental application submission, withdrawal, review, and status notifications.
import { Router } from 'express';
import { z } from 'zod';
import { Application } from '../models/Application.js';
import { Unit } from '../models/Unit.js';
import { Property } from '../models/Property.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getUnitWithProperty, canManageProperty, managerPropertyFilter, hasPaidSecurityDepositReservation } from '../utils/access.js';
import { getPagination, pageInfo } from '../utils/pagination.js';
import { createNotification } from '../utils/notifications.js';

const router = Router();
router.use(authenticate);
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function populateApplication(application) {
  await application.populate('tenantId', 'name email phone');
  await application.populate({
    path: 'unitId',
    populate: { path: 'propertyId', select: 'name address managerId ownerId' }
  });
  return application;
}

export const applicationBodySchema = z.object({
  unitId: z.string().regex(/^[a-f\d]{24}$/i),
  message: z.string().trim().max(2000).optional()
});

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  let filter = {};
  if (req.user.role === 'tenant') filter.tenantId = req.user._id;
  else if (req.user.role !== 'admin') {
    const properties = await Property.find(managerPropertyFilter(req.user)).select('_id');
    const units = await Unit.find({ propertyId: { $in: properties.map((p) => p._id) } }).select('_id');
    filter.unitId = { $in: units.map((unit) => unit._id) };
  }
  if (req.query.status) filter.status = req.query.status;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : '';
  if (search) {
    const searchRegex = new RegExp(escapeRegex(search), 'i');
    const propertySearch = {
      $or: [
        { name: searchRegex },
        { 'address.street': searchRegex },
        { 'address.city': searchRegex },
        { 'address.region': searchRegex },
        { 'address.postalCode': searchRegex }
      ]
    };
    const propertyScope = req.user.role === 'admin'
      ? {}
      : req.user.role === 'tenant'
        ? {}
        : managerPropertyFilter(req.user);
    const scopedPropertySearch = Object.keys(propertyScope).length
      ? { $and: [propertyScope, propertySearch] }
      : propertySearch;
    const [tenantIds, propertyIds] = await Promise.all([
      User.distinct('_id', {
        role: 'tenant',
        $or: [{ name: searchRegex }, { email: searchRegex }]
      }),
      Property.distinct('_id', scopedPropertySearch)
    ]);
    const unitIds = await Unit.distinct('_id', {
      $or: [{ unitNumber: searchRegex }, { propertyId: { $in: propertyIds } }]
    });
    filter.$and = [{
      $or: [
        { tenantId: { $in: tenantIds } },
        { unitId: { $in: unitIds } }
      ]
    }];
  }
  const [applications, total] = await Promise.all([
    Application.find(filter).populate('tenantId', 'name email phone').populate({ path: 'unitId', populate: { path: 'propertyId', select: 'name address managerId ownerId' } }).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Application.countDocuments(filter)
  ]);
  res.json({ data: applications, pagination: pageInfo(page, limit, total) });
}));

router.post('/', authorize('tenant'), validate(z.object({
  body: applicationBodySchema,
  params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  const { unit, property } = await getUnitWithProperty(req.body.unitId);
  if (!property.isActive || !['vacant', 'available'].includes(unit.status)) throw new ApiError(409, 'This unit is not vacant');
  if (await hasPaidSecurityDepositReservation(unit._id)) throw new ApiError(409, 'This unit has been reserved by a paid security deposit');
  const duplicate = await Application.exists({ tenantId: req.user._id, unitId: unit._id, status: { $in: ['submitted', 'under_review'] } });
  if (duplicate) throw new ApiError(409, 'You already have a pending application for this unit');
  const application = await Application.create({ ...req.body, tenantId: req.user._id, unitId: unit._id });
  await createNotification({
    recipientId: property.managerId || property.ownerId,
    type: 'application_submitted',
    title: 'New rental application',
    message: `${req.user.name} applied for ${property.name}, unit ${unit.unitNumber}.`,
    destination: 'applications',
    resourceId: application._id
  });
  res.status(201).json({ application });
}));

router.post('/:id/withdraw', authorize('tenant'), validate(z.object({
  body: z.object({}), params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const application = await Application.findById(req.params.id);
  if (!application) throw new ApiError(404, 'Application not found');
  if (!application.tenantId.equals(req.user._id)) throw new ApiError(403, 'You can only withdraw your own application');
  if (!['submitted', 'under_review'].includes(application.status)) {
    throw new ApiError(409, 'Only pending applications can be withdrawn');
  }
  application.status = 'withdrawn';
  await application.save();
  await populateApplication(application);
  res.json({ application });
}));

router.patch('/:id/status', authorize('landlord', 'admin'), validate(z.object({
  body: z.object({ status: z.enum(['under_review', 'approved', 'rejected']) }),
  params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const application = await Application.findById(req.params.id);
  if (!application) throw new ApiError(404, 'Application not found');
  const { unit, property } = await getUnitWithProperty(application.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  const allowedTransitions = {
    submitted: ['under_review', 'rejected'],
    under_review: ['approved', 'rejected']
  };
  if (!allowedTransitions[application.status]?.includes(req.body.status)) {
    throw new ApiError(409, 'Invalid application status transition');
  }
  if (req.body.status === 'approved') {
    if (!['vacant', 'available'].includes(unit.status)) throw new ApiError(409, 'Unit is no longer vacant');
    if (await hasPaidSecurityDepositReservation(unit._id)) throw new ApiError(409, 'This unit has been reserved by a paid security deposit');
  }
  application.status = req.body.status;
  application.reviewedBy = req.user._id;
  application.reviewedAt = new Date();
  await application.save();
  if (req.body.status === 'approved') {
    await createNotification({
      recipientId: application.tenantId,
      type: 'application_approved',
      title: 'Application approved',
      message: `Your application for ${property.name}, unit ${unit.unitNumber}, was approved.`,
      destination: 'applications',
      resourceId: application._id
    });
  }
  await populateApplication(application);
  res.json({ application });
}));

export default router;
// Rental application submission, withdrawal, review, and status notifications.
