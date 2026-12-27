// Mongoose maintenance-request model with embedded chronological notes.
import mongoose from 'mongoose';

const maintenanceNoteSchema = new mongoose.Schema({
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  body: { type: String, required: true, trim: true, maxlength: 2000 },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const maintenanceRequestSchema = new mongoose.Schema({
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', required: true, index: true },
  unitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Unit', required: true, index: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  category: { type: String, enum: ['plumbing', 'electrical', 'appliance', 'structural', 'pest', 'other'], required: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, required: true, trim: true, maxlength: 4000 },
  priority: { type: String, enum: ['low', 'medium', 'high', 'emergency'], default: 'medium' },
  notes: { type: [maintenanceNoteSchema], default: [] },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['open', 'assigned', 'in_progress', 'resolved', 'closed'], default: 'open', index: true },
  resolvedAt: Date,
  closedAt: Date
}, { timestamps: true });

export const MaintenanceRequest = mongoose.model('MaintenanceRequest', maintenanceRequestSchema);
// Mongoose maintenance-request model with embedded chronological notes.
