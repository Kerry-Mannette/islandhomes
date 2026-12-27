// Mongoose payment model for security deposits, rent, references, and void history.
import mongoose from 'mongoose';
import { isPositiveTtdAmount } from '../utils/money.js';

const paymentHistorySchema = new mongoose.Schema({
  action: { type: String, enum: ['recorded', 'voided'], required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true, default: Date.now },
  reason: { type: String, trim: true, maxlength: 500 }
}, { _id: false });

const paymentSchema = new mongoose.Schema({
  leaseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lease', required: true, index: true },
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', index: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['security_deposit', 'rent'], default: 'rent', required: true },
  referenceId: { type: String, required: true, immutable: true, maxlength: 31 },
  reference: { type: String, trim: true, maxlength: 100 },
  amount: { type: Number, required: true, validate: isPositiveTtdAmount },
  paymentDate: { type: Date, required: true },
  period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
  currency: { type: String, enum: ['TTD'], default: 'TTD', required: true },
  method: { type: String, enum: ['cash', 'bankTransfer', 'cheque'], required: true },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['recorded', 'void'], default: 'recorded', index: true },
  notes: { type: String, trim: true, maxlength: 1000 },
  history: { type: [paymentHistorySchema], default: [] },
  voidReason: { type: String, trim: true, maxlength: 500 },
  voidedAt: Date,
  voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

paymentSchema.pre('validate', function () {
  if (!this.referenceId) this.referenceId = `IH-PAY-${this._id.toString().toUpperCase()}`;
});

paymentSchema.index(
  { leaseId: 1, type: 1 },
  { unique: true, partialFilterExpression: { type: 'security_deposit', status: 'recorded' } }
);

export const Payment = mongoose.model('Payment', paymentSchema);
// Mongoose payment model for security deposits, rent, references, and void history.
