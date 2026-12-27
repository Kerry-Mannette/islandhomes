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
import { getRentPeriods } from '../utils/rent.js';

// This router owns lease creation, status changes, lease queries, and lease payments.
// All routes require authentication because this module applies access checks below.
const router = Router();
router.use(authenticate);

// Reusable Zod parameter rule for routes that receive a MongoDB document ID.
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });

// Checks whether two date ranges overlap. Existing start/end dates are compared
// by converting them to JavaScript Date objects.
export function leasePeriodsOverlap(first, second) {
  return new Date(first.startDate) < new Date(second.endDate)
    && new Date(first.endDate) > new Date(second.startDate);
}

// Updates a unit's occupancy state while preserving special statuses such as
// maintenance or inactive. A unit becomes occupied only for a current lease.
export function updateUnitOccupancy(unit, hasCurrentLease) {
  if (['vacant', 'available', 'occupied', 'rented'].includes(unit.status)) {
    unit.status = hasCurrentLease ? 'occupied' : 'vacant';
  }
  return unit;
}

// Defines and validates the JSON body used when creating a lease.
// A lease must be based either on an approved application or on a unit/tenant pair.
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

// Queries for any draft or active lease that overlaps the requested date range.
// Optionally excludes one lease ID when validating a lease status/activation.
function findOverlappingLease(unitId, startDate, endDate, excludeId) {
  return Lease.exists({
    unitId,
    status: { $in: ['draft', 'active'] },
    startDate: { $lt: endDate },
    endDate: { $gt: startDate },
    ...(excludeId ? { _id: { $ne: excludeId } } : {})
  });
}

// GET /api/v1/leases
// Returns role-scoped, paginated leases and appends UI-only payment metadata.
router.get('/', asyncHandler(async (req, res) => {
  // Calculate page bounds and build a scope for the signed-in role.
  const { page, limit, skip } = getPagination(req.query);
  const filter = req.user.role === 'admin' ? {} : req.user.role === 'tenant' ? { tenantId: req.user._id } : { landlordId: req.user._id };

  // Optional status filtering can accept one state or a comma-separated set.
  if (req.query.status) {
    const statuses = String(req.query.status).split(',').filter((status) => ['draft', 'active', 'terminated'].includes(status));
    filter.status = statuses.length > 1 ? { $in: statuses } : statuses[0] || req.query.status;
  }

  // Fetch the current page and the total matching count in parallel.
  // Related tenant, manager, property, and unit names are populated for display.
  const [leases, total] = await Promise.all([
    Lease.find(filter).populate('tenantId', 'name email').populate('landlordId', 'name email').populate('propertyId', 'name address').populate('unitId', 'unitNumber').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Lease.countDocuments(filter)
  ]);

  // Determine whether each returned lease still needs its initial deposit.
  // Only recorded payments participate; voided payments are ignored.
  const leaseIds = leases.map((lease) => lease._id);
  if (leaseIds.length) {
    const leasePayments = await Payment.find({
      leaseId: { $in: leaseIds },
      status: 'recorded'
    }).select('leaseId paymentDate recordedBy').sort({ createdAt: 1, _id: 1 });

    // Initialize one entry per lease, then keep its earliest recorded payment.
    const firstPaymentByLease = new Map();
    for (const lease of leases) {
      firstPaymentByLease.set(String(lease._id), null);
    }
    for (const payment of leasePayments) {
      const leaseId = String(payment.leaseId);
      if (!firstPaymentByLease.get(leaseId)) firstPaymentByLease.set(leaseId, payment);
    }

    // firstPaymentIsDeposit tells the UI whether a new payment should be a deposit.
    // Paid deposit details are also added when they are missing on the lease document.
    for (const lease of leases) {
      const firstPayment = firstPaymentByLease.get(String(lease._id));
      lease.set('firstPaymentIsDeposit', !firstPayment, { strict: false });
      if (firstPayment && !lease.securityDepositPaidAt) {
        lease.set('securityDepositPaidAt', firstPayment.paymentDate, { strict: false });
        lease.set('securityDepositRecordedBy', firstPayment.recordedBy, { strict: false });
      }
    }
  }
  res.json({ data: leases, pagination: pageInfo(page, limit, total) });
}));

