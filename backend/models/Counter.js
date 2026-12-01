const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true
  },
  value: {
    type: Number,
    required: true,
    default: 0
  }
}, {
  timestamps: true
});

// Phase 2 Stage B: tenant isolation (labId filter on every query/aggregate/write; per-lab unique indexes)
counterSchema.plugin(require('../security/tenantPlugin').tenantPlugin, { mode: 'tenant' });

module.exports = mongoose.model('Counter', counterSchema);
