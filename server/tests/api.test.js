import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-that-is-long-enough-123456';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const [
  { default: app },
  { User },
  { Property },
  { Unit },
  { Application },
  { Lease },
  { Payment },
  { MaintenanceRequest },
  { getPagination },
  { listingQuerySchema, buildListingFilters },
  { buildPortfolioDashboard, buildTenantDashboard },
  { unitBodySchema },
  { applicationBodySchema },
  { leaseCreateSchema, leasePeriodsOverlap, updateUnitOccupancy },
  { paymentRecordSchema, paymentQuerySchema, buildPaymentFilter, applyPaymentVoid },
  { maintenanceQuerySchema, buildMaintenanceFilter, canTransitionMaintenance },
  { tenantQuerySchema, buildTenantFilter },
  { propertyBodySchema }
] = await Promise.all([
  import('../src/app.js'),
  import('../src/models/User.js'),
  import('../src/models/Property.js'),
  import('../src/models/Unit.js'),
  import('../src/models/Application.js'),
  import('../src/models/Lease.js'),
  import('../src/models/Payment.js'),
  import('../src/models/MaintenanceRequest.js'),
  import('../src/utils/pagination.js'),
  import('../src/routes/listings.js'),
  import('../src/routes/dashboard.js'),
  import('../src/routes/units.js'),
  import('../src/routes/applications.js'),
  import('../src/routes/leases.js'),
  import('../src/routes/payments.js'),
  import('../src/routes/maintenance.js'),
  import('../src/routes/tenants.js'),
  import('../src/routes/properties.js')
]);

test('property photos accept only bounded JPEG data URLs', () => {
  const property = {
    name: 'Photo property',
    address: { street: '1 Test Street', city: 'Chaguanas', region: 'Chaguanas' },
    image: 'data:image/jpeg;base64,SGVsbG8='
  };
  assert.equal(propertyBodySchema.safeParse(property).success, true);
  assert.equal(propertyBodySchema.safeParse({ ...property, image: 'data:image/svg+xml;base64,PHN2Zz4=' }).success, false);
  assert.equal(propertyBodySchema.safeParse({ ...property, image: `data:image/jpeg;base64,${'a'.repeat(500001)}` }).success, false);
});

test('property galleries accept at most four bounded JPEG data URLs', () => {
  const property = {
    name: 'Gallery property',
    address: { street: '1 Test Street', city: 'Chaguanas', region: 'Chaguanas' },
    images: Array(4).fill('data:image/jpeg;base64,SGVsbG8=')
  };
  assert.equal(propertyBodySchema.safeParse(property).success, true);
  assert.equal(propertyBodySchema.safeParse({ ...property, images: [...property.images, property.images[0]] }).success, false);
  assert.equal(propertyBodySchema.safeParse({
    ...property,
    images: [`data:image/jpeg;base64,${'a'.repeat(300001)}`]
  }).success, false);
});

test('public listing details reject malformed unit ids', async () => {
  const response = await request(app).get('/api/v1/listings/not-an-id');
  assert.equal(response.status, 400);
});

