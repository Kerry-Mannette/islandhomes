// Role-specific dashboard metrics and recent activity for tenants and managers.
import { Router } from 'express';
import { Application } from '../models/Application.js';
import { Lease } from '../models/Lease.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { Payment } from '../models/Payment.js';
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../utils/apiError.js';
import { managerPropertyFilter } from '../utils/access.js';
import { buildRentSchedule } from '../utils/rent.js';

const router = Router();
router.use(authenticate);
const historyLimit = 10;

export function buildPortfolioDashboard(stats) {
  const { role, properties, units, availableUnits, occupiedUnits } = stats;
  return {
    role,
    properties,
    units,
    availableUnits,
    occupiedUnits,
    occupancyRate: units === 0 ? 0 : Number(((occupiedUnits / units) * 100).toFixed(2)),
    activeLeases: stats.activeLeases,
    pendingApplications: stats.pendingApplications,
    openMaintenanceRequests: stats.openMaintenanceRequests,
    outstandingPayments: stats.outstandingPayments,
    rentCollected: stats.rentCollected,
    rentDue: stats.rentDue,
    overdueCount: stats.overdueCount,
    endingLeases: stats.endingLeases
  };
}

export function buildTenantDashboard(stats) {
  return {
    role: 'tenant',
    currentLease: stats.currentLease,
    outstandingBalance: stats.outstandingBalance,
    nextRentDue: stats.nextRentDue,
    pendingApplications: stats.pendingApplications,
    openMaintenanceRequests: stats.openMaintenanceRequests,
    paymentHistory: stats.paymentHistory,
    maintenanceHistory: stats.maintenanceHistory
  };
}

