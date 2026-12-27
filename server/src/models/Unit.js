// Mongoose rentable-unit model and property-specific unit constraints.
import mongoose from 'mongoose';
import { isPositiveTtdAmount } from '../utils/money.js';

const unitSchema = new mongoose.Schema({
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', required: true, index: true },
  unitNumber: { type: String, required: true, trim: true, maxlength: 30 },
  bedrooms: { type: Number, required: true, min: 0, max: 10, validate: Number.isInteger },
  bathrooms: { type: Number, required: true, min: 0, max: 30 },
  squareFeet: { type: Number, min: 0, max: 100000 },
  monthlyRent: { type: Number, required: true, validate: isPositiveTtdAmount },
  securityDeposit: { type: Number, required: true, validate: isPositiveTtdAmount },
  currency: { type: String, enum: ['TTD'], default: 'TTD', required: true },
  rent: { type: Number, min: 0 },
  deposit: { type: Number, min: 0 },
  status: { type: String, enum: ['vacant', 'occupied', 'maintenance', 'inactive', 'available', 'rented'], default: 'vacant', index: true },
  description: { type: String, trim: true, maxlength: 2000 }
}, { timestamps: true });

unitSchema.index({ propertyId: 1, unitNumber: 1 }, { unique: true });
export const Unit = mongoose.model('Unit', unitSchema);
// Mongoose rentable-unit model and property-specific unit constraints.
