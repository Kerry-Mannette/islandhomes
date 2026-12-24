import { Router } from 'express';
import { z } from 'zod';
import { Application } from '../models/Application.js';
import { Lease } from '../models/Lease.js';
import { Payment } from '../models/Payment.js';
import { Unit } from '../models/Unit.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getUnitWithProperty, canManageProperty } from '../utils/access.js';
import { getPagination, pageInfo } from '../utils/pagination.js';
import { positiveTtdAmount } from '../utils/money.js';
import { paymentRecordSchema } from './payments.js';
import { createNotification } from '../utils/notifications.js';

const router = Router();
router.use(authenticate);
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });

export function leasePeriodsOverlap(first, second) {
  return new Date(first.startDate) < new Date(second.endDate)
    && new Date(first.endDate) > new Date(second.startDate);
}

export function updateUnitOccupancy(unit, hasCurrentLease) {
  if (['vacant', 'available', 'occupied', 'rented'].includes(unit.status)) {
    unit.status = hasCurrentLease ? 'occupied' : 'vacant';
  }
  return unit;
}

export const leaseCreateSchema = z.object({
  applicationId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  unitId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  tenantId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  monthlyRent: positiveTtdAmount.optional(),
  securityDeposit: positiveTtdAmount.optional(),
  terms: z.string().trim().max(5000).optional()
}).refine((value) => value.endDate > value.startDate, { message: 'endDate must be later than startDate' })
  .refine((value) => value.applicationId
    ? !value.unitId && !value.tenantId
    : Boolean(value.unitId && value.tenantId), {
    message: 'Provide either an approved applicationId or both unitId and tenantId'
  });

function findOverlappingLease(unitId, startDate, endDate, excludeId) {
  return Lease.exists({
    unitId,
    status: { $in: ['draft', 'active'] },
    startDate: { $lt: endDate },
    endDate: { $gt: startDate },
    ...(excludeId ? { _id: { $ne: excludeId } } : {})
  });
}

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = req.user.role === 'admin' ? {} : req.user.role === 'tenant' ? { tenantId: req.user._id } : { landlordId: req.user._id };
  if (req.query.status) filter.status = req.query.status;
  const [leases, total] = await Promise.all([
    Lease.find(filter).populate('tenantId', 'name email').populate('landlordId', 'name email').populate('propertyId', 'name address').populate('unitId', 'unitNumber').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Lease.countDocuments(filter)
  ]);
  const leasesNeedingDepositSync = leases.filter((lease) => (
    ['draft', 'active'].includes(lease.status) && !lease.securityDepositPaidAt
  ));
  if (leasesNeedingDepositSync.length) {
    const payments = await Payment.find({
      leaseId: { $in: leasesNeedingDepositSync.map((lease) => lease._id) },
      status: 'recorded'
    }).select('leaseId paymentDate recordedBy createdAt').sort({ createdAt: 1, _id: 1 });
    const paymentByLeaseId = new Map();
    for (const payment of payments) {
      const leaseId = String(payment.leaseId);
      if (!paymentByLeaseId.has(leaseId)) paymentByLeaseId.set(leaseId, payment);
    }
    await Promise.all(leasesNeedingDepositSync.map(async (lease) => {
      const payment = paymentByLeaseId.get(String(lease._id));
      if (!payment) return;
      lease.securityDepositPaidAt = payment.createdAt || payment.paymentDate;
      lease.securityDepositRecordedBy = payment.recordedBy;
      await lease.save();
    }));
  }
  res.json({ data: leases, pagination: pageInfo(page, limit, total) });
}));