router.get('/', asyncHandler(async (req, res) => {
  const now = new Date();
  const period = now.toISOString().slice(0, 7);
  const monthStart = new Date(`${period}-01T00:00:00.000Z`);
  const nextMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  if (req.user.role === 'tenant') {
    const currentLease = await Lease.findOne({
      tenantId: req.user._id, status: 'active', startDate: { $lte: now }, endDate: { $gt: now }
    })
        .sort({ endDate: 1 })
        .populate('propertyId', 'name address')
        .populate('unitId', 'unitNumber bedrooms bathrooms');
    const [paymentTotals, paymentHistory, maintenanceHistory, pendingApplications, openMaintenanceRequests] = await Promise.all([
      Payment.aggregate([
        { $match: { tenantId: req.user._id, leaseId: currentLease?._id, status: 'recorded', type: { $ne: 'security_deposit' } } },
        { $group: { _id: '$period', paid: { $sum: '$amount' } } }
      ]),
      Payment.find({ tenantId: req.user._id })
        .sort({ createdAt: -1 })
        .limit(historyLimit)
        .populate({ path: 'leaseId', select: 'propertyId unitId', populate: [
          { path: 'propertyId', select: 'name' },
          { path: 'unitId', select: 'unitNumber' }
        ] }),
      MaintenanceRequest.find({ tenantId: req.user._id })
        .sort({ createdAt: -1 })
        .limit(historyLimit)
        .populate('propertyId', 'name')
        .populate('unitId', 'unitNumber'),
      Application.countDocuments({ tenantId: req.user._id, status: { $in: ['submitted', 'under_review'] } }),
      MaintenanceRequest.countDocuments({ tenantId: req.user._id, status: { $in: ['open', 'assigned', 'in_progress'] } })
    ]);

    const paidByPeriod = new Map(paymentTotals.map(({ _id, paid }) => [_id, paid]));
    const rentSchedule = currentLease
      ? buildRentSchedule(currentLease, paidByPeriod, now)
      : { outstandingBalance: 0, nextRentDue: null };
    return res.json(buildTenantDashboard({
      currentLease,
      outstandingBalance: rentSchedule.outstandingBalance,
      nextRentDue: rentSchedule.nextRentDue,
      pendingApplications,
      openMaintenanceRequests,
      paymentHistory,
      maintenanceHistory
    }));
  }

  const isAdmin = req.user.role === 'admin';
  const propertyFilter = isAdmin ? {} : managerPropertyFilter(req.user);
  const activePropertyIds = await Property.distinct('_id', { ...propertyFilter, isActive: true });
  const unitFilter = {
    status: { $in: ['vacant', 'occupied', 'maintenance', 'available', 'rented'] },
    propertyId: { $in: activePropertyIds }
  };
  const leaseFilter = isAdmin ? {} : { landlordId: req.user._id };
  const [unitIds, leaseIds] = await Promise.all([
    Unit.distinct('_id', unitFilter),
    Lease.distinct('_id', leaseFilter)
  ]);
  const endingSoon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  const [
    propertyCount,
    unitMetrics,
    activeLeases,
    pendingApplications,
    openMaintenanceRequests,
    paymentMetrics,
    rentDueMetrics,
    activeRentLeases,
    overduePaymentTotals,
    endingLeases
  ] = await Promise.all([
    Property.countDocuments(propertyFilter),
    Unit.aggregate([
      { $match: unitFilter },
      { $group: {
        _id: null,
        units: { $sum: 1 },
        availableUnits: { $sum: { $cond: [{ $in: ['$status', ['vacant', 'available']] }, 1, 0] } },
        occupiedUnits: { $sum: { $cond: [{ $in: ['$status', ['occupied', 'rented']] }, 1, 0] } }
      } }
    ]),
    Lease.countDocuments({ ...leaseFilter, status: 'active' }),
    Application.countDocuments({ unitId: { $in: unitIds }, status: { $in: ['submitted', 'under_review'] } }),
    MaintenanceRequest.countDocuments({
      ...(!isAdmin ? { propertyId: { $in: activePropertyIds } } : {}),
      status: { $in: ['open', 'assigned', 'in_progress'] }
    }),
    Payment.aggregate([
      { $match: { leaseId: { $in: leaseIds }, period, status: 'recorded', type: { $ne: 'security_deposit' } } },
      { $group: { _id: null, rentCollected: { $sum: '$amount' } } }
    ]),
    Lease.aggregate([
      { $match: {
        ...leaseFilter,
        status: 'active',
        startDate: { $lt: nextMonthStart },
        endDate: { $gte: monthStart }
      } },
      { $lookup: {
        from: Payment.collection.name,
        let: { leaseId: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [
            { $eq: ['$leaseId', '$$leaseId'] },
            { $eq: ['$period', period] },
            { $eq: ['$status', 'recorded'] },
            { $ne: ['$type', 'security_deposit'] }
          ] } } },
          { $group: { _id: null, paid: { $sum: '$amount' } } }
        ],
        as: 'periodPayments'
      } },
      { $addFields: { paid: { $ifNull: [{ $arrayElemAt: ['$periodPayments.paid', 0] }, 0] } } },
      { $group: {
        _id: null,
        rentDue: { $sum: { $max: [0, { $subtract: ['$monthlyRent', '$paid'] }] } },
        outstandingPayments: { $sum: { $cond: [{ $gt: ['$monthlyRent', '$paid'] }, 1, 0] } }
      } }
    ]),
    Lease.find({
      ...leaseFilter,
      status: 'active',
      startDate: { $lte: now },
      endDate: { $gt: now }
    }).select('_id startDate endDate monthlyRent'),
    Payment.aggregate([
      { $match: { leaseId: { $in: leaseIds }, status: 'recorded', type: { $ne: 'security_deposit' } } },
      { $group: {
        _id: { leaseId: '$leaseId', period: '$period' },
        paid: { $sum: '$amount' }
      } }
    ]),
    Lease.countDocuments({ ...leaseFilter, status: 'active', endDate: { $gte: now, $lte: endingSoon } })
  ]);
  const units = unitMetrics[0]?.units ?? 0;
  const financials = paymentMetrics[0] ?? {};
  const dueMetrics = rentDueMetrics[0] ?? {};
  const paidByLease = new Map();
  for (const total of overduePaymentTotals) {
    const leaseKey = String(total._id.leaseId);
    const paidByPeriod = paidByLease.get(leaseKey) ?? new Map();
    paidByPeriod.set(total._id.period, total.paid ?? 0);
    paidByLease.set(leaseKey, paidByPeriod);
  }
  const overdueCount = activeRentLeases.reduce((count, lease) => (
    count + buildRentSchedule(lease, paidByLease.get(String(lease._id)) ?? new Map(), now).overdueCount
  ), 0);

  res.json(buildPortfolioDashboard({
    role: req.user.role,
    properties: propertyCount,
    units,
    availableUnits: unitMetrics[0]?.availableUnits ?? 0,
    occupiedUnits: unitMetrics[0]?.occupiedUnits ?? 0,
    activeLeases,
    pendingApplications,
    openMaintenanceRequests,
    outstandingPayments: dueMetrics.outstandingPayments ?? 0,
    rentCollected: financials.rentCollected ?? 0,
    rentDue: dueMetrics.rentDue ?? 0,
    overdueCount,
    endingLeases
  }));
}));

export default router;
// Role-specific dashboard metrics and recent activity for tenants and managers.
