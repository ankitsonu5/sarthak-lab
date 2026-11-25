// Phase 2 (BUG-029 / BUG-014): public patient self-registrations are stored in MongoDB, scoped to a lab.
// Previously they were written to the Git-tracked file back-end/database/self-registrations.json.
const mongoose = require('mongoose');

const selfRegistrationSchema = new mongoose.Schema({
  publicId: { type: String, required: true, unique: true },     // returned to the submitter (sr_...)
  labCode: { type: String, trim: true },
  firstName: { type: String, trim: true, maxlength: 100 },
  lastName: { type: String, trim: true, maxlength: 100 },
  phone: { type: String, trim: true, maxlength: 20 },
  gender: { type: String, trim: true, maxlength: 20 },
  age: { type: String, trim: true, maxlength: 10 },
  address: { type: String, trim: true, maxlength: 500 },
  city: { type: String, trim: true, maxlength: 100 },
  preferredDate: { type: String, trim: true, maxlength: 20 },
  preferredTime: { type: String, trim: true, maxlength: 20 },
  testsNote: { type: String, trim: true, maxlength: 500 },
  homeCollection: { type: Boolean, default: false },
  status: { type: String, enum: ['new', 'contacted', 'registered', 'dismissed'], default: 'new' },
  dedupeKey: { type: String, index: true },  // lab + phone + preferred date (duplicate submission guard)
  source: { type: String, default: 'public-form' },
}, { timestamps: true });

selfRegistrationSchema.index({ createdAt: -1 });

// Phase 2 Stage B: tenant isolation
selfRegistrationSchema.plugin(require('../security/tenantPlugin').tenantPlugin, { mode: 'tenant' });

module.exports = mongoose.model('SelfRegistration', selfRegistrationSchema);
