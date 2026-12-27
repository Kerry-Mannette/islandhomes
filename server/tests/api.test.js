// Node/Supertest API regression suite for authentication, workflows, and access rules.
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
  { propertyBodySchema },
  { createNotification, checkOverdueRentNotifications },
  { buildRentSchedule, rentDeadlinePassed },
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
  import('../src/routes/properties.js'),
  import('../src/utils/notifications.js'),
  import('../src/utils/rent.js')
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

test('public listing cards cycle through gallery photos for units at the same property', async () => {
  const originals = {
    propertyFind: Property.find,
    unitFind: Unit.find,
    unitCountDocuments: Unit.countDocuments,
    leaseDistinct: Lease.distinct
  };
  const propertyId = new mongoose.Types.ObjectId();
  const unitIds = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
  const photos = [
    'data:image/jpeg;base64,SGVsbG8=',
    'data:image/jpeg;base64,V29ybGQ=',
    'data:image/jpeg;base64,UGhvdG8='
  ];
  let propertyFindCalls = 0;
  let observedUnitFilter;
  Property.find = () => {
    propertyFindCalls += 1;
    if (propertyFindCalls === 1) return { select: async () => [{ _id: propertyId }] };
    return {
      select() { return this; },
      slice: async (field, count) => {
        assert.equal(field, 'images');
        assert.equal(count, 4);
        return [{
        _id: propertyId,
        toObject() {
          return {
            _id: propertyId,
            name: 'Gallery property',
            images: photos
          };
        }
        }];
      }
    };
  };
  Unit.find = (filter) => {
    observedUnitFilter = filter;
    return ({
    sort() { return this; },
    skip() { return this; },
    limit: async () => unitIds.map((_id) => ({
      _id,
      status: 'vacant',
      propertyId,
      toObject() { return { _id, status: 'vacant', propertyId }; }
    }))
    });
  };
  Unit.countDocuments = async () => unitIds.length;
  Lease.distinct = async () => [unitIds[2]];

  try {
    const response = await request(app).get('/api/v1/listings');
    assert.equal(response.status, 200);
    assert.deepEqual(observedUnitFilter._id.$nin, [unitIds[2]]);
    const assignedPhotos = response.body.data.map(({ propertyId: propertyData }) => propertyData.image);
    assert.equal(new Set(assignedPhotos).size, photos.length);
    assert.deepEqual(new Set(assignedPhotos), new Set(photos));
  } finally {
    Property.find = originals.propertyFind;
    Unit.find = originals.unitFind;
    Unit.countDocuments = originals.unitCountDocuments;
    Lease.distinct = originals.leaseDistinct;
  }
});

test('public listing details return gallery data only for an available unit and active property', async () => {
  const originalFindOne = Unit.findOne;
  const originalLeaseExists = Lease.exists;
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
  Lease.exists = async () => null;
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
    Lease.exists = originalLeaseExists;
  }
});

