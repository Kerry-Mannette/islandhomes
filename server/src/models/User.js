// Mongoose user model for admins, property managers, and tenants.
import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['application_submitted', 'application_approved', 'lease_activated', 'payment_recorded', 'maintenance_status', 'rent_overdue'],
    required: true
  },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  message: { type: String, required: true, trim: true, maxlength: 300 },
  destination: { type: String, enum: ['applications', 'leases', 'payments', 'maintenance'], required: true },
  resourceId: { type: mongoose.Schema.Types.ObjectId, required: true },
  deduplicationKey: { type: String, trim: true, maxlength: 200 },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['admin', 'landlord', 'tenant'], default: 'tenant', required: true },
  phone: { type: String, trim: true, maxlength: 30 },
  isActive: { type: Boolean, default: true },
  favoriteUnitIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Unit' }],
  notifications: { type: [notificationSchema], default: undefined }
}, {
  timestamps: true,
  toJSON: {
    transform(_doc, ret) {
      delete ret.passwordHash;
      delete ret.notifications;
      delete ret.favoriteUnitIds;
      delete ret.__v;
      return ret;
    }
  }
});

export const User = mongoose.model('User', userSchema);
// Mongoose user model for admins, property managers, and tenants.
