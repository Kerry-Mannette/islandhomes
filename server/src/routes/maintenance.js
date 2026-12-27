// Maintenance-request creation, role-scoped listing, assignment, and status transitions.
import { Router } from 'express';
import { z } from 'zod';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { Lease } from '../models/Lease.js';
import { Property } from '../models/Property.js';
import { User } from '../models/User.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError, asyncHandler } from '../utils/apiError.js';
import { getUnitWithProperty, canManageProperty, managerPropertyFilter } from '../utils/access.js';
import { getPagination, pageInfo } from '../utils/pagination.js';
import { createNotification } from '../utils/notifications.js';

const router = Router();
router.use(authenticate);
const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
export const maintenanceQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['open', 'assigned', 'in_progress', 'resolved', 'closed']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'emergency']).optional(),
  category: z.enum(['plumbing', 'electrical', 'appliance', 'structural', 'pest', 'other']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().min(1).max(120).optional()
}).refine((query) => !query.from || !query.to || query.from <= query.to, {
  path: ['from'],
  message: 'from must not be later than to'
});
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const transitions = {
  open: ['assigned'],
  assigned: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed'],
  closed: []
};

export function canTransitionMaintenance(status, nextStatus, role) {
  if (!transitions[status]?.includes(nextStatus)) return false;
  return nextStatus === 'closed' ? role === 'tenant' : ['landlord', 'admin'].includes(role);
}

export function buildMaintenanceFilter({ role, userId, propertyIds = [], matchingTenantIds, query }) {
  const filter = role === 'tenant' ? { tenantId: userId }
    : role === 'admin' ? {}
      : { propertyId: { $in: propertyIds } };
  if (query.status) filter.status = query.status;
  if (query.priority) filter.priority = query.priority;
  if (query.category) filter.category = query.category;
  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lte: query.to } : {})
    };
  }
  if (query.search) {
    filter.tenantId = {
      $in: role === 'tenant'
        ? matchingTenantIds.filter((id) => String(id) === String(userId))
        : matchingTenantIds
    };
  }
  return filter;
}

router.get('/', validate(z.object({
  body: z.object({}), params: z.object({}), query: maintenanceQuerySchema
})), asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const { page, limit, skip } = getPagination(query);
  const propertyIds = req.user.role === 'landlord'
    ? await Property.distinct('_id', managerPropertyFilter(req.user))
    : [];
  let matchingTenantIds;
  if (query.search) {
    const searchRegex = new RegExp(escapeRegex(query.search), 'i');
    matchingTenantIds = await User.distinct('_id', {
      role: 'tenant',
      $or: [{ name: searchRegex }, { email: searchRegex }]
    });
  }
  const filter = buildMaintenanceFilter({
    role: req.user.role,
    userId: req.user._id,
    propertyIds,
    matchingTenantIds,
    query
  });
  const [requests, total] = await Promise.all([
    MaintenanceRequest.find(filter).populate('tenantId', 'name email').populate('assignedTo', 'name email')
      .populate('propertyId', 'name address').populate('unitId', 'unitNumber')
      .sort({ createdAt: -1 }).skip(skip).limit(limit),
    MaintenanceRequest.countDocuments(filter)
  ]);
  res.json({ data: requests, pagination: pageInfo(page, limit, total) });
}));

router.post('/', authorize('tenant'), validate(z.object({
  body: z.object({
    unitId: z.string().regex(/^[a-f\d]{24}$/i),
    category: z.enum(['plumbing', 'electrical', 'appliance', 'structural', 'pest', 'other']),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(4000),
    priority: z.enum(['low', 'medium', 'high', 'emergency']).default('medium'),
    initialNote: z.string().trim().min(1).max(2000).optional()
  }),
  params: z.object({}), query: z.object({})
})), asyncHandler(async (req, res) => {
  const { unit, property } = await getUnitWithProperty(req.body.unitId);
  const now = new Date();
  const lease = await Lease.exists({
    unitId: unit._id,
    tenantId: req.user._id,
    status: 'active',
    startDate: { $lte: now },
    endDate: { $gt: now }
  });
  if (!lease) throw new ApiError(403, 'A current active lease is required to submit a maintenance request');
  const { initialNote, ...body } = req.body;
  const request = await MaintenanceRequest.create({
    ...body,
    unitId: unit._id,
    propertyId: property._id,
    tenantId: req.user._id,
    status: 'open',
    notes: initialNote ? [{ authorId: req.user._id, body: initialNote }] : []
  });
  res.status(201).json({ request });
}));

router.patch('/:id/status', validate(z.object({
  body: z.object({
    status: z.enum(['assigned', 'in_progress', 'resolved', 'closed']),
    assignedTo: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    note: z.string().trim().min(1).max(2000).optional()
  }),
  params: idParams, query: z.object({})
})), asyncHandler(async (req, res) => {
  const request = await MaintenanceRequest.findById(req.params.id);
  if (!request) throw new ApiError(404, 'Maintenance request not found');
  if (!canTransitionMaintenance(request.status, req.body.status, req.user.role)) {
    throw new ApiError(409, 'Invalid maintenance status transition for this role');
  }

  let property;
  if (req.user.role === 'tenant') {
    if (!request.tenantId.equals(req.user._id) || request.status !== 'resolved') {
      throw new ApiError(403, 'Tenants may only confirm resolution of their own request');
    }
    property = await Property.findById(request.propertyId);
    if (!property) throw new ApiError(404, 'Property not found');
    request.closedAt = new Date();
  } else {
    property = await Property.findById(request.propertyId);
    if (!property || !canManageProperty(property, req.user)) throw new ApiError(403, 'You do not manage this property');
    if (req.body.status === 'assigned') {
      const propertyManager = property.managerId || property.ownerId;
      const assignedTo = req.body.assignedTo || propertyManager;
      const assignee = await User.findOne({ _id: assignedTo, role: { $in: ['landlord', 'admin'] }, isActive: true });
      if (!assignee) throw new ApiError(400, 'Assignee must be an active manager');
      if (req.user.role !== 'admin' && !propertyManager.equals(assignee._id)) {
        throw new ApiError(403, 'Managers may assign requests only to the property manager');
      }
      request.assignedTo = assignee._id;
    } else if (req.body.assignedTo) {
      throw new ApiError(400, 'assignedTo can only be set when assigning a request');
    }
    if (req.body.status === 'resolved') request.resolvedAt = new Date();
  }

  if (req.body.note) request.notes.push({ authorId: req.user._id, body: req.body.note });
  request.status = req.body.status;
  await request.save();
  const recipientId = req.user.role === 'tenant'
    ? property.managerId || property.ownerId
    : request.tenantId;
  const statusLabel = req.body.status.replace(/_/g, ' ');
  await createNotification({
    recipientId,
    type: 'maintenance_status',
    title: 'Maintenance request updated',
    message: `"${request.title}" is now ${statusLabel}.`,
    destination: 'maintenance',
    resourceId: request._id
  });
  res.json({ request });
}));

export default router;
// Maintenance-request creation, role-scoped listing, assignment, and status transitions.
