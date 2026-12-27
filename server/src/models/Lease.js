// Mongoose lease model connecting tenants, properties, units, and financial terms.
import mongoose from 'mongoose';
import { isPositiveTtdAmount } from '../utils/money.js';

const leaseSchema = new mongoose.Schema({
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', required: true, index: true },
  unitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Unit', required: true, index: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  landlordId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Application' },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  monthlyRent: { type: Number, required: true, validate: isPositiveTtdAmount },
  securityDeposit: { type: Number, required: true, validate: isPositiveTtdAmount },
  currency: { type: String, enum: ['TTD'], default: 'TTD', required: true },
  deposit: { type: Number, min: 0 },
  status: { type: String, enum: ['draft', 'active', 'terminated'], default: 'draft', index: true },
  terms: { type: String, trim: true, maxlength: 5000 },
  securityDepositPaidAt: Date,
  securityDepositRecordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  rentOverdueNotifiedPeriods: { type: [String], default: [] }
}, { timestamps: true });

leaseSchema.index({ unitId: 1, status: 1 });
leaseSchema.index({ unitId: 1, startDate: 1, endDate: 1, status: 1 });
leaseSchema.pre('validate', function validateLeaseDates() {
  if (this.endDate <= this.startDate) this.invalidate('endDate', 'endDate must be later than startDate');
});
export const Lease = mongoose.model('Lease', leaseSchema);
// Mongoose lease model connecting tenants, properties, units, and financial terms.
