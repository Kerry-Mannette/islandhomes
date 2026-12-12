import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { Lease } from '../models/Lease.js';
import { Property } from '../models/Property.js';
import { Unit } from '../models/Unit.js';
import { User } from '../models/User.js';

const demoLeaseTerms = 'Island Homes synthetic demo lease';
const tenantDefinitions = [
  { name: 'Demo Tenant One', email: 'demo.tenant1@example.test' },
  { name: 'Demo Tenant Two', email: 'demo.tenant2@example.test' },
  { name: 'Demo Tenant Three', email: 'demo.tenant3@example.test' },
  { name: 'Demo Tenant Four', email: 'demo.tenant4@example.test' }
];
const propertyDefinitions = [
  {
    name: 'Palm Court Apartments (Demo)',
    description: 'Synthetic sample property for testing Island Homes listings and management.',
    type: 'apartment',
    address: { street: '12 Demo Palm Lane', city: 'Chaguanas', region: 'Chaguanas', postalCode: '00000', country: 'TT' },
    amenities: ['Parking', 'Laundry'],
    units: [
      { unitNumber: 'A1', bedrooms: 2, bathrooms: 1, squareFeet: 950, monthlyRent: 4500, securityDeposit: 4500, status: 'vacant' },
      { unitNumber: 'A2', bedrooms: 2, bathrooms: 1, squareFeet: 950, monthlyRent: 4200, securityDeposit: 4200, status: 'occupied', tenantIndex: 0 }
    ]
  },
  {
    name: 'Garden View Home (Demo)',
    description: 'Synthetic sample home with a current demo lease.',
    type: 'house',
    address: { street: '24 Sample Hill Road', city: 'San Fernando', region: 'San Fernando', postalCode: '00000', country: 'TT' },
    amenities: ['Garden', 'Parking'],
    units: [
      { unitNumber: '1', bedrooms: 3, bathrooms: 2, squareFeet: 1400, monthlyRent: 5600, securityDeposit: 5600, status: 'occupied', tenantIndex: 1 },
      { unitNumber: '2', bedrooms: 2, bathrooms: 1, squareFeet: 1050, monthlyRent: 4800, securityDeposit: 4800, status: 'vacant' }
    ]
  },
  {
    name: 'Cove Side Townhouse (Demo)',
    description: 'Synthetic sample rental, available for public listing tests.',
    type: 'townhouse',
    address: { street: '8 Example Cove', city: 'Scarborough', region: 'Tobago', postalCode: '00000', country: 'TT' },
    amenities: ['Balcony', 'Parking'],
    units: [
      { unitNumber: '1', bedrooms: 2, bathrooms: 2, squareFeet: 1100, monthlyRent: 6500, securityDeposit: 6500, status: 'vacant' },
      { unitNumber: '2', bedrooms: 2, bathrooms: 1, squareFeet: 980, monthlyRent: 5900, securityDeposit: 5900, status: 'occupied', tenantIndex: 2 }
    ]
  },
  {
    name: 'Harbour Point Apartments (Demo)',
    description: 'Synthetic sample property with one occupied and one vacant demo unit.',
    type: 'apartment',
    address: { street: '40 Sample Bay Road', city: 'Port of Spain', region: 'Port of Spain', postalCode: '00000', country: 'TT' },
    amenities: ['Elevator', 'Parking'],
    units: [
      { unitNumber: '1A', bedrooms: 2, bathrooms: 2, squareFeet: 1050, monthlyRent: 7200, securityDeposit: 7200, status: 'occupied', tenantIndex: 3 },
      { unitNumber: '1B', bedrooms: 1, bathrooms: 1, squareFeet: 720, monthlyRent: 5200, securityDeposit: 5200, status: 'vacant' }
    ]
  }
];

async function ensureDemoTenant(definition, password) {
  let tenant = await User.findOne({ email: definition.email });
  if (tenant && tenant.role !== 'tenant') {
    throw new Error(`${definition.email} already belongs to a non-tenant account.`);
  }
  if (!tenant) {
    if (!password || password.length < 12) {
      throw new Error('Set DEMO_TENANT_PASSWORD to a password of at least 12 characters before creating demo tenants.');
    }
    tenant = await User.create({
      ...definition,
      passwordHash: await bcrypt.hash(password, 12),
      role: 'tenant',
      isActive: true
    });
  } else if (!tenant.isActive) {
    tenant.isActive = true;
    await tenant.save();
  }
  return tenant;
}

