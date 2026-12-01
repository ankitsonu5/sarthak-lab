// Phase 2, Stage D — subscription payments (BUG-011, BUG-021).
//
//  * No demo mode: a plan is only activated after the gateway signature (or signed webhook) is verified.
//  * The lab comes from the authenticated user (req.user.labId), never from the client.
//  * The amount is computed on the server from the plan (services/billing.js); client amounts are ignored.
//  * Every order is recorded in the Payment ledger; applying a payment is idempotent (status created -> paid once).
//  * Providers: 'razorpay' (RAZORPAY_KEY_ID/SECRET) or 'mock' (PAYMENT_PROVIDER=mock, refused in production,
//    signs with MOCK_PAYMENT_SECRET — for automated tests only). Nothing configured => 503, no fallback.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const Lab = require('../models/Lab');
const Payment = require('../models/Payment');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const { planPrice, nextPeriod } = require('../services/billing');
const { runAsSystem, runAsLab } = require('../security/context');
const { recordAudit } = require('../utils/audit');

const PAYER_ROLES = ['LabAdmin', 'Admin'];

function providerConfig() {
  const isProd = process.env.NODE_ENV === 'production';
  if (process.env.PAYMENT_PROVIDER === 'mock') {
    if (isProd || !process.env.MOCK_PAYMENT_SECRET) return null;
    return { name: 'mock', keyId: 'mock_key', secret: process.env.MOCK_PAYMENT_SECRET };
  }
  const id = process.env.RAZORPAY_KEY_ID; const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!id || !secret || /YOUR_KEY/i.test(id) || /YOUR_KEY/i.test(secret)) return null;
  return { name: 'razorpay', keyId: id, secret };
}

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8'); const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function actor(req) {
  const u = req.user || {};
  return { userId: String(u._id || ''), name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || '', role: u.role || '' };
}

