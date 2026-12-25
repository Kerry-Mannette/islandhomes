import { Router } from 'express';
import { z } from 'zod';
import { Payment } from '../models/Payment.js';
import { Lease } from '../models/Lease.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getUnitWithProperty, canManageProperty } from '../utils/access.js';
import { getPagination, pageInfo } from '../utils/pagination.js';
import { positiveTtdAmount } from '../utils/money.js';

const router = Router();
router.use(authenticate);
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const paymentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  period: periodSchema.optional(),
  status: z.enum(['recorded', 'void']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().min(1).max(120).optional()
}).refine((query) => !query.from || !query.to || query.from <= query.to, {
  path: ['from'],
  message: 'from must not be later than to'
});
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const paymentRecordSchema = z.object({
  amount: positiveTtdAmount,
  paymentDate: z.coerce.date(),
  period: periodSchema.optional(),
  method: z.enum(['cash', 'bankTransfer', 'cheque']),
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional()
});

export function applyPaymentVoid(payment, reason, userId, voidedAt = new Date()) {
  payment.status = 'void';
  payment.voidReason = reason;
  payment.voidedAt = voidedAt;
  payment.voidedBy = userId;
  payment.history.push({ action: 'voided', by: userId, at: voidedAt, reason });
  return payment;
}

export function buildPaymentFilter({ role, userId, managerLeaseIds = [], matchingTenantIds, query }) {
  const filter = role === 'admin' ? {} : role === 'tenant' ? { tenantId: userId } : { leaseId: { $in: managerLeaseIds } };
  if (query.status) filter.status = query.status;
  if (query.period) filter.period = query.period;
  if (query.from || query.to) {
    filter.paymentDate = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lte: query.to } : {})
    };
  }
  if (query.search) {
    if (role === 'tenant') filter.tenantId = { $in: matchingTenantIds.filter((id) => String(id) === String(userId)) };
    else filter.tenantId = { $in: matchingTenantIds };
  }
  return filter;
}

router.get('/', validate(z.object({
  body: z.object({}), params: z.object({}), query: paymentQuerySchema
})), asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const { page, limit, skip } = getPagination(query);
  const managerLeaseIds = req.user.role === 'landlord'
    ? await Lease.distinct('_id', { landlordId: req.user._id })
    : [];
  let matchingTenantIds;
  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), 'i');
    matchingTenantIds = await User.distinct('_id', {
      role: 'tenant',
      $or: [{ name: searchRegex }, { email: searchRegex }]
    });
  }
  const filter = buildPaymentFilter({
    role: req.user.role,
    userId: req.user._id,
    managerLeaseIds,
    matchingTenantIds,
    query
  });
  const [payments, total] = await Promise.all([
    Payment.find(filter).populate('tenantId', 'name email').populate('recordedBy', 'name email')
      .populate({ path: 'leaseId', select: 'propertyId unitId monthlyRent', populate: [
        { path: 'propertyId', select: 'name' },
        { path: 'unitId', select: 'unitNumber' }
      ] }).sort({ paymentDate: -1 }).skip(skip).limit(limit),
    Payment.countDocuments(filter)
  ]);
  const propertyIds = [...new Set(payments
    .map((payment) => payment.propertyId || payment.leaseId?.propertyId?._id || payment.leaseId?.propertyId)
    .filter(Boolean)
    .map(String))];
  if (propertyIds.length) {
    const propertyLeases = await Lease.find({ propertyId: { $in: propertyIds } }).select('_id propertyId');
    const propertyByLeaseId = new Map(propertyLeases.map((lease) => [
      String(lease._id),
      String(lease.propertyId?._id || lease.propertyId)
    ]));
    const history = await Payment.find({
      $or: [
        { propertyId: { $in: propertyIds } },
        { leaseId: { $in: propertyLeases.map((lease) => lease._id) } }
      ],
      status: 'recorded'
    }).select('_id leaseId propertyId type').sort({ createdAt: 1, _id: 1 });
    const firstPaymentByProperty = new Map();
    for (const entry of history) {
      const propertyId = String(entry.propertyId || propertyByLeaseId.get(String(entry.leaseId)) || '');
      if (propertyId && !firstPaymentByProperty.has(propertyId)) {
        firstPaymentByProperty.set(propertyId, String(entry._id));
      }
      if (propertyId && entry.type === 'security_deposit') {
        firstPaymentByProperty.set(propertyId, String(entry._id));
      }
    }
    for (const payment of payments) {
      if (payment.propertyId) continue;
      const propertyId = String(payment.leaseId?.propertyId?._id || payment.leaseId?.propertyId || '');
      if (!propertyId) continue;
      if (firstPaymentByProperty.get(propertyId) === String(payment._id)) {
        payment.set('type', 'security_deposit');
      }
    }
  }
  res.json({ data: payments, pagination: pageInfo(page, limit, total) });
}));

router.post('/:id/void', authorize('landlord', 'admin'), validate(z.object({
  body: z.object({ reason: z.string().trim().min(1).max(500) }),
  params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.id);
  if (!payment) throw new ApiError(404, 'Payment not found');
  const lease = await Lease.findById(payment.leaseId);
  if (!lease) throw new ApiError(404, 'Lease not found');
  const { property } = await getUnitWithProperty(lease.unitId);
  if (!canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
  if (payment.status === 'void') throw new ApiError(409, 'Payment is already void');
  const voidedSecurityDeposit = payment.type === 'security_deposit';
  applyPaymentVoid(payment, req.body.reason, req.user._id);
  await payment.save();
  if (voidedSecurityDeposit) {
    lease.securityDepositPaidAt = undefined;
    lease.securityDepositRecordedBy = undefined;
    await lease.save();

    const propertyLeaseIds = await Lease.distinct('_id', { propertyId: property._id });
    const replacementDeposit = await Payment.findOne({
      $or: [
        { propertyId: property._id },
        { leaseId: { $in: propertyLeaseIds } }
      ],
      status: 'recorded',
      _id: { $ne: payment._id }
    }).sort({ createdAt: 1, _id: 1 });
    if (replacementDeposit) {
      replacementDeposit.type = 'security_deposit';
      replacementDeposit.propertyId = property._id;
      await replacementDeposit.save();
      const depositLease = String(replacementDeposit.leaseId) === String(lease._id)
        ? lease
        : await Lease.findById(replacementDeposit.leaseId);
      if (depositLease) {
        depositLease.securityDepositPaidAt = replacementDeposit.paymentDate;
        depositLease.securityDepositRecordedBy = replacementDeposit.recordedBy;
        await depositLease.save();
      }
    }
  }
  res.json({ payment });
}));

export default router;