async function ensureProperty(definition, managerId) {
  let property = await Property.findOne({ name: definition.name });
  if (property && property.address.street !== definition.address.street) {
    throw new Error(`A different property already uses the demo name "${definition.name}".`);
  }
  if (!property) property = new Property({ name: definition.name });
  Object.assign(property, {
    name: definition.name,
    description: definition.description,
    type: definition.type,
    address: definition.address,
    amenities: definition.amenities,
    managerId,
    ownerId: managerId,
    isActive: true
  });
  await property.save();
  return property;
}

async function ensureUnit(property, definition, tenants, managerId) {
  let unit = await Unit.findOne({ propertyId: property._id, unitNumber: definition.unitNumber });
  if (unit) {
    const conflictingLease = await Lease.exists({
      unitId: unit._id,
      status: 'active',
      terms: { $ne: demoLeaseTerms }
    });
    if (conflictingLease) {
      throw new Error(`Demo unit ${property.name} ${definition.unitNumber} already has a non-demo active lease.`);
    }
  } else {
    unit = new Unit({ propertyId: property._id, unitNumber: definition.unitNumber });
  }

  Object.assign(unit, {
    propertyId: property._id,
    unitNumber: definition.unitNumber,
    bedrooms: definition.bedrooms,
    bathrooms: definition.bathrooms,
    squareFeet: definition.squareFeet,
    monthlyRent: definition.monthlyRent,
    securityDeposit: definition.securityDeposit,
    currency: 'TTD',
    status: definition.status
  });
  await unit.save();

  if (definition.tenantIndex === undefined) return unit;
  const tenant = tenants[definition.tenantIndex];
  const startDate = new Date();
  const endDate = new Date(startDate);
  endDate.setUTCFullYear(endDate.getUTCFullYear() + 1);
  const lease = await Lease.findOne({ unitId: unit._id, terms: demoLeaseTerms });
  const leaseData = {
    propertyId: property._id,
    unitId: unit._id,
    tenantId: tenant._id,
    landlordId: managerId,
    startDate,
    endDate,
    monthlyRent: definition.monthlyRent,
    securityDeposit: definition.securityDeposit,
    currency: 'TTD',
    status: 'active',
    terms: demoLeaseTerms
  };
  if (lease) {
    Object.assign(lease, leaseData);
    await lease.save();
  } else {
    await Lease.create(leaseData);
  }
  return unit;
}

try {
  await connectDatabase();

  const managerEmail = process.env.MANAGER_EMAIL?.toLowerCase();
  if (!managerEmail) throw new Error('Set MANAGER_EMAIL to an active property manager account before seeding demo data.');
  const manager = await User.findOne({ email: managerEmail, role: 'landlord', isActive: true });
  if (!manager) throw new Error('The MANAGER_EMAIL account must exist as an active property manager; run the standard seed first.');

  const password = process.env.DEMO_TENANT_PASSWORD;
  const tenants = [];
  for (const definition of tenantDefinitions) {
    tenants.push(await ensureDemoTenant(definition, password));
  }

  let propertyCount = 0;
  let unitCount = 0;
  let leaseCount = 0;
  for (const definition of propertyDefinitions) {
    const property = await ensureProperty(definition, manager._id);
    propertyCount += 1;
    for (const unitDefinition of definition.units) {
      await ensureUnit(property, unitDefinition, tenants, manager._id);
      unitCount += 1;
      if (unitDefinition.tenantIndex !== undefined) leaseCount += 1;
    }
  }

  console.log(`Demo data is ready: ${propertyCount} properties, ${unitCount} units, ${leaseCount} active leases, and ${tenants.length} synthetic tenants.`);
  console.log(`Demo tenant logins: ${tenants.map(({ email }) => email).join(', ')}`);
  console.log('Demo tenant accounts use the DEMO_TENANT_PASSWORD set in server/.env.');
} catch (error) {
  console.error('Unable to seed demo data:', error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
