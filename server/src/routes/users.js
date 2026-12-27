// Administrator account management: listing, profile updates, and account deletion transfers.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Application } from '../models/Application.js';
import { Lease } from '../models/Lease.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { Payment } from '../models/Payment.js';
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getPagination, pageInfo } from '../utils/pagination.js';

const router = Router();
router.use(authenticate, authorize('admin'));

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.active === 'true' || req.query.active === 'false') filter.isActive = req.query.active === 'true';
  const [users, total] = await Promise.all([
    User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter)
  ]);
  res.json({ data: users, pagination: pageInfo(page, limit, total) });
}));

router.post('/', validate(z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().email().max(254),
    password: z.string().min(10).max(128),
    phone: z.string().trim().max(30).optional(),
    role: z.enum(['admin', 'landlord', 'tenant'])
  }),
  params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  const { name, email, password, phone, role } = req.body;
  const user = await User.create({ name, email, phone, role, passwordHash: await bcrypt.hash(password, 12) });
  res.status(201).json({ user });
}));

const userUpdate = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().max(30).optional(),
    role: z.enum(['admin', 'landlord', 'tenant']).optional(),
    isActive: z.boolean().optional()
  }).refine((value) => Object.keys(value).length > 0),
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
});

router.patch('/:id', validate(userUpdate), asyncHandler(async (req, res) => {
  if (req.body.isActive === false && String(req.params.id) === String(req.user._id)) {
    throw new ApiError(403, 'You cannot deactivate your own account');
  }
  const user = await User.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true }).select('-passwordHash');
  if (!user) return res.status(404).json({ error: { message: 'User not found' } });
  res.json({ user });
}));

router.delete('/:id', validate(z.object({
  body: z.object({
    replacementManagerId: z.string().regex(/^[a-f\d]{24}$/i).optional()
  }),
  params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }),
  query: z.object({})
})), asyncHandler(async (req, res) => {
  if (String(req.params.id) === String(req.user._id)) {
    throw new ApiError(403, 'You cannot delete your own account');
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const user = await User.findById(req.params.id).session(session);
      if (!user) throw new ApiError(404, 'User not found');

      if (user.role === 'landlord') {
        const replacementManagerId = req.body.replacementManagerId;
        if (!replacementManagerId || replacementManagerId === String(user._id)) {
          throw new ApiError(400, 'Select another active manager to receive this manager’s properties and records');
        }
        const replacementManager = await User.findOne({
          _id: replacementManagerId,
          role: 'landlord',
          isActive: true
        }).session(session);
        if (!replacementManager) throw new ApiError(400, 'Replacement manager must be an active property manager');

        const propertyFilter = {
          $or: [
            { managerId: user._id },
            { managerId: { $exists: false }, ownerId: user._id }
          ]
        };
        const properties = await Property.find(propertyFilter).select('_id').session(session);
        const propertyIds = properties.map(({ _id }) => _id);
        await Property.updateMany(propertyFilter, {
          $set: { managerId: replacementManager._id, ownerId: replacementManager._id }
        }, { session });
        await Lease.updateMany({
          $or: [{ landlordId: user._id }, { propertyId: { $in: propertyIds } }]
        }, { $set: { landlordId: replacementManager._id } }, { session });
        await Lease.updateMany({ securityDepositRecordedBy: user._id }, {
          $set: { securityDepositRecordedBy: replacementManager._id }
        }, { session });
        await Application.updateMany({ reviewedBy: user._id }, {
          $set: { reviewedBy: replacementManager._id }
        }, { session });
        await Payment.updateMany({ recordedBy: user._id }, {
          $set: { recordedBy: replacementManager._id }
        }, { session });
        await Payment.updateMany({ voidedBy: user._id }, {
          $set: { voidedBy: replacementManager._id }
        }, { session });
        await Payment.updateMany({ 'history.by': user._id }, {
          $set: { 'history.$[entry].by': replacementManager._id }
        }, { arrayFilters: [{ 'entry.by': user._id }], session });
        await MaintenanceRequest.updateMany({ assignedTo: user._id }, {
          $set: { assignedTo: replacementManager._id }
        }, { session });
        await MaintenanceRequest.updateMany({ 'notes.authorId': user._id }, {
          $set: { 'notes.$[note].authorId': replacementManager._id }
        }, { arrayFilters: [{ 'note.authorId': user._id }], session });
      } else if (user.role === 'tenant') {
        const leases = await Lease.find({ tenantId: user._id }).select('_id unitId status').session(session);
        const leaseIds = leases.map((lease) => lease._id);
        const paymentFilter = {
          $or: [{ tenantId: user._id }, { leaseId: { $in: leaseIds } }]
        };
        const applications = await Application.find({ tenantId: user._id }).select('_id').session(session);
        const payments = await Payment.find(paymentFilter).select('_id').session(session);
        const maintenanceRequests = await MaintenanceRequest.find({ tenantId: user._id }).select('_id').session(session);
        const relatedRecordIds = [
          ...leaseIds,
          ...applications.map(({ _id }) => _id),
          ...payments.map(({ _id }) => _id),
          ...maintenanceRequests.map(({ _id }) => _id)
        ];

        if (relatedRecordIds.length) {
          await User.updateMany(
            { _id: { $ne: user._id } },
            { $pull: { notifications: { resourceId: { $in: relatedRecordIds } } } },
            { session }
          );
        }
        await MaintenanceRequest.updateMany(
          { tenantId: { $ne: user._id }, 'notes.authorId': user._id },
          { $pull: { notes: { authorId: user._id } } },
          { session }
        );

        await Application.deleteMany({ tenantId: user._id }, { session });
        await Payment.deleteMany(paymentFilter, { session });
        await MaintenanceRequest.deleteMany({ tenantId: user._id }, { session });
        await Lease.deleteMany({ tenantId: user._id }, { session });

        const occupiedUnitIds = [...new Set(leases
          .filter((lease) => lease.status === 'active')
          .map((lease) => String(lease.unitId)))];
        const now = new Date();
        for (const unitId of occupiedUnitIds) {
          const unit = await Unit.findById(unitId).session(session);
          if (!unit || !['vacant', 'available', 'occupied', 'rented'].includes(unit.status)) continue;
          const hasCurrentLease = await Lease.exists({
            unitId,
            status: 'active',
            startDate: { $lte: now },
            endDate: { $gt: now }
          }).session(session);
          unit.status = hasCurrentLease ? 'occupied' : 'vacant';
          await unit.save({ session });
        }
      } else {
        throw new ApiError(409, 'Administrator accounts cannot be permanently deleted');
      }

      const deletion = await User.deleteOne({ _id: user._id }, { session });
      if (!deletion.deletedCount) throw new ApiError(404, 'User not found');
    });
  } finally {
    await session.endSession();
  }
  res.status(204).end();
}));

export default router;
// Administrator account management: listing, profile updates, and account deletion transfers.
