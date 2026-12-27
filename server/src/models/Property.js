// Mongoose property model with Trinidad and Tobago address and gallery fields.
import mongoose from 'mongoose';

const propertySchema = new mongoose.Schema({
  managerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 3000 },
  image: { type: String, maxlength: 500000 },
  images: {
    type: [{ type: String, maxlength: 300000 }],
    default: undefined,
    validate: {
      validator: (images) => !images || images.length <= 4,
      message: 'A property can have at most four gallery images'
    }
  },
  type: { type: String, enum: ['apartment', 'house', 'townhouse', 'condo', 'other'], default: 'other' },
  address: {
    street: { type: String, required: true, trim: true, maxlength: 200 },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    region: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, trim: true, maxlength: 100 },
    postalCode: { type: String, trim: true, maxlength: 20 },
    country: { type: String, enum: ['TT'], default: 'TT', required: true }
  },
  amenities: [{ type: String, trim: true, maxlength: 80 }],
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

propertySchema.index({ 'address.region': 1, 'address.city': 1, type: 1 });
export const Property = mongoose.model('Property', propertySchema);
// Mongoose property model with Trinidad and Tobago address and gallery fields.
