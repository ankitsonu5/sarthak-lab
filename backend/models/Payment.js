// Phase 2, Stage D — subscription payment ledger (one document per gateway order).
const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  provider: { type: String, enum: ['razorpay', 'mock'], required: true },
  orderId: { type: String, required: true },
  paymentId: { type: String, default: '' },
  planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true },
  planName: { type: String, required: true },
  billingCycle: { type: String, enum: ['monthly', 'yearly'], required: true },
  // Amounts in the smallest currency unit (paise), computed on the server from the plan.
  listAmount: { type: Number, required: true, min: 0 },
  discountPercent: { type: Number, default: 0 },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: 'INR' },
  status: { type: String, enum: ['created', 'paid', 'failed'], default: 'created', index: true },
  verifiedBy: { type: String, enum: ['', 'signature', 'webhook'], default: '' },
  failureReason: { type: String, default: '' },
  createdBy: { userId: String, name: String, role: String },
  paidAt: { type: Date },
  // Subscription period granted by this payment
  periodStart: { type: Date },
  periodEnd: { type: Date },
}, { timestamps: true });

paymentSchema.index({ orderId: 1 }, { unique: true });

paymentSchema.plugin(require('../security/tenantPlugin').tenantPlugin, { mode: 'tenant' });

module.exports = mongoose.model('Payment', paymentSchema);