test('public listing details hide units reserved by a paid security deposit', async () => {
  const originals = [Lease.exists, Unit.findOne];
  const unitId = new mongoose.Types.ObjectId();
  let unitLookupCalled = false;
  Lease.exists = async (filter) => {
    assert.equal(String(filter.unitId), String(unitId));
    assert.ok(filter.securityDepositPaidAt);
    return { _id: new mongoose.Types.ObjectId() };
  };
  Unit.findOne = () => {
    unitLookupCalled = true;
    throw new Error('Reserved unit should not be loaded');
  };

  try {
    const response = await request(app).get(`/api/v1/listings/${unitId}`);
    assert.equal(response.status, 404);
    assert.equal(response.body.error.message, 'Listing not found');
    assert.equal(unitLookupCalled, false);
  } finally {
    Lease.exists = originals[0];
    Unit.findOne = originals[1];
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

test('notifications are capped on user records and excluded from normal user JSON', async () => {
  const originalUpdateOne = User.updateOne;
  const recipientId = new mongoose.Types.ObjectId();
  let observedFilter;
  let observedUpdate;
  let observedOptions;
  User.updateOne = async (filter, update, options) => {
    observedFilter = filter;
    observedUpdate = update;
    observedOptions = options;
    return { matchedCount: 1 };
  };
  try {
    const notification = await createNotification({
      recipientId,
      type: 'application_submitted',
      title: 'New rental application',
      message: 'Taylor Tenant applied for Palm Court, unit A1.',
      destination: 'applications',
      resourceId: new mongoose.Types.ObjectId()
    });
    assert.equal(String(observedFilter._id), String(recipientId));
    assert.equal(observedUpdate.$push.notifications.$slice, -50);
    assert.equal(observedUpdate.$push.notifications.$each[0]._id.toString(), notification._id.toString());
    assert.deepEqual(observedOptions, { timestamps: false });

    const user = new User({
      name: 'Taylor Tenant',
      email: 'taylor@example.com',
      passwordHash: 'not-a-real-password-hash',
      favoriteUnitIds: [notification.resourceId],
      notifications: [notification]
    });
    assert.equal(user.toJSON().notifications, undefined);
    assert.equal(user.toJSON().favoriteUnitIds, undefined);
  } finally {
    User.updateOne = originalUpdateOne;
  }
});

test('notification feed and read actions are scoped to the authenticated user', async () => {
  const originals = [
    [User, 'findById', User.findById],
    [User, 'findOne', User.findOne],
    [User, 'updateOne', User.updateOne]
  ];
  const userId = new mongoose.Types.ObjectId();
  const otherUserId = new mongoose.Types.ObjectId();
  const notificationId = new mongoose.Types.ObjectId();
  const notification = {
    _id: notificationId,
    type: 'lease_activated',
    title: 'Lease activated',
    message: 'Your lease is now active.',
    destination: 'leases',
    resourceId: new mongoose.Types.ObjectId(),
    readAt: null,
    createdAt: new Date()
  };
  let observedUpdateFilter;
  User.findById = (id) => ({
    select(fields) {
      if (fields.startsWith('-passwordHash')) {
        return Promise.resolve({ _id: id, role: 'tenant', isActive: true });
      }
      return {
        lean: async () => String(id) === String(userId) ? { notifications: [notification] } : null
      };
    }
  });
  User.updateOne = async (filter) => {
    observedUpdateFilter = filter;
    return { matchedCount: String(filter._id) === String(userId) ? 1 : 0 };
  };
  User.findOne = () => ({
    select() {
      return {
        lean: async () => ({
          notifications: [{ ...notification, readAt: new Date() }]
        })
      };
    }
  });

  try {
    const token = (id) => jwt.sign({ sub: String(id) }, process.env.JWT_SECRET);
    const feed = await request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${token(userId)}`);
    assert.equal(feed.status, 200);
    assert.equal(feed.body.unreadCount, 1);
    assert.equal(String(feed.body.data[0]._id), String(notificationId));

    const marked = await request(app)
      .patch(`/api/v1/notifications/${notificationId}/read`)
      .set('Authorization', `Bearer ${token(userId)}`);
    assert.equal(marked.status, 200);
    assert.ok(marked.body.notification.readAt);
    assert.equal(String(observedUpdateFilter._id), String(userId));

    const forbiddenLookup = await request(app)
      .patch(`/api/v1/notifications/${notificationId}/read`)
      .set('Authorization', `Bearer ${token(otherUserId)}`);
    assert.equal(forbiddenLookup.status, 404);
    assert.equal(String(observedUpdateFilter._id), String(otherUserId));
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('favorites persist on the authenticated user and only available listings can be saved', async () => {
  const originals = [
    [User, 'findById', User.findById],
    [User, 'updateOne', User.updateOne],
    [Lease, 'distinct', Lease.distinct],
    [Lease, 'exists', Lease.exists],
    [Unit, 'find', Unit.find],
    [Unit, 'findById', Unit.findById]
  ];
  const userId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  let unitStatus = 'vacant';
  let userRole = 'tenant';
  const updates = [];
  let populateOptions;
  let observedFavoriteFilter;
  User.findById = () => ({
    select(fields) {
      if (fields.includes('-passwordHash')) {
        return Promise.resolve({ _id: userId, role: userRole, isActive: true });
      }
      return { lean: async () => ({ favoriteUnitIds: [unitId] }) };
    }
  });
  User.updateOne = async (filter, update, options) => {
    updates.push({ filter, update, options });
    return { matchedCount: 1 };
  };
  Lease.distinct = async () => [];
  Lease.exists = async () => null;
  Unit.find = (filter) => {
    observedFavoriteFilter = filter;
    return {
      populate() { return this; },
      lean: async () => [{
        _id: unitId,
        status: 'vacant',
        monthlyRent: 4500,
        propertyId: { name: 'Palm Court' }
      }]
    };
  };
  Unit.findById = () => ({
    populate: async (options) => {
      populateOptions = options;
      return { _id: unitId, status: unitStatus, propertyId: { _id: propertyId } };
    }
  });

  try {
    const token = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const feed = await request(app).get('/api/v1/favorites').set('Authorization', `Bearer ${token}`);
    assert.equal(feed.status, 200);
    assert.deepEqual(feed.body.favoriteUnitIds, [String(unitId)]);
    assert.equal(feed.body.data[0].propertyId.name, 'Palm Court');
    assert.deepEqual(observedFavoriteFilter._id.$in, [String(unitId)]);

    const saved = await request(app)
      .put(`/api/v1/favorites/${unitId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.saved, true);
    assert.deepEqual(populateOptions.match, { isActive: true });
    assert.deepEqual(updates[0].update, { $addToSet: { favoriteUnitIds: unitId } });

    const removed = await request(app)
      .delete(`/api/v1/favorites/${unitId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.saved, false);
    assert.deepEqual(updates[1].update, { $pull: { favoriteUnitIds: String(unitId) } });

    unitStatus = 'occupied';
    const unavailable = await request(app)
      .put(`/api/v1/favorites/${unitId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(unavailable.status, 404);
    assert.equal(updates.length, 2);

    userRole = 'admin';
    const adminFeed = await request(app).get('/api/v1/favorites').set('Authorization', `Bearer ${token}`);
    const adminSave = await request(app).put(`/api/v1/favorites/${unitId}`).set('Authorization', `Bearer ${token}`);
    const adminRemove = await request(app).delete(`/api/v1/favorites/${unitId}`).set('Authorization', `Bearer ${token}`);
    assert.equal(adminFeed.status, 403);
    assert.equal(adminSave.status, 403);
    assert.equal(adminRemove.status, 403);
    assert.equal(updates.length, 2);
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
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
    {
      _id: propertyId, name: 'Occupied property', images: ['gallery-image', 'unused-image'],
      toObject() { return { _id: this._id, name: this.name, images: this.images.slice(0, 1) }; }
    },
    {
      _id: emptyPropertyId, name: 'Empty property', image: 'main-image',
      toObject() { return { _id: this._id, name: this.name, image: this.image }; }
    }
  ];
  let observedFilter;
  User.findById = () => ({
    select: async () => ({ _id: userId, role: 'landlord', isActive: true })
  });
  Property.find = (filter) => {
    observedFilter = filter;
    return {
      select() { return this; },
      slice(field, count) { assert.equal(field, 'images'); assert.equal(count, 1); return this; },
      sort() { return this; },
      skip() { return this; },
      limit: async () => properties
    };
  };
  Property.countDocuments = async (filter) => {
    assert.deepEqual(filter, observedFilter);
    return properties.length;
  };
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
    assert.deepEqual(response.body.data.map(({ image }) => image), ['gallery-image', 'main-image']);
    assert.equal(response.body.data[0].images, undefined);
    assert.equal(observedFilter.isActive, undefined);
  } finally {
    User.findById = originals.userFindById;
    Property.find = originals.propertyFind;
    Property.countDocuments = originals.propertyCountDocuments;
    Unit.aggregate = originals.unitAggregate;
  }
});

test('property search filters names and addresses without overriding manager scope', async () => {
  const originals = {
    userFindById: User.findById,
    propertyFind: Property.find,
    propertyCountDocuments: Property.countDocuments,
    unitAggregate: Unit.aggregate
  };
  const userId = new mongoose.Types.ObjectId();
  let observedFilter;
  User.findById = () => ({
    select: async () => ({ _id: userId, role: 'landlord', isActive: true })
  });
  Property.find = (filter) => {
    observedFilter = filter;
    return {
      slice() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit: async () => []
    };
  };
  Property.countDocuments = async (filter) => {
    assert.deepEqual(filter, observedFilter);
    return 0;
  };
  Unit.aggregate = async () => [];
  try {
    const token = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .get('/api/v1/properties?search=P222')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(observedFilter.$or[0].managerId.toString(), String(userId));
    const searchFilter = observedFilter.$and[0].$or;
    assert.equal(searchFilter[0].name.test('P222'), true);
    assert.equal(searchFilter[0].name.test('Harbour Point Apartments'), false);

    const addressResponse = await request(app)
      .get('/api/v1/properties?search=Port%20of%20Spain')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(addressResponse.status, 200);
    assert.equal(observedFilter.$and[0].$or[3]['address.city'].test('Port of Spain'), true);
  } finally {
    User.findById = originals.userFindById;
    Property.find = originals.propertyFind;
    Property.countDocuments = originals.propertyCountDocuments;
    Unit.aggregate = originals.unitAggregate;
  }
});

test('property delete removes empty properties and protects linked records', async () => {
  const originals = {
    userFindById: User.findById,
    propertyFindById: Property.findById,
    unitExists: Unit.exists,
    leaseExists: Lease.exists,
    maintenanceExists: MaintenanceRequest.exists
  };
  const userId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  let deleted = false;
  const user = { _id: userId, role: 'landlord', isActive: true };
  const property = {
    _id: propertyId,
    managerId: userId,
    async deleteOne() { deleted = true; }
  };
  User.findById = () => ({ select: async () => user });
  Property.findById = async () => property;
  Unit.exists = async () => null;
  Lease.exists = async () => null;
  MaintenanceRequest.exists = async () => null;
  try {
    const token = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const removed = await request(app)
      .delete(`/api/v1/properties/${propertyId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(removed.status, 204);
    assert.equal(deleted, true);

    deleted = false;
    Unit.exists = async () => ({ _id: new mongoose.Types.ObjectId() });
    const blocked = await request(app)
      .delete(`/api/v1/properties/${propertyId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(blocked.status, 409);
    assert.equal(deleted, false);
  } finally {
    User.findById = originals.userFindById;
    Property.findById = originals.propertyFindById;
    Unit.exists = originals.unitExists;
    Lease.exists = originals.leaseExists;
    MaintenanceRequest.exists = originals.maintenanceExists;
  }
});

test('lease payment route records a payment at the documented endpoint', async () => {
  const originals = {
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    leaseFindById: Lease.findById,
    leaseDistinct: Lease.distinct,
    unitFindById: Unit.findById,
    propertyFindById: Property.findById,
    paymentFindOne: Payment.findOne,
    paymentCreate: Payment.create
  };
  const userId = new mongoose.Types.ObjectId();
  const leaseId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const recordedPayments = [];
  const otherLeasePayment = {
    _id: new mongoose.Types.ObjectId(),
    leaseId: new mongoose.Types.ObjectId(),
    propertyId,
    status: 'recorded',
    type: 'security_deposit'
  };
  let createdNotification;
  let savedLease = false;
  User.findById = () => ({
    select: async () => ({ _id: userId, role: 'landlord', isActive: true })
  });
  const lease = {
    _id: leaseId,
    status: 'draft',
    unitId,
    tenantId,
    startDate: new Date('2026-12-31T00:00:00.000Z'),
    endDate: new Date('2027-12-30T00:00:00.000Z'),
    securityDeposit: 7200,
    async save() { savedLease = true; return this; }
  };
  Lease.findById = async () => lease;
  Lease.distinct = async () => [leaseId];
  Unit.findById = async () => ({ propertyId });
  Property.findById = async () => ({ _id: propertyId, managerId: userId, isActive: true });
  Payment.findOne = (filter) => {
    assert.equal(String(filter.leaseId), String(leaseId));
    return ({
    sort() { return this; },
    then(resolve, reject) {
      return Promise.resolve(recordedPayments[0] ?? (otherLeasePayment.leaseId.equals(filter.leaseId) ? otherLeasePayment : null)).then(resolve, reject);
    }
    });
  };
  Payment.create = async ([payment]) => {
    const recordedPayment = { _id: new mongoose.Types.ObjectId(), ...payment };
    recordedPayments.push(recordedPayment);
    return [recordedPayment];
  };
  User.updateOne = async (filter, update) => {
    createdNotification = update.$push.notifications.$each[0];
    assert.equal(String(filter._id), String(tenantId));
    return { matchedCount: 1 };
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
        method: 'cash',
        reference: 'RCPT-123'
      });
    assert.equal(response.status, 201);
    assert.equal(response.body.payment.amount, 7200);
    assert.equal(response.body.securityDepositRecorded, true);
    const depositPayment = recordedPayments[0];
    assert.equal(depositPayment.type, 'security_deposit');
    assert.equal(String(depositPayment.propertyId), String(propertyId));
    assert.equal(depositPayment.period, '2026-12');
    assert.equal(String(depositPayment.leaseId), String(leaseId));
    assert.equal(String(depositPayment.tenantId), String(tenantId));
    assert.equal(String(depositPayment.recordedBy), String(userId));
    assert.equal(depositPayment.status, 'recorded');
    assert.equal(depositPayment.currency, 'TTD');
    assert.equal(depositPayment.reference, 'RCPT-123');
    assert.ok(lease.securityDepositPaidAt);
    assert.equal(String(lease.securityDepositRecordedBy), String(userId));
    assert.equal(savedLease, true);
    assert.equal(createdNotification.type, 'payment_recorded');
    assert.equal(createdNotification.destination, 'payments');
    assert.equal(String(createdNotification.resourceId), String(depositPayment._id));

    lease.status = 'active';
    const rentResponse = await request(app)
      .post(`/api/v1/leases/${leaseId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        amount: 7200,
        paymentDate: '2027-02-01T00:00:00.000Z',
        period: '2027-02',
        method: 'cash'
      });
    assert.equal(rentResponse.status, 201);
    assert.equal(rentResponse.body.securityDepositRecorded, false);
    assert.equal(recordedPayments[1].type, 'rent');
    assert.equal(recordedPayments[1].period, '2027-02');
    assert.equal(String(recordedPayments[1].propertyId), String(propertyId));
  } finally {
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    Lease.findById = originals.leaseFindById;
    Lease.distinct = originals.leaseDistinct;
    Unit.findById = originals.unitFindById;
    Property.findById = originals.propertyFindById;
    Payment.findOne = originals.paymentFindOne;
    Payment.create = originals.paymentCreate;
  }
});

test('lease list identifies when the lease already has its first payment', async () => {
  const managerId = new mongoose.Types.ObjectId();
  const leaseId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const paymentDate = new Date('2026-12-12T00:00:00.000Z');
  const lease = {
    _id: leaseId,
    status: 'active',
    unitId,
    tenantId,
    propertyId: { _id: propertyId, name: 'Palm Court' },
    set(key, value) { this[key] = value; }
  };
  const query = (value) => ({
    select() { return this; },
    sort() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  });
  const originals = [
    [User, 'findById', User.findById],
    [Lease, 'find', Lease.find],
    [Lease, 'countDocuments', Lease.countDocuments],
    [Payment, 'find', Payment.find]
  ];
  User.findById = () => ({ select: async () => ({ _id: managerId, role: 'landlord', isActive: true }) });
  Lease.find = (filter) => {
    if (filter.propertyId) return query([{ _id: leaseId, propertyId }]);
    return {
    populate() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit: async () => [lease]
    };
  };
  Lease.countDocuments = async () => 1;
  Payment.find = () => query([{
    leaseId,
    propertyId,
    type: 'security_deposit',
    paymentDate,
    createdAt: paymentDate,
    recordedBy: managerId
  }]);

  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .get('/api/v1/leases')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data[0].firstPaymentIsDeposit, false);
    assert.ok(response.body.data[0].securityDepositPaidAt);
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('submitted rental applications notify the property manager', async () => {
  const originals = [
    [User, 'findById', User.findById],
    [User, 'updateOne', User.updateOne],
    [Application, 'exists', Application.exists],
    [Application, 'create', Application.create],
    [Lease, 'exists', Lease.exists],
    [Unit, 'findById', Unit.findById],
    [Property, 'findById', Property.findById]
  ];
  const tenantId = new mongoose.Types.ObjectId();
  const managerId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const applicationId = new mongoose.Types.ObjectId();
  let createdNotification;
  User.findById = () => ({ select: async () => ({ _id: tenantId, name: 'Taylor Tenant', role: 'tenant', isActive: true }) });
  User.updateOne = async (filter, update) => {
    assert.equal(String(filter._id), String(managerId));
    createdNotification = update.$push.notifications.$each[0];
    return { matchedCount: 1 };
  };
  Application.exists = async () => false;
  Application.create = async (application) => ({ _id: applicationId, ...application });
  Lease.exists = async () => null;
  Unit.findById = async () => ({ _id: unitId, propertyId, status: 'vacant', unitNumber: 'A1' });
  Property.findById = async () => ({ _id: propertyId, name: 'Palm Court', managerId, isActive: true });

  try {
    const token = jwt.sign({ sub: String(tenantId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${token}`)
      .send({ unitId: String(unitId), message: 'I would like to apply.' });
    assert.equal(response.status, 201);
    assert.equal(createdNotification.type, 'application_submitted');
    assert.match(createdNotification.message, /Taylor Tenant applied for Palm Court, unit A1/);
    assert.equal(createdNotification.destination, 'applications');
    assert.equal(String(createdNotification.resourceId), String(applicationId));
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('activating a lease notifies its tenant', async () => {
  const originals = [
    [User, 'findById', User.findById],
    [User, 'updateOne', User.updateOne],
    [Lease, 'findById', Lease.findById],
    [Lease, 'exists', Lease.exists],
    [Unit, 'findById', Unit.findById],
    [Property, 'findById', Property.findById]
  ];
  const managerId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const leaseId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const lease = {
    _id: leaseId,
    tenantId,
    unitId,
    status: 'draft',
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    endDate: new Date('2027-12-01T00:00:00.000Z'),
    async save() { return this; }
  };
  const unit = { _id: unitId, propertyId, unitNumber: 'A1', status: 'vacant', async save() { return this; } };
  let createdNotification;
  User.findById = () => ({ select: async () => ({ _id: managerId, role: 'landlord', isActive: true }) });
  User.updateOne = async (filter, update) => {
    assert.equal(String(filter._id), String(tenantId));
    createdNotification = update.$push.notifications.$each[0];
    return { matchedCount: 1 };
  };
  Lease.findById = async () => lease;
  Lease.exists = async () => false;
  Unit.findById = async () => unit;
  Property.findById = async () => ({ _id: propertyId, name: 'Palm Court', managerId, isActive: true });

  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .patch(`/api/v1/leases/${leaseId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'active' });
    assert.equal(response.status, 200);
    assert.equal(createdNotification.type, 'lease_activated');
    assert.match(createdNotification.message, /Palm Court, unit A1/);
    assert.equal(createdNotification.destination, 'leases');
    assert.equal(String(createdNotification.resourceId), String(leaseId));
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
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

test('admins cannot deactivate their own account', async () => {
  const originalFindById = User.findById;
  const originalFindByIdAndUpdate = User.findByIdAndUpdate;
  const adminId = new mongoose.Types.ObjectId();
  let updateAttempted = false;
  User.findById = () => ({ select: async () => ({ _id: adminId, role: 'admin', isActive: true }) });
  User.findByIdAndUpdate = async () => {
    updateAttempted = true;
    throw new Error('Self-deactivation should be rejected before updating');
  };

  try {
    const token = jwt.sign({ sub: String(adminId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .patch(`/api/v1/users/${adminId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.message, 'You cannot deactivate your own account');
    assert.equal(updateAttempted, false);
  } finally {
    User.findById = originalFindById;
    User.findByIdAndUpdate = originalFindByIdAndUpdate;
  }
});

test('admins can delete a tenant and all records linked to that tenant', async () => {
  const adminId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const leaseId = new mongoose.Types.ObjectId();
  const applicationId = new mongoose.Types.ObjectId();
  const paymentId = new mongoose.Types.ObjectId();
  const maintenanceRequestId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const admin = { _id: adminId, role: 'admin', isActive: true };
  const tenant = { _id: tenantId, role: 'tenant', isActive: true };
  const unit = {
    _id: unitId,
    status: 'occupied',
    async save(options) { assert.ok(options.session); }
  };
  const deletedCollections = [];
  const notificationUpdates = [];
  const makeQuery = (value) => ({
    select() { return this; },
    session() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  });
  const session = {
    async withTransaction(operation) { await operation(); },
    async endSession() {}
  };
  const originals = [
    [mongoose, 'startSession', mongoose.startSession],
    [User, 'findById', User.findById],
    [User, 'updateMany', User.updateMany],
    [User, 'deleteOne', User.deleteOne],
    [Lease, 'find', Lease.find],
    [Lease, 'exists', Lease.exists],
    [Lease, 'deleteMany', Lease.deleteMany],
    [Application, 'find', Application.find],
    [Application, 'deleteMany', Application.deleteMany],
    [Payment, 'find', Payment.find],
    [Payment, 'deleteMany', Payment.deleteMany],
    [MaintenanceRequest, 'find', MaintenanceRequest.find],
    [MaintenanceRequest, 'updateMany', MaintenanceRequest.updateMany],
    [MaintenanceRequest, 'deleteMany', MaintenanceRequest.deleteMany],
    [Unit, 'findById', Unit.findById]
  ];
  mongoose.startSession = async () => session;
  User.findById = (id) => makeQuery(String(id) === String(adminId) ? admin : tenant);
  User.updateMany = async (filter, update, options) => {
    notificationUpdates.push({ filter, update, options });
    return { modifiedCount: 1 };
  };
  User.deleteOne = async (filter, options) => {
    assert.equal(String(filter._id), String(tenantId));
    assert.equal(options.session, session);
    deletedCollections.push('users');
    return { deletedCount: 1 };
  };
  Lease.find = (filter) => {
    assert.equal(String(filter.tenantId), String(tenantId));
    return makeQuery([{ _id: leaseId, unitId, status: 'active' }]);
  };
  Lease.exists = (filter) => {
    assert.equal(String(filter.unitId), String(unitId));
    return makeQuery(null);
  };
  Lease.deleteMany = async (_filter, options) => {
    assert.equal(options.session, session);
    deletedCollections.push('leases');
  };
  Application.find = () => makeQuery([{ _id: applicationId }]);
  Application.deleteMany = async (_filter, options) => {
    assert.equal(options.session, session);
    deletedCollections.push('applications');
  };
  Payment.find = () => makeQuery([{ _id: paymentId }]);
  Payment.deleteMany = async (_filter, options) => {
    assert.equal(options.session, session);
    deletedCollections.push('payments');
  };
  MaintenanceRequest.find = () => makeQuery([{ _id: maintenanceRequestId }]);
  MaintenanceRequest.updateMany = async (_filter, _update, options) => {
    assert.equal(options.session, session);
  };
  MaintenanceRequest.deleteMany = async (_filter, options) => {
    assert.equal(options.session, session);
    deletedCollections.push('maintenance requests');
  };
  Unit.findById = () => makeQuery(unit);

  try {
    const token = jwt.sign({ sub: String(adminId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .delete(`/api/v1/users/${tenantId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 204);
    assert.deepEqual(deletedCollections.sort(), ['applications', 'leases', 'maintenance requests', 'payments', 'users'].sort());
    assert.equal(unit.status, 'vacant');
    assert.equal(notificationUpdates.length, 1);
    assert.deepEqual(notificationUpdates[0].update.$pull.notifications.resourceId.$in, [
      leaseId, applicationId, paymentId, maintenanceRequestId
    ]);
  } finally {
    for (const [target, key, original] of originals) target[key] = original;
  }
});

test('admins can transfer manager records before deleting a manager', async () => {
  const adminId = new mongoose.Types.ObjectId();
  const managerId = new mongoose.Types.ObjectId();
  const replacementManagerId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const admin = { _id: adminId, role: 'admin', isActive: true };
  const manager = { _id: managerId, role: 'landlord', isActive: true };
  const replacementManager = { _id: replacementManagerId, role: 'landlord', isActive: true };
  const updates = [];
  let deletedManager = false;
  const makeQuery = (value) => ({
    select() { return this; },
    session() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  });
  const session = {
    async withTransaction(operation) { await operation(); },
    async endSession() {}
  };
  const originals = [
    [mongoose, 'startSession', mongoose.startSession],
    [User, 'findById', User.findById],
    [User, 'findOne', User.findOne],
    [User, 'deleteOne', User.deleteOne],
    [Property, 'find', Property.find],
    [Property, 'updateMany', Property.updateMany],
    [Lease, 'updateMany', Lease.updateMany],
    [Application, 'updateMany', Application.updateMany],
    [Payment, 'updateMany', Payment.updateMany],
    [MaintenanceRequest, 'updateMany', MaintenanceRequest.updateMany]
  ];
  mongoose.startSession = async () => session;
  User.findById = (id) => makeQuery(String(id) === String(adminId) ? admin : manager);
  User.findOne = (filter) => {
    assert.equal(String(filter._id), String(replacementManagerId));
    assert.equal(filter.role, 'landlord');
    assert.equal(filter.isActive, true);
    return makeQuery(replacementManager);
  };
  User.deleteOne = async (filter, options) => {
    assert.equal(String(filter._id), String(managerId));
    assert.equal(options.session, session);
    deletedManager = true;
    return { deletedCount: 1 };
  };
  Property.find = () => makeQuery([{ _id: propertyId }]);
  Property.updateMany = async (filter, update, options) => {
    updates.push({ collection: 'properties', filter, update, options });
  };
  Lease.updateMany = async (filter, update, options) => {
    updates.push({ collection: 'leases', filter, update, options });
  };
  Application.updateMany = async (filter, update, options) => {
    updates.push({ collection: 'applications', filter, update, options });
  };
  Payment.updateMany = async (filter, update, options) => {
    updates.push({ collection: 'payments', filter, update, options });
  };
  MaintenanceRequest.updateMany = async (filter, update, options) => {
    updates.push({ collection: 'maintenance', filter, update, options });
  };

  try {
    const token = jwt.sign({ sub: String(adminId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .delete(`/api/v1/users/${managerId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ replacementManagerId: String(replacementManagerId) });
    assert.equal(response.status, 204);
    assert.equal(deletedManager, true);
    assert.ok(updates.some(({ collection, update }) => (
      collection === 'properties' && String(update.$set.managerId) === String(replacementManagerId)
    )));
    assert.ok(updates.some(({ collection, update }) => (
      collection === 'leases' && String(update.$set.landlordId) === String(replacementManagerId)
    )));
    assert.ok(updates.some(({ collection, update }) => (
      collection === 'payments' && String(update.$set['history.$[entry].by']) === String(replacementManagerId)
    )));
    assert.ok(updates.every(({ options }) => options.session === session));
  } finally {
    for (const [target, key, original] of originals) target[key] = original;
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
  assert.equal(Application.schema.path('status').enumValues.join(','), 'submitted,under_review,approved,rejected,withdrawn');
  const pendingIndex = Application.schema.indexes().find(([, options]) => options.unique);
  assert.deepEqual(pendingIndex[1].partialFilterExpression.status.$in, ['submitted', 'under_review']);
});

test('application search filters applicants and rental details within manager scope', async () => {
  const originals = [
    [User, 'findById', User.findById],
    [User, 'distinct', User.distinct],
    [Property, 'find', Property.find],
    [Property, 'distinct', Property.distinct],
    [Unit, 'find', Unit.find],
    [Unit, 'distinct', Unit.distinct],
    [Application, 'find', Application.find],
    [Application, 'countDocuments', Application.countDocuments]
  ];
  const managerId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  let observedFilter;
  let observedPropertySearch;
  let observedUnitSearch;
  User.findById = () => ({ select: async () => ({ _id: managerId, role: 'landlord', isActive: true }) });
  User.distinct = async (field, filter) => {
    assert.equal(field, '_id');
    assert.equal(filter.role, 'tenant');
    assert.equal(filter.$or[0].name.test('Kerry Mannette'), true);
    return [tenantId];
  };
  Property.find = () => ({ select: async () => [{ _id: propertyId }] });
  Property.distinct = async (field, filter) => {
    observedPropertySearch = filter;
    assert.equal(field, '_id');
    return [propertyId];
  };
  Unit.find = () => ({ select: async () => [{ _id: unitId }] });
  Unit.distinct = async (field, filter) => {
    observedUnitSearch = filter;
    assert.equal(field, '_id');
    return [unitId];
  };
  Application.find = (filter) => {
    observedFilter = filter;
    return {
      populate() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit: async () => []
    };
  };
  Application.countDocuments = async (filter) => {
    assert.deepEqual(filter, observedFilter);
    return 0;
  };
  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .get('/api/v1/applications?search=Kerry&status=approved')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(observedPropertySearch.$and[0].$or[0].managerId.toString(), String(managerId));
    assert.equal(observedPropertySearch.$and[1].$or[0].name.test('Kerry Property'), true);
    assert.equal(observedPropertySearch.$and[1].$or[0].name.test('Palm Court'), false);
    assert.equal(observedUnitSearch.$or[0].unitNumber.test('Kerry'), true);
    assert.equal(observedFilter.status, 'approved');
    assert.deepEqual(observedFilter.unitId, { $in: [unitId] });
    assert.deepEqual(observedFilter.$and[0].$or[0].tenantId.$in, [tenantId]);
    assert.deepEqual(observedFilter.$and[0].$or[1].unitId.$in, [unitId]);
  } finally {
    for (const [model, method, original] of originals) model[method] = original;
  }
});

test('tenants can withdraw only their own pending applications', async () => {
  const originals = { userFindById: User.findById, applicationFindById: Application.findById };
  const userId = new mongoose.Types.ObjectId();
  const applicationId = new mongoose.Types.ObjectId();
  const user = { _id: userId, role: 'tenant', isActive: true };
  const application = {
    _id: applicationId,
    tenantId: userId,
    status: 'submitted',
    async save() { return this; },
    async populate(path) {
      if (path === 'tenantId') this.tenantId = { _id: userId, name: 'Taylor Tenant' };
      if (path?.path === 'unitId') this.unitId = { _id: new mongoose.Types.ObjectId(), unitNumber: 'A1' };
      return this;
    }
  };
  User.findById = () => ({ select: async () => user });
  Application.findById = async () => application;
  try {
    const token = jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET);
    const withdrawn = await request(app)
      .post(`/api/v1/applications/${applicationId}/withdraw`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.body.application.status, 'withdrawn');
    assert.equal(withdrawn.body.application.tenantId.name, 'Taylor Tenant');

    application.tenantId = new mongoose.Types.ObjectId();
    application.status = 'submitted';
    const forbidden = await request(app)
      .post(`/api/v1/applications/${applicationId}/withdraw`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(forbidden.status, 403);
  } finally {
    User.findById = originals.userFindById;
    Application.findById = originals.applicationFindById;
  }
});

test('application status updates return populated applicant and unit details', async () => {
  const originals = {
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    applicationFindById: Application.findById,
    leaseExists: Lease.exists,
    unitFindById: Unit.findById,
    propertyFindById: Property.findById
  };
  const managerId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const applicationId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const application = {
    _id: applicationId,
    tenantId,
    unitId,
    status: 'under_review',
    async save() { return this; },
    async populate(path) {
      if (path === 'tenantId') this.tenantId = { _id: tenantId, name: 'Taylor Tenant', email: 'taylor@example.com' };
      if (path?.path === 'unitId') {
        this.unitId = {
          _id: unitId,
          unitNumber: 'A1',
          propertyId: { _id: propertyId, name: 'Palm Court' }
        };
      }
      return this;
    }
  };
  User.findById = () => ({ select: async () => ({ _id: managerId, role: 'landlord', isActive: true }) });
  let createdNotification;
  User.updateOne = async (filter, update) => {
    assert.equal(String(filter._id), String(tenantId));
    createdNotification = update.$push.notifications.$each[0];
    return { matchedCount: 1 };
  };
  Application.findById = async () => application;
  Lease.exists = async () => null;
  Unit.findById = async () => ({ _id: unitId, propertyId, status: 'vacant' });
  Property.findById = async () => ({ _id: propertyId, managerId, isActive: true });
  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .patch(`/api/v1/applications/${applicationId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'approved' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.application.status, 'approved');
    assert.equal(response.body.application.tenantId.name, 'Taylor Tenant');
    assert.equal(response.body.application.unitId.unitNumber, 'A1');
    assert.equal(createdNotification.type, 'application_approved');
    assert.equal(createdNotification.destination, 'applications');
    assert.equal(String(createdNotification.resourceId), String(applicationId));
  } finally {
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    Application.findById = originals.applicationFindById;
    Lease.exists = originals.leaseExists;
    Unit.findById = originals.unitFindById;
    Property.findById = originals.propertyFindById;
  }
});

test('maintenance status changes notify the other party', async () => {
  const originals = [
    [User, 'findById', User.findById],
    [User, 'findOne', User.findOne],
    [User, 'updateOne', User.updateOne],
    [MaintenanceRequest, 'findById', MaintenanceRequest.findById],
    [Property, 'findById', Property.findById]
  ];
  const managerId = new mongoose.Types.ObjectId();
  const tenantId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const propertyId = new mongoose.Types.ObjectId();
  const maintenanceRequest = {
    _id: requestId,
    tenantId,
    propertyId,
    title: 'Leaking kitchen sink',
    status: 'open',
    notes: [],
    async save() { return this; }
  };
  let createdNotification;
  let notificationRecipient;
  User.findById = (id) => ({
    select: async () => ({
      _id: id,
      role: String(id) === String(tenantId) ? 'tenant' : 'landlord',
      isActive: true
    })
  });
  User.findOne = async () => ({ _id: managerId, role: 'landlord', isActive: true });
  User.updateOne = async (filter, update) => {
    notificationRecipient = filter._id;
    createdNotification = update.$push.notifications.$each[0];
    return { matchedCount: 1 };
  };
  MaintenanceRequest.findById = async () => maintenanceRequest;
  Property.findById = async () => ({ _id: propertyId, managerId });

  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app)
      .patch(`/api/v1/maintenance/${requestId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'assigned' });
    assert.equal(response.status, 200);
    assert.equal(String(notificationRecipient), String(tenantId));
    assert.equal(createdNotification.type, 'maintenance_status');
    assert.match(createdNotification.message, /Leaking kitchen sink.*assigned/);
    assert.equal(createdNotification.destination, 'maintenance');
    assert.equal(String(createdNotification.resourceId), String(requestId));

    maintenanceRequest.status = 'resolved';
    const tenantToken = jwt.sign({ sub: String(tenantId) }, process.env.JWT_SECRET);
    const closedResponse = await request(app)
      .patch(`/api/v1/maintenance/${requestId}/status`)
      .set('Authorization', `Bearer ${tenantToken}`)
      .send({ status: 'closed' });
    assert.equal(closedResponse.status, 200);
    assert.equal(String(notificationRecipient), String(managerId));
    assert.match(createdNotification.message, /Leaking kitchen sink.*closed/);
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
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
    method: 'bankTransfer',
    reference: '  RCPT-123  '
  };
  assert.equal(paymentRecordSchema.safeParse(goodPayment).success, true);
  assert.equal(paymentRecordSchema.parse(goodPayment).reference, 'RCPT-123');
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

test('payment documents generate a reference ID from their unique record ID', async () => {
  const payment = new Payment({
    leaseId: new mongoose.Types.ObjectId(),
    tenantId: new mongoose.Types.ObjectId(),
    amount: 125.5,
    paymentDate: new Date('2026-12-11T00:00:00Z'),
    period: '2026-12',
    method: 'cash',
    recordedBy: new mongoose.Types.ObjectId()
  });
  await payment.validate();
  assert.equal(payment.referenceId, `IH-PAY-${payment._id.toString().toUpperCase()}`);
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
  const inactiveTenantId = new mongoose.Types.ObjectId();
  const manager = { _id: managerId, role: 'landlord', isActive: true };
  let observedFilter;
  const tenantRows = [
    { _id: portfolioTenantId, name: 'Alex Tenant', email: 'alex@example.com', role: 'tenant' },
    { _id: inactiveTenantId, name: 'Alex Upcoming Tenant', email: 'upcoming@example.com', role: 'tenant' }
  ];
  const now = new Date();
  const activeLeaseRows = [{
    _id: new mongoose.Types.ObjectId(),
    tenantId: portfolioTenantId,
    propertyId: { name: 'Palm Court Apartments' },
    monthlyRent: 2500,
    startDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
    endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  }, {
    _id: new mongoose.Types.ObjectId(),
    tenantId: inactiveTenantId,
    propertyId: { name: 'Palm Court Annex' },
    monthlyRent: 2500,
    startDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    endDate: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)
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
    [Lease, 'find', Lease.find],
    [Payment, 'aggregate', Payment.aggregate]
  ];
  User.findById = () => ({ select: async () => manager });
  User.find = (filter) => { observedFilter = filter; return fakeQuery; };
  User.countDocuments = async () => 2;
  Lease.distinct = async () => [portfolioTenantId, inactiveTenantId];
  Lease.find = (filter) => {
    observedLeaseFilter = filter;
    return {
      populate() { return this; },
      select: async () => activeLeaseRows
    };
  };
  Payment.aggregate = async () => [];
  try {
    const token = jwt.sign({ sub: String(managerId) }, process.env.JWT_SECRET);
    const response = await request(app).get('/api/v1/tenants?search=alex')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data[0].email, 'alex@example.com');
    assert.equal(response.body.data[0].propertyName, 'Palm Court Apartments');
    assert.equal(response.body.data[0].status, 'overdue');
    assert.ok(response.body.data[0].overdueBalance >= 2500);
    assert.equal(response.body.data[1].propertyName, 'Palm Court Annex');
    assert.equal(response.body.data[1].status, 'upcoming');
    assert.deepEqual(observedFilter._id.$in, [portfolioTenantId, inactiveTenantId]);
    assert.equal(observedFilter.$or[0].name.test('Alex Tenant'), true);
    assert.equal(observedFilter.$or[1].email.test('alex@example.com'), true);
    assert.deepEqual(observedLeaseFilter.tenantId.$in, [portfolioTenantId, inactiveTenantId]);
    assert.equal(observedLeaseFilter.status, 'active');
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
  const now = new Date();
  const currentPeriod = now.toISOString().slice(0, 7);
  const previousPeriodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const overdueLease = {
    _id: 'lease-id',
    startDate: previousPeriodStart,
    endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
    monthlyRent: 1200
  };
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
    [Lease, 'find', (filter) => {
      assert.equal(filter.status, 'active');
      assert.ok(filter.startDate.$lte instanceof Date);
      assert.ok(filter.endDate.$gt instanceof Date);
      return {
        select() { return this; },
        then(resolve, reject) { return Promise.resolve([overdueLease]).then(resolve, reject); }
      };
    }],
    [Lease, 'countDocuments', async (filter) => filter.endDate ? 1 : 2],
    [Lease, 'aggregate', async (pipeline) => {
      assert.ok(pipeline.some((stage) => stage.$lookup));
      return [{ rentDue: 900, outstandingPayments: 2 }];
    }],
    [Application, 'countDocuments', async () => 1],
    [MaintenanceRequest, 'countDocuments', async () => 4],
    [Payment, 'aggregate', async (pipeline) => {
      assert.ok(pipeline.some((stage) => stage.$group));
      if (pipeline[0].$match.period) {
        return [{ rentCollected: 2400, rentDue: 900, outstandingPayments: 2, overdueCount: 1 }];
      }
      return [{ _id: { leaseId: 'lease-id', period: currentPeriod }, paid: 1200 }];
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
      outstandingPayments: 2, rentCollected: 2400, rentDue: 900, overdueCount: 1, endingLeases: 1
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
  const now = new Date();
  const currentLease = {
    _id: 'lease-1',
    monthlyRent: 1200,
    startDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1))
  };
  const paymentHistory = [{ _id: 'payment-1', amount: 1200, status: 'pending' }];
  const maintenanceHistory = [{ _id: 'maintenance-1', title: 'Leaking tap', status: 'open' }];
  const stubs = [
    [User, 'findById', () => ({ select: async () => ({ _id: 'tenant-id', role: 'tenant', isActive: true }) })],
    [Lease, 'findOne', () => fakeQuery(currentLease)],
    [Payment, 'aggregate', async () => []],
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
    assert.equal(response.body.nextRentDue.period, now.toISOString().slice(0, 7));
    assert.deepEqual(response.body.paymentHistory.map(({ _id }) => _id), ['payment-1']);
    assert.deepEqual(response.body.maintenanceHistory.map(({ _id }) => _id), ['maintenance-1']);
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});

test('rent schedules show the earliest unpaid month and respect the first-of-month deadline', () => {
  const lease = {
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: new Date('2026-05-01T00:00:00.000Z'),
    monthlyRent: 1200
  };
  const schedule = buildRentSchedule(
    lease,
    new Map([['2026-01', 1200]]),
    new Date('2026-03-02T00:00:00.000Z')
  );

  assert.equal(schedule.nextRentDue.period, '2026-02');
  assert.equal(schedule.nextRentDue.amount, 1200);
  assert.equal(schedule.nextRentDue.status, 'overdue');
  assert.equal(schedule.outstandingBalance, 2400);
  assert.equal(schedule.overdueBalance, 2400);
  assert.equal(rentDeadlinePassed(new Date('2026-04-01T00:00:00.000Z'), new Date('2026-04-01T23:59:59.999Z')), false);
  assert.equal(rentDeadlinePassed(new Date('2026-04-01T00:00:00.000Z'), new Date('2026-04-02T00:00:00.000Z')), true);
});

test('overdue rent notifications go to the manager once for each unpaid month', async () => {
  const leaseId = new mongoose.Types.ObjectId();
  const landlordId = new mongoose.Types.ObjectId();
  const lease = {
    _id: leaseId,
    landlordId,
    tenantId: { name: 'Taylor Tenant' },
    propertyId: { name: 'Palm Court Apartments' },
    unitId: { unitNumber: 'A1' },
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: new Date('2026-04-01T00:00:00.000Z'),
    monthlyRent: 1200,
    rentOverdueNotifiedPeriods: []
  };
  const notifications = [];
  const recipients = [];
  const originals = [
    [Lease, 'find', Lease.find],
    [Lease, 'updateOne', Lease.updateOne],
    [Payment, 'aggregate', Payment.aggregate],
    [User, 'updateOne', User.updateOne]
  ];
  Lease.find = () => ({
    populate() { return this; },
    select() { return this; },
    then(resolve, reject) { return Promise.resolve([lease]).then(resolve, reject); }
  });
  Lease.updateOne = async (_filter, update) => {
    lease.rentOverdueNotifiedPeriods.push(...update.$addToSet.rentOverdueNotifiedPeriods.$each);
    return { matchedCount: 1 };
  };
  Payment.aggregate = async () => [{
    _id: { leaseId, period: '2026-01' },
    paid: 1200
  }];
  User.updateOne = async (filter, update) => {
    recipients.push(filter._id);
    notifications.push(...update.$push.notifications.$each);
    return { matchedCount: 1 };
  };

  try {
    const now = new Date('2026-03-02T00:00:00.000Z');
    assert.equal(await checkOverdueRentNotifications(now), 2);
    assert.equal(notifications.length, 2);
    assert.equal(String(notifications[0].resourceId), String(leaseId));
    assert.equal(notifications[0].type, 'rent_overdue');
    assert.equal(notifications[0].destination, 'payments');
    assert.equal(notifications[0].deduplicationKey, `rent-overdue:${leaseId}:2026-02`);
    assert.match(notifications[0].message, /Taylor Tenant.*2026-02 rent.*TT\$1200.00/);
    assert.deepEqual(recipients, [landlordId, landlordId]);

    assert.equal(await checkOverdueRentNotifications(now), 0);
    assert.equal(notifications.length, 2);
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
// Node/Supertest API regression suite for authentication, workflows, and access rules.
