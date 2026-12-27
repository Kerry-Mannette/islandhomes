// Property ownership, manager scope, unit lookup, and deposit-reservation helpers.
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { Lease } from '../models/Lease.js';
import { ApiError } from './apiError.js';

export function depositReservedLeaseFilter() {
  return {
    status: { $in: ['draft', 'active'] },
    securityDepositPaidAt: { $exists: true, $ne: null }
  };
}

export async function hasPaidSecurityDepositReservation(unitId) {
  return Lease.exists({ unitId, ...depositReservedLeaseFilter() });
}

export async function getOwnedProperty(propertyId, user) {
  const property = await Property.findById(propertyId);
  if (!property) throw new ApiError(404, 'Property not found');
  const managerId = property.managerId || property.ownerId;
  if (user.role !== 'admin' && !managerId?.equals(user._id)) throw new ApiError(403, 'You do not manage this property');
  return property;
}

export async function getUnitWithProperty(unitId) {
  const unit = await Unit.findById(unitId);
  if (!unit) throw new ApiError(404, 'Unit not found');
  const property = await Property.findById(unit.propertyId);
  if (!property || !property.isActive) throw new ApiError(404, 'Property not found');
  return { unit, property };
}

export function canManageProperty(property, user) {
  const managerId = property.managerId || property.ownerId;
  return user.role === 'admin' || Boolean(managerId?.equals(user._id));
}

export function managerPropertyFilter(user) {
  return {
    $or: [
      { managerId: user._id },
      { managerId: { $exists: false }, ownerId: user._id }
    ]
  };
}
// Property ownership, manager scope, unit lookup, and deposit-reservation helpers.