// POST /api/v1/leases/:leaseId/payments
// Managers and administrators record payments for a lease through this endpoint.
router.post('/:leaseId/payments', authorize('landlord', 'admin'), validate(z.object({
  body: paymentRecordSchema,
  params: z.object({ leaseId: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
})), asyncHandler(async (req, res) => {
  // Load the lease and verify it belongs to a property managed by this user.
  const lease = await Lease.findById(req.params.leaseId);
  if (!lease) throw new ApiError(404, 'Lease not found');
  const { property } = await getUnitWithProperty(lease.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');

  // The earliest recorded payment for this lease is the security deposit.
  // Every later payment is monthly rent and must include a rent period.
  const priorPayment = await Payment.findOne({
    leaseId: lease._id,
    status: 'recorded'
  }).sort({ createdAt: 1, _id: 1 });
  const paymentType = priorPayment ? 'rent' : 'security_deposit';

  // Deposits may be recorded for draft or active leases; monthly rent needs an active lease.
  if (!['draft', 'active'].includes(lease.status)) {
    throw new ApiError(409, 'Payments can only be recorded for draft or active leases');
  }
  if (paymentType === 'rent' && lease.status !== 'active') {
    throw new ApiError(409, 'Monthly rent payments can only be recorded for active leases');
  }
  if (paymentType === 'rent' && !req.body.period) {
    throw new ApiError(400, 'A rent period is required for monthly rent payments');
  }

  // Deposits use a submitted month if supplied, otherwise the earliest rent period
  // or the lease start month. Rent payments always use the explicitly submitted month.
  const period = paymentType === 'security_deposit'
    ? req.body.period || getRentPeriods(lease)[0]?.period || new Date(lease.startDate).toISOString().slice(0, 7)
    : req.body.period;

  // Create the payment with references to the lease, property, tenant, and recorder.
  // The payment also gets TTD currency and an initial action-history entry.
  let payment;
  try {
    [payment] = await Payment.create([{
      ...req.body,
      period,
      type: paymentType,
      propertyId: property._id,
      leaseId: lease._id,
      tenantId: lease.tenantId,
      recordedBy: req.user._id,
      currency: 'TTD',
      status: 'recorded',
      history: [{ action: 'recorded', by: req.user._id }]
    }]);
  } catch (error) {
    // A concurrent request may record the deposit after this request checks.
    // Detect the unique-deposit index conflict and retry as rent when allowed.
    const depositAlreadyRecorded = error.code === 11000
      && error.keyPattern?.leaseId
      && error.keyPattern?.type;
    if (paymentType !== 'security_deposit' || !depositAlreadyRecorded) throw error;
    if (lease.status !== 'active' || !req.body.period) {
      throw new ApiError(409, 'This lease security deposit was just recorded. Refresh and record this as a rent payment with its period.');
    }
    [payment] = await Payment.create([{
      ...req.body,
      period: req.body.period,
      type: 'rent',
      propertyId: property._id,
      leaseId: lease._id,
      tenantId: lease.tenantId,
      recordedBy: req.user._id,
      currency: 'TTD',
      status: 'recorded',
      history: [{ action: 'recorded', by: req.user._id }]
    }]);
  }

  // Save deposit receipt metadata on the lease only when this payment is a deposit.
  const securityDepositRecorded = payment.type === 'security_deposit';
  if (securityDepositRecorded) {
    lease.securityDepositPaidAt = payment.paymentDate;
    lease.securityDepositRecordedBy = req.user._id;
    await lease.save();
  }

  // Notify the tenant and return both the payment and whether it was a deposit.
  const paymentDescription = securityDepositRecorded ? 'security deposit' : `${payment.period} rent`;
  await createNotification({
    recipientId: lease.tenantId,
    type: 'payment_recorded',
    title: 'Payment recorded',
    message: `Your ${paymentDescription} payment of TT$${Number(payment.amount).toFixed(2)} was recorded.`,
    destination: 'payments',
    resourceId: payment._id
  });
  res.status(201).json({ payment, securityDepositRecorded });
}));

// POST /api/v1/leases
// Creates a draft lease from an approved application or a directly selected tenant/unit pair.
router.post('/', authorize('landlord', 'admin'), validate(z.object({
  body: leaseCreateSchema,
  params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  // Resolve the application alternative or validate a direct tenant selection.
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

  // Verify property/manager authorization and that the unit can accept a lease.
  const { unit, property } = await getUnitWithProperty(unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  if (!['vacant', 'available'].includes(unit.status)) {
    throw new ApiError(409, 'Unit is not vacant');
  }

  // Reject dates that overlap another draft or active lease for the same unit.
  if (await findOverlappingLease(unit._id, req.body.startDate, req.body.endDate)) {
    throw new ApiError(409, 'Lease dates overlap an existing draft or active lease');
  }

  // Prefer values supplied on the request, otherwise use the unit's financial defaults.
  const monthlyRent = req.body.monthlyRent ?? unit.monthlyRent ?? unit.rent;
  const securityDeposit = req.body.securityDeposit ?? unit.securityDeposit ?? unit.deposit;

  // A newly created lease starts as draft; the property manager becomes the landlord reference.
  const lease = await Lease.create({
    propertyId: property._id, unitId: unit._id, tenantId,
    landlordId: property.managerId || property.ownerId, applicationId: application?._id,
    startDate: req.body.startDate, endDate: req.body.endDate,
    monthlyRent, securityDeposit, currency: 'TTD', terms: req.body.terms, status: 'draft'
  });
  res.status(201).json({ lease });
}));

// PATCH /api/v1/leases/:id/status
// Activates a draft lease or terminates a draft/active lease.
router.patch('/:id/status', authorize('landlord', 'admin'), validate(z.object({
  body: z.object({ status: z.enum(['active', 'terminated']) }),
  params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  // Load and authorize the lease before applying a status transition.
  const lease = await Lease.findById(req.params.id);
  if (!lease) throw new ApiError(404, 'Lease not found');
  const { property, unit } = await getUnitWithProperty(lease.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');

  // Activation is allowed only for drafts, vacant units, and non-overlapping dates.
  if (req.body.status === 'active') {
    if (lease.status !== 'draft') throw new ApiError(409, 'Only draft leases can be activated');
    if (!['vacant', 'available'].includes(unit.status)) throw new ApiError(409, 'Unit is not vacant');
    if (await findOverlappingLease(lease.unitId, lease.startDate, lease.endDate, lease._id)) {
      throw new ApiError(409, 'Lease dates overlap another draft or active lease');
    }
  } else if (!['draft', 'active'].includes(lease.status)) {
    throw new ApiError(409, 'Only draft or active leases can be terminated');
  }

  // Persist the requested state, then recalculate this unit's real occupancy.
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

  // Activating a lease sends a notification to the tenant.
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

// GET /api/v1/leases/:id
// Returns one populated lease when the viewer is an admin, tenant, or assigned manager.
router.get('/:id', validate(z.object({ body: z.object({}), params: idParams, query: z.object({}) })), asyncHandler(async (req, res) => {
  const lease = await Lease.findById(req.params.id).populate('tenantId', 'name email').populate('propertyId', 'name address').populate('unitId', 'unitNumber');
  if (!lease) throw new ApiError(404, 'Lease not found');

  // Compare the populated tenant and raw landlord references against the signed-in user.
  const isAllowed = req.user.role === 'admin' || lease.tenantId._id.equals(req.user._id) || lease.landlordId.equals(req.user._id);
  if (!isAllowed) throw new ApiError(403, 'You cannot view this lease');
  res.json({ lease });
}));

// Export the router so app.js can mount this module at /api/v1/leases.
export default router;