test('public listing details return gallery data only for an available unit and active property', async () => {
  const originalFindOne = Unit.findOne;
  const unitId = new mongoose.Types.ObjectId();
  const listing = {
    _id: unitId,
    status: 'vacant',
    monthlyRent: 4500,
    propertyId: {
      _id: new mongoose.Types.ObjectId(),
      isActive: true,
      images: ['data:image/jpeg;base64,SGVsbG8=']
    }
  };
  let filter;
  let populateOptions;
  Unit.findOne = (query) => {
    filter = query;
    return {
      populate: async (options) => {
        populateOptions = options;
        return listing;
      }
    };
  };
  try {
    const response = await request(app).get(`/api/v1/listings/${unitId}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data.propertyId.images.length, 1);
    assert.deepEqual(filter, { _id: unitId.toString(), status: { $in: ['vacant', 'available'] } });
    assert.equal(populateOptions.match.isActive, true);
    assert.match(populateOptions.select, /images/);
  } finally {
    Unit.findOne = originalFindOne;
  }
});

test('lease documents validate dates without a middleware callback', async () => {
  const dates = {
    propertyId: new mongoose.Types.ObjectId(),
    unitId: new mongoose.Types.ObjectId(),
    tenantId: new mongoose.Types.ObjectId(),
    landlordId: new mongoose.Types.ObjectId(),
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: new Date('2027-01-01T00:00:00.000Z'),
    monthlyRent: 5000,
    securityDeposit: 5000,
    currency: 'TTD',
    status: 'active'
  };
  await assert.doesNotReject(() => new Lease(dates).validate());
  await assert.rejects(
    new Lease({ ...dates, endDate: new Date('2025-12-31T00:00:00.000Z') }).validate(),
    /endDate must be later than startDate/
  );
});

test('health endpoint responds without opening a database connection', async () => {
  const response = await request(app).get('/api/v1/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
  assert.equal(response.body.database, 'disconnected');
  assert.ok(response.headers['content-security-policy']);
  assert.match(response.headers['content-security-policy'], /script-src[^;]*https:\/\/kit\.fontawesome\.com/);
  assert.match(response.headers['content-security-policy'], /font-src[^;]*https:\/\/ka-f\.fontawesome\.com/);
  assert.equal(response.headers['x-powered-by'], undefined);
  const legacy = await request(app).get('/api/health');
  assert.equal(legacy.status, 404);
});

test('versioned routes do not leave the legacy API prefix mounted', async () => {
  const response = await request(app).get('/api/v1/health');
  assert.equal(response.status, 200);
  assert.equal((await request(app).get('/api/health')).status, 404);
});

test('protected routes reject requests without a token', async () => {
  const response = await request(app).get('/api/v1/properties');
  assert.equal(response.status, 401);
  assert.equal(response.body.error.message, 'Authentication required');
});

test('property list includes per-property unit and occupancy metrics', async () => {
  const originals = {
    userFindById: User.findById,
    propertyFind: Property.find,
    propertyCountDocuments: Property.countDocuments,
    unitAggregate: Unit.aggregate
  };
  const userId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const emptyPropertyId = new mongoose.Types.ObjectId();
  const properties = [
    { _id: propertyId, name: 'Occupied property', toObject() { return { _id: this._id, name: this.name }; } },
    { _id: emptyPropertyId, name: 'Empty property', toObject() { return { _id: this._id, name: this.name }; } }
  ];
  User.findById = () => ({
    select: async () => ({ _id: userId, role: 'landlord', isActive: true })
  });
  Property.find = () => ({
    select() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit: async () => properties
  });
  Property.countDocuments = async () => properties.length;
  Unit.aggregate = async () => [{ _id: propertyId, unitCount: 8, occupiedUnits: 4 }];

  try {
    const token = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .get('/api/v1/properties?page=1&limit=5')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.data.map(({ unitCount, occupiedUnits, occupancyRate }) => [unitCount, occupiedUnits, occupancyRate]),
      [[8, 4, 50], [0, 0, 0]]
    );
  } finally {
    User.findById = originals.userFindById;
    Property.find = originals.propertyFind;
    Property.countDocuments = originals.propertyCountDocuments;
    Unit.aggregate = originals.unitAggregate;
  }
});

test('lease payment route records a payment at the documented endpoint', async () => {
  const originals = {
    userFindById: User.findById,
    leaseFindById: Lease.findById,
    unitFindById: Unit.findById,
    propertyFindById: Property.findById,
    paymentCreate: Payment.create
  };
  const userId = new mongoose.Types.ObjectId();
  const leaseId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  let recordedPayment;
  User.findById = () => ({
    select: async () => ({ _id: userId, role: 'landlord', isActive: true })
  });
  Lease.findById = async () => ({ _id: leaseId, status: 'active', unitId, tenantId });
  Unit.findById = async () => ({ propertyId });
  Property.findById = async () => ({ _id: propertyId, managerId: userId, isActive: true });
  Payment.create = async (payment) => {
    recordedPayment = payment;
    return { _id: new mongoose.Types.ObjectId(), ...payment };
  };

  try {
    const token = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .post(`/api/v1/leases/${leaseId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        amount: 7200,
        paymentDate: '2026-12-12T00:00:00.000Z',
        period: '2026-12',
        method: 'cash'
      });
    assert.equal(response.status, 201);
    assert.equal(response.body.payment.amount, 7200);
    assert.equal(String(recordedPayment.leaseId), String(leaseId));
    assert.equal(String(recordedPayment.tenantId), String(tenantId));
    assert.equal(String(recordedPayment.recordedBy), String(userId));
    assert.equal(recordedPayment.status, 'recorded');
    assert.equal(recordedPayment.currency, 'TTD');
  } finally {
    User.findById = originals.userFindById;
    Lease.findById = originals.leaseFindById;
    Unit.findById = originals.unitFindById;
    Property.findById = originals.propertyFindById;
    Payment.create = originals.paymentCreate;
  }
});

