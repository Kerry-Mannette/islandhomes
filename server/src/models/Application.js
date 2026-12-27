// Mongoose rental-application model and pending application uniqueness constraints.
import mongoose from 'mongoose';

const applicationSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  unitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Unit', required: true, index: true },
  message: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: ['submitted', 'under_review', 'approved', 'rejected', 'withdrawn'], default: 'submitted', index: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date
}, { timestamps: true });

applicationSchema.index({ tenantId: 1, unitId: 1, status: 1 });
applicationSchema.index(
  { tenantId: 1, unitId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['submitted', 'under_review'] } } }
);
export const Application = mongoose.model('Application', applicationSchema);
// Mongoose rental-application model and pending application uniqueness constraints.