router.patch('/:id/security-deposit', authorize('landlord', 'admin'), validate(z.object({
  body: z.object({}),
  params: idParams,
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const lease = await Lease.findById(req.params.id);
  if (!lease) throw new ApiError(404, 'Lease not found');
  if (!['draft', 'active'].includes(lease.status)) {
    throw new ApiError(409, 'Security deposits can only be recorded for draft or active leases');
  }
  if (lease.securityDepositPaidAt) throw new ApiError(409, 'Security deposit is already recorded as paid');
  const { property } = await getUnitWithProperty(lease.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  lease.securityDepositPaidAt = new Date();
  lease.securityDepositRecordedBy = req.user._id;
  await lease.save();
  res.json({ lease });
}));

router.post('/:leaseId/payments', authorize('landlord', 'admin'), validate(z.object({
  body: paymentRecordSchema,
  params: z.object({ leaseId: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
})), asyncHandler(async (req, res) => {
  const lease = await Lease.findById(req.params.leaseId);
  if (!lease) throw new ApiError(404, 'Lease not found');
  if (lease.status !== 'active') throw new ApiError(409, 'Payments can only be recorded for active leases');
  const { property } = await getUnitWithProperty(lease.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  const payment = await Payment.create({
    ...req.body,
    leaseId: lease._id,
    tenantId: lease.tenantId,
    recordedBy: req.user._id,
    currency: 'TTD',
    status: 'recorded',
    history: [{ action: 'recorded', by: req.user._id }]
  });
  let securityDepositRecorded = false;
  if (!lease.securityDepositPaidAt) {
    lease.securityDepositPaidAt = new Date();
    lease.securityDepositRecordedBy = req.user._id;
    await lease.save();
    securityDepositRecorded = true;
  }
  await createNotification({
    recipientId: lease.tenantId,
    type: 'payment_recorded',
    title: 'Payment recorded',
    message: `Your ${payment.period} rent payment of TT$${Number(payment.amount).toFixed(2)} was recorded.`,
    destination: 'payments',
    resourceId: payment._id
  });
  res.status(201).json({ payment, securityDepositRecorded });
}));

router.post('/', authorize('landlord', 'admin'), validate(z.object({
  body: leaseCreateSchema,
  params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  let application;
  let unitId = req.body.unitId;
  let tenantId = req.body.tenantId;
  if (req.body.applicationId) {
    application = await Application.findById(req.body.applicationId);
    if (!application || application.status !== 'approved') throw new ApiError(404, 'Approved application not found');
    unitId = application.unitId;
    tenantId = application.tenantId;
    if (await Lease.exists({ applicationId: application._id, status: { $in: ['draft', 'active'] } })) {
      throw new ApiError(409, 'A draft or active lease already exists for this application');
    }
  } else {
    const tenant = await User.findOne({ _id: tenantId, role: 'tenant', isActive: true });
    if (!tenant) throw new ApiError(404, 'Active tenant not found');
  }
  const { unit, property } = await getUnitWithProperty(unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  if (!['vacant', 'available'].includes(unit.status)) {
    throw new ApiError(409, 'Unit is not vacant');
  }
  if (await findOverlappingLease(unit._id, req.body.startDate, req.body.endDate)) {
    throw new ApiError(409, 'Lease dates overlap an existing draft or active lease');
  }
  const monthlyRent = req.body.monthlyRent ?? unit.monthlyRent ?? unit.rent;
  const securityDeposit = req.body.securityDeposit ?? unit.securityDeposit ?? unit.deposit;
  const lease = await Lease.create({
    propertyId: property._id, unitId: unit._id, tenantId,
    landlordId: property.managerId || property.ownerId, applicationId: application?._id,
    startDate: req.body.startDate, endDate: req.body.endDate,
    monthlyRent, securityDeposit, currency: 'TTD', terms: req.body.terms, status: 'draft'
  });
  res.status(201).json({ lease });
}));

router.patch('/:id/status', authorize('landlord', 'admin'), validate(z.object({
  body: z.object({ status: z.enum(['active', 'terminated']) }),
  params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const lease = await Lease.findById(req.params.id);
  if (!lease) throw new ApiError(404, 'Lease not found');
  const { property, unit } = await getUnitWithProperty(lease.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  if (req.body.status === 'active') {
    if (lease.status !== 'draft') throw new ApiError(409, 'Only draft leases can be activated');
    if (!['vacant', 'available'].includes(unit.status)) throw new ApiError(409, 'Unit is not vacant');
    if (await findOverlappingLease(lease.unitId, lease.startDate, lease.endDate, lease._id)) {
      throw new ApiError(409, 'Lease dates overlap another draft or active lease');
    }
  } else if (!['draft', 'active'].includes(lease.status)) {
    throw new ApiError(409, 'Only draft or active leases can be terminated');
  }
  lease.status = req.body.status;
  await lease.save();
  const occupancyUnit = await Unit.findById(lease.unitId);
  const now = new Date();
  const occupyingLease = await Lease.exists({
    unitId: lease.unitId, status: 'active', startDate: { $lte: now }, endDate: { $gt: now }
  });
  if (occupancyUnit) {
    updateUnitOccupancy(occupancyUnit, Boolean(occupyingLease));
    await occupancyUnit.save();
  }
  if (req.body.status === 'active') {
    await createNotification({
      recipientId: lease.tenantId,
      type: 'lease_activated',
      title: 'Lease activated',
      message: `Your lease for ${property.name}, unit ${unit.unitNumber}, is now active.`,
      destination: 'leases',
      resourceId: lease._id
    });
  }
  res.json({ lease });
}));

router.get('/:id', validate(z.object({ body: z.object({}), params: idParams, query: z.object({}) })), asyncHandler(async (req, res) => {
  const lease = await Lease.findById(req.params.id).populate('tenantId', 'name email').populate('propertyId', 'name address').populate('unitId', 'unitNumber');
  if (!lease) throw new ApiError(404, 'Lease not found');
  const isAllowed = req.user.role === 'admin' || lease.tenantId._id.equals(req.user._id) || lease.landlordId.equals(req.user._id);
  if (!isAllowed) throw new ApiError(403, 'You cannot view this lease');
  res.json({ lease });
}));

export default router;