test('admins can assign an existing property to an active landlord', async () => {
  const originals = {
    findById: User.findById,
    findOne: User.findOne,
    propertyFindById: Property.findById
  };
  const adminId = new mongoose.Types.ObjectId();
  const managerId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const property = {
    _id: propertyId,
    managerId: adminId,
    ownerId: adminId,
    isActive: true,
    name: 'Test property',
    async save() { return this; }
  };

  User.findById = () => ({ select: async () => ({ _id: adminId, role: 'admin', isActive: true }) });
  User.findOne = async (filter) => {
    assert.deepEqual(filter, { _id: String(managerId), role: 'landlord', isActive: true });
    return { _id: managerId };
  };
  Property.findById = async () => property;

  try {
    const token = jwt.sign({ sub: String(adminId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .patch(`/api/v1/properties/${propertyId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ managerId: String(managerId) });
    assert.equal(response.status, 200);
    assert.equal(String(property.managerId), String(managerId));
    assert.equal(String(property.ownerId), String(managerId));
  } finally {
    User.findById = originals.findById;
    User.findOne = originals.findOne;
    Property.findById = originals.propertyFindById;
  }
});

test('profile and password updates are available to each authenticated role', async () => {
  const originalFindById = User.findById;
  const originalCompare = bcrypt.compare;
  const originalHash = bcrypt.hash;
  const userDoc = {
    _id: 'profile-user',
    role: 'tenant',
    name: 'Before',
    phone: '555-0000',
    isActive: true,
    passwordHash: 'old-hash',
    async save() { return this; },
    toJSON() {
      return { _id: this._id, role: this.role, name: this.name, phone: this.phone, isActive: this.isActive };
    }
  };
  User.findById = () => ({ select: async () => userDoc });
  bcrypt.compare = async () => true;
  bcrypt.hash = async (password) => `hashed:${password}`;
  try {
    for (const role of ['tenant', 'landlord', 'admin']) {
      userDoc.role = role;
      const token = jwt.sign({ sub: userDoc._id }, process.env.JWT_SECRET);
      const profile = await request(app).patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `${role} user`, phone: '868-555-0100' });
      assert.equal(profile.status, 200);
      assert.equal(profile.body.user.name, `${role} user`);
      assert.equal(profile.body.user.role, role);

      const password = await request(app).patch('/api/v1/auth/password')
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPassword: 'OldPassword123', newPassword: 'NewPassword123' });
      assert.equal(password.status, 200);
      assert.deepEqual(password.body, { message: 'Password updated' });
      assert.equal(userDoc.passwordHash, 'hashed:NewPassword123');
    }
  } finally {
    User.findById = originalFindById;
    bcrypt.compare = originalCompare;
    bcrypt.hash = originalHash;
  }
});

test('cookie-authenticated mutations reject an untrusted origin', async () => {
  const response = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', 'token=untrusted-session')
    .set('Origin', 'https://attacker.example');
  assert.equal(response.status, 403);
  assert.equal(response.body.error.message, 'Request origin is not allowed');
});

test('configured origins can use the cookie session and logout clears it securely', async () => {
  const response = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', 'token=present')
    .set('Origin', 'http://localhost:5173');
  assert.equal(response.status, 204);
  assert.match(response.headers['set-cookie'][0], /HttpOnly/i);
  assert.match(response.headers['set-cookie'][0], /SameSite=Lax/i);
  assert.match(response.headers['set-cookie'][0], /token=;/i);
});

test('CORS only reflects configured browser origins', async () => {
  const allowed = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
  assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.equal(allowed.headers['access-control-allow-credentials'], 'true');

  const denied = await request(app).get('/api/v1/health').set('Origin', 'https://attacker.example');
  assert.equal(denied.headers['access-control-allow-origin'], undefined);
});

test('invalid input receives a safe validation response before database access', async () => {
  const response = await request(app).post('/api/v1/auth/register').send({
    name: '',
    email: 'not-an-email',
    password: 'short'
  });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.message, 'Request validation failed');
  assert.ok(Array.isArray(response.body.error.details));
});

test('pagination rejects invalid bounds and caps page size', () => {
  assert.deepEqual(getPagination({ page: '2', limit: '50' }), { page: 2, limit: 50, skip: 50 });
  assert.throws(() => getPagination({ page: '0' }));
  assert.throws(() => getPagination({ limit: '101' }));
});

test('T&T property and unit schemas enforce manager, region, bedroom, and TTD rules', () => {
  assert.equal(Property.schema.path('managerId').isRequired, true);
  assert.equal(Property.schema.path('address.region').isRequired, true);
  assert.deepEqual(Property.schema.path('address.country').enumValues, ['TT']);
  const validUnit = {
    unitNumber: 'A1', bedrooms: 0, bathrooms: 1,
    monthlyRent: 1250.5, securityDeposit: 2500
  };
  assert.equal(unitBodySchema.safeParse(validUnit).success, true);
  assert.equal(unitBodySchema.safeParse({ ...validUnit, status: 'vacant' }).success, true);
  assert.equal(unitBodySchema.safeParse({ ...validUnit, status: 'available' }).success, false);
  assert.equal(unitBodySchema.safeParse({ ...validUnit, bedrooms: 11 }).success, false);
  assert.equal(unitBodySchema.safeParse({ ...validUnit, monthlyRent: 1250.555 }).success, false);
  assert.equal(unitBodySchema.safeParse({ ...validUnit, securityDeposit: 0 }).success, false);
});

test('applications use documented lower-case states and allow only unit/message input', () => {
  assert.deepEqual(applicationBodySchema.parse({ unitId: '0123456789abcdef01234567', message: 'Interested' }), {
    unitId: '0123456789abcdef01234567', message: 'Interested'
  });
  assert.equal(Application.schema.path('status').enumValues.join(','), 'submitted,under_review,approved,rejected');
  const pendingIndex = Application.schema.indexes().find(([, options]) => options.unique);
  assert.deepEqual(pendingIndex[1].partialFilterExpression.status.$in, ['submitted', 'under_review']);
});

test('lease creation validates the accepted alternatives, dates, overlap, and occupancy', () => {
  const base = { startDate: '2027-01-01', endDate: '2027-02-01' };
  assert.equal(leaseCreateSchema.safeParse({ ...base, applicationId: '0123456789abcdef01234567' }).success, true);
  assert.equal(leaseCreateSchema.safeParse({
    ...base, unitId: '0123456789abcdef01234567', tenantId: 'abcdef0123456789abcdef01'
  }).success, true);
  assert.equal(leaseCreateSchema.safeParse({
    ...base, unitId: '0123456789abcdef01234567'
  }).success, false);
  assert.equal(leaseCreateSchema.safeParse({
    ...base, applicationId: '0123456789abcdef01234567', startDate: '2027-02-01'
  }).success, false);
  assert.equal(leasePeriodsOverlap(
    { startDate: '2027-01-01', endDate: '2027-02-01' },
    { startDate: '2027-01-31', endDate: '2027-03-01' }
  ), true);
  assert.equal(leasePeriodsOverlap(
    { startDate: '2027-01-01', endDate: '2027-02-01' },
    { startDate: '2027-02-01', endDate: '2027-03-01' }
  ), false);
  const unit = { status: 'vacant' };
  assert.equal(updateUnitOccupancy(unit, true).status, 'occupied');
  assert.equal(updateUnitOccupancy(unit, false).status, 'vacant');
});

test('payment records enforce TTD methods and void history is retained', () => {
  const goodPayment = {
    amount: 125.5,
    paymentDate: '2026-12-11',
    period: '2026-12',
    method: 'bankTransfer'
  };
  assert.equal(paymentRecordSchema.safeParse(goodPayment).success, true);
  assert.equal(paymentRecordSchema.safeParse({ ...goodPayment, method: 'card' }).success, false);
  assert.equal(paymentRecordSchema.safeParse({ ...goodPayment, amount: 1.999 }).success, false);
  assert.equal(paymentQuerySchema.safeParse({ period: '2026-13' }).success, false);
  const payment = { history: [] };
  const when = new Date('2026-12-11T12:00:00Z');
  applyPaymentVoid(payment, 'Duplicate entry', 'manager-id', when);
  assert.equal(payment.status, 'void');
  assert.equal(payment.voidReason, 'Duplicate entry');
  assert.deepEqual(payment.history[0], {
    action: 'voided', by: 'manager-id', at: when, reason: 'Duplicate entry'
  });
});

test('manager list filters are database-queryable and preserve role scope', () => {
  const managerId = 'manager-1';
  const tenantIds = ['tenant-1'];
  const paymentQuery = paymentQuerySchema.parse({
    period: '2026-12', status: 'recorded', from: '2026-12-01', to: '2026-12-31', search: 'Ann'
  });
  const paymentFilter = buildPaymentFilter({
    role: 'landlord', userId: managerId, managerLeaseIds: ['lease-1'],
    matchingTenantIds: tenantIds, query: paymentQuery
  });
  assert.deepEqual(paymentFilter.leaseId, { $in: ['lease-1'] });
  assert.deepEqual(paymentFilter.tenantId, { $in: tenantIds });
  assert.equal(paymentFilter.period, '2026-12');
  assert.equal(paymentFilter.status, 'recorded');
  assert.ok(paymentFilter.paymentDate.$gte instanceof Date);
  assert.ok(paymentFilter.paymentDate.$lte instanceof Date);

  const maintenanceQuery = maintenanceQuerySchema.parse({
    status: 'assigned', priority: 'high', category: 'plumbing',
    from: '2026-12-01', to: '2026-12-31', search: 'Ann'
  });
  const maintenanceFilter = buildMaintenanceFilter({
    role: 'landlord', userId: managerId, propertyIds: ['property-1'],
    matchingTenantIds: tenantIds, query: maintenanceQuery
  });
  assert.deepEqual(maintenanceFilter.propertyId, { $in: ['property-1'] });
  assert.deepEqual(maintenanceFilter.tenantId, { $in: tenantIds });
  assert.equal(maintenanceFilter.status, 'assigned');
  assert.equal(maintenanceFilter.priority, 'high');
  assert.equal(maintenanceFilter.category, 'plumbing');
  assert.ok(maintenanceFilter.createdAt.$gte instanceof Date);
});

test('maintenance transitions require manager progression and tenant confirmation', () => {
  assert.equal(canTransitionMaintenance('open', 'assigned', 'landlord'), true);
  assert.equal(canTransitionMaintenance('assigned', 'in_progress', 'landlord'), true);
  assert.equal(canTransitionMaintenance('in_progress', 'resolved', 'admin'), true);
  assert.equal(canTransitionMaintenance('resolved', 'closed', 'tenant'), true);
  assert.equal(canTransitionMaintenance('resolved', 'closed', 'landlord'), false);
  assert.equal(canTransitionMaintenance('open', 'resolved', 'admin'), false);
  assert.equal(canTransitionMaintenance('closed', 'in_progress', 'tenant'), false);
});

test('tenant list filters scope managers to lease tenants and admins to all tenants', () => {
  const query = tenantQuerySchema.parse({ search: 'alex' });
  const managerFilter = buildTenantFilter({ role: 'landlord', managerTenantIds: ['tenant-1'], search: query.search });
  assert.deepEqual(managerFilter._id, { $in: ['tenant-1'] });
  assert.equal(managerFilter.$or[0].name.test('Alex Doe'), true);
  const adminFilter = buildTenantFilter({ role: 'admin', search: query.search });
  assert.equal(adminFilter._id, undefined);
  assert.equal(adminFilter.$or[1].email.test('alex@example.com'), true);
});

test('manager tenant search executes a portfolio-scoped Mongo user filter', async () => {
  const managerId = new mongoose.Types.ObjectId();
  const portfolioTenantId = new mongoose.Types.ObjectId();
  const manager = { _id: managerId, role: 'landlord', isActive: true };
  let observedFilter;
  const tenantRows = [{ _id: portfolioTenantId, name: 'Alex Tenant', email: 'alex@example.com', role: 'tenant' }];
  const activeLeaseRows = [{
    tenantId: portfolioTenantId,
    propertyId: { name: 'Palm Court Apartments' }
  }];
  let observedLeaseFilter;
  const fakeQuery = {
    select() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    then(resolve, reject) { return Promise.resolve(tenantRows).then(resolve, reject); }
  };
  const originals = [
    [User, 'findById', User.findById],
    [User, 'find', User.find],
    [User, 'countDocuments', User.countDocuments],
    [Lease, 'distinct', Lease.distinct],
    [Lease, 'find', Lease.find]
  ];
  User.findById = () => ({ select: async () => manager });
  User.find = (filter) => { observedFilter = filter; return fakeQuery; };
  User.countDocuments = async () => 1;
  Lease.distinct = async () => [portfolioTenantId];
  Lease.find = (filter) => {
    observedLeaseFilter = filter;
    return {
      populate() { return this; },
      select: async () => activeLeaseRows
    };
  };
  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app).get('/api/v1/tenants?search=alex')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data[0].email, 'alex@example.com');
    assert.equal(response.body.data[0].propertyName, 'Palm Court Apartments');
    assert.deepEqual(observedFilter._id.$in, [portfolioTenantId]);
    assert.equal(observedFilter.$or[0].name.test('Alex Tenant'), true);
    assert.equal(observedFilter.$or[1].email.test('alex@example.com'), true);
    assert.deepEqual(observedLeaseFilter.tenantId.$in, [portfolioTenantId]);
    assert.equal(observedLeaseFilter.status, 'active');
    assert.ok(observedLeaseFilter.startDate.$lte instanceof Date);
    assert.ok(observedLeaseFilter.endDate.$gt instanceof Date);
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('unit delete enforces manager ownership and blocks leased inventory', async () => {
  const userId = new mongoose.Types.ObjectId();
  const otherManagerId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const user = { _id: userId, role: 'landlord', isActive: true };
  const property = { _id: propertyId, managerId: otherManagerId, ownerId: otherManagerId };
  const unit = { _id: unitId, propertyId, status: 'vacant', async save() { return this; } };
  const originals = [
    [User, 'findById', User.findById],
    [Property, 'findById', Property.findById],
    [Unit, 'findById', Unit.findById],
    [Lease, 'exists', Lease.exists]
  ];
  User.findById = () => ({ select: async () => user });
  Property.findById = async () => property;
  Unit.findById = async () => unit;
  Lease.exists = async () => ({ _id: 'active-lease' });
  try {
    const landlordToken = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const forbidden = await request(app).delete(`/api/v1/units/${unitId}`).set('Authorization', `Bearer ${landlordToken}`);
    assert.equal(forbidden.status, 403);

    user.role = 'admin';
    const adminToken = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const leased = await request(app).delete(`/api/v1/units/${unitId}`).set('Authorization', `Bearer ${adminToken}`);
    assert.equal(leased.status, 409);

    user.role = 'landlord';
    property.managerId = userId;
    Lease.exists = async () => null;
    const deleted = await request(app).delete(`/api/v1/units/${unitId}`).set('Authorization', `Bearer ${landlordToken}`);
    assert.equal(deleted.status, 204);
    assert.equal(unit.status, 'inactive');
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('listing filters accept capstone search fields and escape free text', () => {
  const query = listingQuerySchema.parse({
    region: 'Ontario',
    city: 'Toronto',
    type: 'condo',
    minBedrooms: '2',
    minRent: '1200',
    maxRent: '2400',
    search: 'Lake.view'
  });
  const { propertyFilter, unitFilter } = buildListingFilters(query);
  assert.equal(propertyFilter.$and[0].$or[0]['address.region'].test('Ontario'), true);
  assert.equal(propertyFilter['address.city'].test('TORONTO'), true);
  assert.equal(propertyFilter.type, 'condo');
  assert.equal(propertyFilter.$or[0].name.test('Lake.view Towers'), true);
  assert.equal(propertyFilter.$or[0].name.test('LakeXview Towers'), false);
  assert.deepEqual(unitFilter, {
    status: { $in: ['vacant', 'available'] },
    bedrooms: { $gte: 2 },
    $or: [
      { monthlyRent: { $gte: 1200, $lte: 2400 } },
      { monthlyRent: { $exists: false }, rent: { $gte: 1200, $lte: 2400 } }
    ]
  });
  assert.throws(() => listingQuerySchema.parse({ minRent: '2500', maxRent: '1000' }));
});

test('dashboard response builders expose required manager and tenant fields', () => {
  const manager = buildPortfolioDashboard({
    role: 'landlord', properties: 3, units: 10, availableUnits: 7, occupiedUnits: 2,
    activeLeases: 2, pendingApplications: 1, openMaintenanceRequests: 4,
    outstandingPayments: 2, rentCollected: 2400, rentDue: 1200, overdueCount: 1, endingLeases: 1
  });
  assert.equal(manager.occupancyRate, 20);
  assert.equal(manager.rentCollected, 2400);
  assert.equal(manager.endingLeases, 1);
  assert.equal(buildPortfolioDashboard({ ...manager, units: 0, occupiedUnits: 0 }).occupancyRate, 0);

  const tenant = buildTenantDashboard({
    currentLease: null, outstandingBalance: 1200, nextRentDue: null,
    pendingApplications: 1, openMaintenanceRequests: 2, paymentHistory: [], maintenanceHistory: []
  });
  assert.deepEqual(Object.keys(tenant), [
    'role', 'currentLease', 'outstandingBalance', 'nextRentDue', 'pendingApplications',
    'openMaintenanceRequests', 'paymentHistory', 'maintenanceHistory'
  ]);
});

test('manager dashboard derives occupancy and rent totals through Mongo aggregations', async () => {
  const stubs = [
    [User, 'findById', () => ({ select: async () => ({ _id: 'admin-id', role: 'admin', isActive: true }) })],
    [Property, 'countDocuments', async () => 3],
    [Property, 'distinct', async () => ['property-id']],
    [Unit, 'distinct', async () => ['unit-id']],
    [Unit, 'aggregate', async (pipeline) => {
      assert.ok(pipeline.some((stage) => stage.$group));
      return [{ units: 10, availableUnits: 7, occupiedUnits: 2 }];
    }],
    [Lease, 'distinct', async () => ['lease-id']],
    [Lease, 'countDocuments', async (filter) => filter.endDate ? 1 : 2],
    [Lease, 'aggregate', async (pipeline) => {
      assert.ok(pipeline.some((stage) => stage.$lookup));
      return [{ rentDue: 900, outstandingPayments: 2 }];
    }],
    [Application, 'countDocuments', async () => 1],
    [MaintenanceRequest, 'countDocuments', async () => 4],
    [Payment, 'aggregate', async (pipeline) => {
      assert.ok(pipeline.some((stage) => stage.$group));
      return [{ rentCollected: 2400, rentDue: 900, outstandingPayments: 2, overdueCount: 1 }];
    }]
  ];
  const originals = stubs.map(([model, key]) => [model, key, model[key]]);
  for (const [model, key, replacement] of stubs) model[key] = replacement;
  try {
    const token = jwt.sign({ sub: 'admin-id' }, process.env.JWT_SECRET);
    const response = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      role: 'admin', properties: 3, units: 10, availableUnits: 7, occupiedUnits: 2,
      occupancyRate: 20, activeLeases: 2, pendingApplications: 1, openMaintenanceRequests: 4,
      outstandingPayments: 2, rentCollected: 2400, rentDue: 900, overdueCount: 2, endingLeases: 1
    });
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('tenant dashboard returns lease, balance, next due date, and recent histories', async () => {
  const fakeQuery = (value) => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    populate() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  });
  const currentLease = { _id: 'lease-1', monthlyRent: 1200 };
  const nextRentDue = { amount: 1200, dueDate: '2027-01-01T00:00:00.000Z', status: 'pending' };
  const paymentHistory = [{ _id: 'payment-1', amount: 1200, status: 'pending' }];
  const maintenanceHistory = [{ _id: 'maintenance-1', title: 'Leaking tap', status: 'open' }];
  const stubs = [
    [User, 'findById', () => ({ select: async () => ({ _id: 'tenant-id', role: 'tenant', isActive: true }) })],
    [Lease, 'findOne', () => fakeQuery(currentLease)],
    [Payment, 'aggregate', async () => [{ balance: 1200 }]],
    [Payment, 'findOne', () => fakeQuery(nextRentDue)],
    [Payment, 'find', () => fakeQuery(paymentHistory)],
    [MaintenanceRequest, 'find', () => fakeQuery(maintenanceHistory)],
    [Application, 'countDocuments', async () => 1],
    [MaintenanceRequest, 'countDocuments', async () => 1]
  ];
  const originals = stubs.map(([model, key]) => [model, key, model[key]]);
  for (const [model, key, replacement] of stubs) model[key] = replacement;
  try {
    const token = jwt.sign({ sub: 'tenant-id' }, process.env.JWT_SECRET);
    const response = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.currentLease._id, currentLease._id);
    assert.equal(response.body.outstandingBalance, 1200);
    assert.equal(response.body.nextRentDue.amount, 1200);
    assert.deepEqual(response.body.paymentHistory.map(({ _id }) => _id), ['payment-1']);
    assert.deepEqual(response.body.maintenanceHistory.map(({ _id }) => _id), ['maintenance-1']);
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('the application defines exactly the seven required collections', () => {
  assert.deepEqual(
    [User, Property, Unit, Application, Lease, Payment, MaintenanceRequest].map((model) => model.collection.collectionName).sort(),
    ['applications', 'leases', 'maintenancerequests', 'payments', 'properties', 'units', 'users'].sort()
  );
});