function requirePayer(req, res) {
  if (!req.user || !req.user.labId) { res.status(403).json({ success: false, code: 'LAB_CONTEXT_REQUIRED', message: 'Your account is not linked to a laboratory.' }); return false; }
  if (!PAYER_ROLES.includes(req.user.role)) { res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Only a lab administrator can manage the subscription.' }); return false; }
  return true;
}

async function createGatewayOrder(cfg, { amount, currency, receipt, notes }) {
  if (cfg.name === 'mock') return { id: `order_mock_${crypto.randomBytes(8).toString('hex')}`, amount, currency };
  const axios = require('axios');
  const r = await axios.post('https://api.razorpay.com/v1/orders', { amount, currency, receipt, notes },
    { auth: { username: cfg.keyId, password: cfg.secret }, timeout: 15000 });
  return r.data;
}

/** Mark the order paid exactly once and extend the lab's subscription. Returns { payment, applied }. */
async function applyPayment(orderId, paymentId, via) {
  const now = new Date();
  const payment = await Payment.findOneAndUpdate({ orderId, status: 'created' },
    { $set: { status: 'paid', paymentId, paidAt: now, verifiedBy: via } }, { new: true });
  if (!payment) return { payment: await Payment.findOne({ orderId }), applied: false }; // already applied (idempotent)
  const lab = await Lab.findById(payment.labId);
  const period = nextPeriod(lab, payment.planName, payment.billingCycle, now);
  lab.subscriptionPlan = payment.planName;
  lab.subscriptionStatus = 'active';
  lab.subscriptionStartedAt = lab.subscriptionStartedAt && period.extended ? lab.subscriptionStartedAt : period.start;
  lab.subscriptionEndsAt = period.end;
  lab.trialEndsAt = null;
  await lab.save();
  await Payment.updateOne({ _id: payment._id }, { $set: { periodStart: period.start, periodEnd: period.end } });
  return { payment: await Payment.findById(payment._id), applied: true };
}

const publicOrder = (p) => p && ({ orderId: p.orderId, planName: p.planName, billingCycle: p.billingCycle, amount: p.amount,
  listAmount: p.listAmount, discountPercent: p.discountPercent, currency: p.currency, status: p.status, paidAt: p.paidAt,
  periodStart: p.periodStart, periodEnd: p.periodEnd, provider: p.provider, createdAt: p.createdAt });

/** POST /api/payments/create-order  { planId, billingCycle }  (LabAdmin) */
router.post('/create-order', async (req, res) => {
  try {
    if (!requirePayer(req, res)) return;
    const cfg = providerConfig();
    if (!cfg) return res.status(503).json({ success: false, code: 'PAYMENTS_NOT_CONFIGURED', message: 'Online payments are not configured. Please contact support to renew.' });
    const billingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : (req.body?.billingCycle === 'monthly' ? 'monthly' : null);
    if (!billingCycle) return res.status(400).json({ success: false, code: 'INVALID_CYCLE', message: 'billingCycle must be monthly or yearly' });
    const planId = String(req.body?.planId || '');
    if (!/^[a-f0-9]{24}$/i.test(planId)) return res.status(400).json({ success: false, code: 'INVALID_PLAN', message: 'Plan not found' });
    const plan = await SubscriptionPlan.findOne({ _id: planId, isActive: true }).lean();
    if (!plan || plan.planName === 'trial') return res.status(400).json({ success: false, code: 'INVALID_PLAN', message: 'Plan not found' });
    const price = planPrice(plan, billingCycle);
    if (!(price.amount > 0)) return res.status(400).json({ success: false, code: 'NOT_PAYABLE', message: 'This plan has no price for the selected billing cycle.' });

    const lab = await Lab.findById(req.user.labId).lean();
    if (!lab) return res.status(400).json({ success: false, code: 'LAB_NOT_FOUND', message: 'Lab not found' });
    const order = await createGatewayOrder(cfg, { amount: price.amount, currency: price.currency, receipt: `sub_${String(lab._id).slice(-8)}_${Date.now()}`,
      notes: { labId: String(lab._id), planId, billingCycle } });
    if (Number(order.amount) !== price.amount) return res.status(502).json({ success: false, code: 'GATEWAY_AMOUNT_MISMATCH', message: 'Payment gateway returned an unexpected amount.' });
    await Payment.create({ provider: cfg.name, orderId: order.id, planId: plan._id, planName: plan.planName, billingCycle,
      listAmount: price.listAmount, discountPercent: price.discountPercent, amount: price.amount, currency: price.currency, createdBy: actor(req) });
    return res.json({ success: true, order: { orderId: order.id, amount: price.amount, listAmount: price.listAmount, discountPercent: price.discountPercent,
      currency: price.currency, razorpayKeyId: cfg.keyId, provider: cfg.name } });
  } catch (error) {
    console.error('❌ Error creating order:', error?.message);
    return res.status(502).json({ success: false, code: 'GATEWAY_ERROR', message: 'Could not create the payment order. Please try again.' });
  }
});

/** POST /api/payments/verify  { razorpay_order_id, razorpay_payment_id, razorpay_signature }  (LabAdmin) */
router.post('/verify', async (req, res) => {
  try {
    if (!requirePayer(req, res)) return;
    const cfg = providerConfig();
    if (!cfg) return res.status(503).json({ success: false, code: 'PAYMENTS_NOT_CONFIGURED', message: 'Online payments are not configured.' });
    const orderId = String(req.body?.razorpay_order_id || '');
    const paymentId = String(req.body?.razorpay_payment_id || '');
    const signature = String(req.body?.razorpay_signature || '');
    if (!orderId || !paymentId || !signature) return res.status(400).json({ success: false, code: 'INVALID_REQUEST', message: 'Missing payment details' });

    const payment = await Payment.findOne({ orderId }); // tenant-scoped: another lab's order is not found
    if (!payment) return res.status(404).json({ success: false, code: 'ORDER_NOT_FOUND', message: 'Payment order not found' });
    if (payment.provider !== cfg.name) return res.status(400).json({ success: false, code: 'PROVIDER_MISMATCH', message: 'Payment order not valid for the current gateway' });
    if (!safeEqualHex(hmac(cfg.secret, `${orderId}|${paymentId}`), signature)) {
      await recordAudit({ req, entityType: 'Payment', entityId: orderId, action: 'PAYMENT', meta: { result: 'invalid_signature' } });
      return res.status(400).json({ success: false, code: 'INVALID_SIGNATURE', message: 'Payment verification failed - invalid signature' });
    }
    if (payment.status === 'paid' && payment.paymentId && payment.paymentId !== paymentId) {
      return res.status(409).json({ success: false, code: 'ORDER_ALREADY_PAID', message: 'This order was already paid with a different payment.' });
    }
    const { payment: p, applied } = await applyPayment(orderId, paymentId, 'signature');
    await recordAudit({ req, entityType: 'Payment', entityId: orderId, action: 'SUBSCRIPTION',
      meta: { result: applied ? 'applied' : 'already_applied', planName: p.planName, billingCycle: p.billingCycle, amount: p.amount, periodEnd: p.periodEnd } });
    return res.json({ success: true, message: applied ? 'Payment verified and subscription updated' : 'Payment already applied', applied, payment: publicOrder(p) });
  } catch (error) {
    console.error('❌ Error verifying payment:', error?.message);
    return res.status(500).json({ success: false, message: 'Payment verification failed' });
  }
});

/**
 * POST /api/payments/webhook  (public; authenticated by X-Razorpay-Signature over the raw body with
 * RAZORPAY_WEBHOOK_SECRET). Handles payment.captured / order.paid so a payment is applied even if the browser
 * closes before /verify is called.
 */
router.post('/webhook', async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ success: false, code: 'WEBHOOK_NOT_CONFIGURED' });
  const raw = req.rawBody;
  if (!raw || !safeEqualHex(hmac(secret, raw), req.get('x-razorpay-signature'))) return res.status(400).json({ success: false, code: 'INVALID_SIGNATURE' });
  try {
    const event = req.body?.event;
    const ent = req.body?.payload?.payment?.entity || {};
    const orderId = ent.order_id || req.body?.payload?.order?.entity?.id;
    if (!['payment.captured', 'order.paid'].includes(event) || !orderId) return res.json({ success: true, ignored: true });
    const payment = await runAsSystem(() => Payment.findOne({ orderId }).exec(), 'payment-webhook');
    if (!payment) return res.json({ success: true, ignored: true });
    if (Number(ent.amount || payment.amount) !== payment.amount) return res.status(400).json({ success: false, code: 'AMOUNT_MISMATCH' });
    const { applied } = await runAsLab(payment.labId, () => applyPayment(orderId, ent.id || '', 'webhook'), 'payment-webhook');
    return res.json({ success: true, applied });
  } catch (e) {
    console.error('❌ webhook error:', e?.message);
    return res.status(500).json({ success: false });
  }
});

/** GET /api/payments/history (LabAdmin) */
router.get('/history', async (req, res) => {
  try {
    if (!requirePayer(req, res)) return;
    const rows = await Payment.find({}).sort({ createdAt: -1 }).limit(100).lean();
    return res.json({ success: true, payments: rows.map(publicOrder) });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to fetch payment history' });
  }
});

module.exports = router;
module.exports._test = { providerConfig, applyPayment };
