// Creates and maintains capped in-app notification records on user documents.
import mongoose from 'mongoose';
import { Lease } from '../models/Lease.js';
import { Payment } from '../models/Payment.js';
import { User } from '../models/User.js';
import { ApiError } from './apiError.js';
import { getRentPeriods, rentDeadlinePassed } from './rent.js';

const MAX_NOTIFICATIONS_PER_USER = 50;

export async function createNotification({ recipientId, type, title, message, destination, resourceId, deduplicationKey }) {
  if (!recipientId) throw new ApiError(500, 'Notification recipient is required');

  const notification = {
    _id: new mongoose.Types.ObjectId(),
    type,
    title,
    message,
    destination,
    resourceId,
    ...(deduplicationKey ? { deduplicationKey } : {}),
    readAt: null,
    createdAt: new Date()
  };
  const filter = { _id: recipientId };
  if (deduplicationKey) {
    filter.notifications = { $not: { $elemMatch: { deduplicationKey } } };
  }
  const result = await User.updateOne(
    filter,
    { $push: { notifications: { $each: [notification], $slice: -MAX_NOTIFICATIONS_PER_USER } } },
    { timestamps: false }
  );
  if (result.matchedCount !== 1) {
    if (deduplicationKey && await User.exists({ _id: recipientId })) return null;
    throw new ApiError(500, 'Notification recipient was not found');
  }
  return notification;
}

export async function checkOverdueRentNotifications(now = new Date()) {
  const leases = await Lease.find({
    status: 'active',
    startDate: { $lte: now },
    endDate: { $gt: now }
  })
    .populate('tenantId', 'name')
    .populate('propertyId', 'name')
    .populate('unitId', 'unitNumber')
    .select('tenantId landlordId propertyId unitId startDate endDate monthlyRent rentOverdueNotifiedPeriods');
  if (leases.length === 0) return 0;

  const leaseIds = leases.map((lease) => lease._id);
  const paymentTotals = await Payment.aggregate([
    { $match: { leaseId: { $in: leaseIds }, status: 'recorded', type: { $ne: 'security_deposit' } } },
    { $group: { _id: { leaseId: '$leaseId', period: '$period' }, paid: { $sum: '$amount' } } }
  ]);
  const paidByLease = new Map();
  for (const total of paymentTotals) {
    const leaseKey = String(total._id.leaseId);
    const paidByPeriod = paidByLease.get(leaseKey) ?? new Map();
    paidByPeriod.set(total._id.period, total.paid ?? 0);
    paidByLease.set(leaseKey, paidByPeriod);
  }

  let notificationsCreated = 0;
  for (const lease of leases) {
    const leaseKey = String(lease._id);
    const paidByPeriod = paidByLease.get(leaseKey) ?? new Map();
    const notifiedPeriods = new Set(lease.rentOverdueNotifiedPeriods ?? []);
    const newNotifiedPeriods = [];
    const tenantName = lease.tenantId?.name || 'A tenant';
    const propertyName = lease.propertyId?.name || 'the rental property';
    const unitName = lease.unitId?.unitNumber ? `, unit ${lease.unitId.unitNumber}` : '';

    for (const { period, dueDate } of getRentPeriods(lease)) {
      if (!rentDeadlinePassed(dueDate, now) || notifiedPeriods.has(period)) continue;
      const amount = Math.max(0, lease.monthlyRent - (paidByPeriod.get(period) ?? 0));
      if (amount === 0) continue;

      const notification = await createNotification({
        recipientId: lease.landlordId,
        type: 'rent_overdue',
        title: 'Rent payment overdue',
        message: `${tenantName}'s ${period} rent for ${propertyName}${unitName} is overdue by TT$${amount.toFixed(2)}.`,
        destination: 'payments',
        resourceId: lease._id,
        deduplicationKey: `rent-overdue:${leaseKey}:${period}`
      });
      newNotifiedPeriods.push(period);
      if (notification) notificationsCreated += 1;
    }

    if (newNotifiedPeriods.length > 0) {
      await Lease.updateOne(
        { _id: lease._id },
        { $addToSet: { rentOverdueNotifiedPeriods: { $each: newNotifiedPeriods } } }
      );
    }
  }

  return notificationsCreated;
}
// Creates and maintains capped in-app notification records on user documents.
