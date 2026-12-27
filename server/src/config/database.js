// MongoDB/Mongoose connection setup and database startup migrations.
import mongoose from 'mongoose';
import { env } from './env.js';

// Connect to MongoDB and migrate the security-deposit uniqueness index at startup.
export async function connectDatabase() {
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000
  });
  const payments = mongoose.connection.collection('payments');
  const paymentsCollectionExists = await mongoose.connection.db
    .listCollections({ name: 'payments' }, { nameOnly: true })
    .hasNext();
  const indexes = paymentsCollectionExists ? await payments.indexes() : [];
  const propertyScopedDepositIndex = indexes.find((index) => (
    index.name === 'propertyId_1_type_1'
    && index.key?.propertyId === 1
    && index.key?.type === 1
  ));
  if (propertyScopedDepositIndex) {
    await payments.dropIndex(propertyScopedDepositIndex.name);
  }
  await payments.createIndex(
    { leaseId: 1, type: 1 },
    { unique: true, partialFilterExpression: { type: 'security_deposit', status: 'recorded' } }
  );
  return mongoose.connection;
}
