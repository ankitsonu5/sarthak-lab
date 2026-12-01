// Stage D — subscription payments and billing (BUG-011, BUG-021). Mock gateway only; no live payments.
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageD-payments.js
const path = require('path');
const crypto = require('crypto');
const { api, db, suite, closeDb, ROOT, issueTestToken, login, BASE } = require('../lib');
const { world } = require('../fixtures');
const billing = require(path.join(ROOT, 'services', 'billing.js'));

const S = suite('stageD-payments');
const T = (id, title, fn) => S.t(id, { title, area: 'stage-d-payments' }, fn);
const MOCK = process.env.MOCK_PAYMENT_SECRET;
const WH = process.env.RAZORPAY_WEBHOOK_SECRET;
const sign = (orderId, paymentId) => crypto.createHmac('sha256', MOCK).update(`${orderId}|${paymentId}`).digest('hex');

(async () => {
  const W = await world();
  const d = await db();
  const tag = 'P2D' + Date.now().toString().slice(-6);

  // dedicated synthetic lab for payments
  const L = { labName: `P2 Pay Lab ${tag}`, email: `pay-${tag}@p2.test`.toLowerCase(), phone: '93' + String(Date.now()).slice(-8),
    admin: { email: `pay-admin-${tag}@p2.test`.toLowerCase(), phone: '92' + String(Date.now() + 7).slice(-8), password: 'Pay-Admin-Pass!1' } };
  await api('POST', '/api/lab-management/register', { body: { labName: L.labName, email: L.email, phone: L.phone, address: 'Synthetic', city: 'Testcity', state: 'TS', pincode: '000000', adminFirstName: 'Pay', adminLastName: 'Admin', adminEmail: L.admin.email, adminPhone: L.admin.phone } });
  const lab0 = await d.collection('labs').findOne({ email: L.email });
  await api('PUT', `/api/lab-management/labs/${lab0._id}/approve`, { token: W.superToken, body: {} });
  const raw = await issueTestToken(L.admin.email, 'invite', 3600 * 1000);
  await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: L.admin.password } });
  const tok = await login(L.admin.email, L.admin.password);
  const labDoc = () => d.collection('labs').findOne({ _id: lab0._id });

  // synthetic plans (SuperAdmin)
  const mkPlan = async (name, body) => {
    const r = await api('POST', '/api/subscription-plans', { token: W.superToken, body: { planName: name, displayName: name, priceMonthly: 1000, priceYearly: 10000, isActive: true, ...body } });
    return (r.data.plan || r.data.data || r.data);
  };
  const plan = await mkPlan(`synthbasic${tag}`, {});
  const disc = await mkPlan(`synthdisc${tag}`, { discountPercent: 20, offerValidTill: new Date(Date.now() + 7 * 864e5) });
  const expired = await mkPlan(`synthexp${tag}`, { discountPercent: 20, offerValidTill: new Date(Date.now() - 864e5) });

  await T('D-01', 'fake "order_demo_" payment no longer activates a plan (BUG-011)', async () => {
    const before = await labDoc();
    const v = await api('POST', '/api/payments/verify', { token: tok, body: { razorpay_order_id: 'order_demo_123', razorpay_payment_id: 'pay_x', razorpay_signature: 'x', planName: 'premium', billingCycle: 'yearly' } });
    const after = await labDoc();
    return { pass: v.status === 404 && after.subscriptionPlan === before.subscriptionPlan && String(after.subscriptionEndsAt) === String(before.subscriptionEndsAt),
      actual: `verify=${v.status}:${v.data.code} plan ${before.subscriptionPlan}->${after.subscriptionPlan}` };
  });

  let order;
  await T('D-02', 'LabAdmin can create an order (BUG-021 fixed); amount computed on the server, client amount ignored; ledger row created', async () => {
    const r = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: plan._id, billingCycle: 'monthly', amount: 1, planName: 'premium' } });
    order = r.data.order;
    const row = order && await d.collection('payments').findOne({ orderId: order.orderId });
    return { pass: r.status === 200 && order.amount === 100000 && row && row.status === 'created' && String(row.labId) === String(lab0._id) && row.amount === 100000,
      actual: `status=${r.status} amount=${order?.amount} (client sent 1) ledger=${row?.status} labMatch=${row && String(row.labId) === String(lab0._id)}` };
  });
  await T('D-03', 'invalid signature is rejected; nothing activated; failed attempt audited', async () => {
    const v = await api('POST', '/api/payments/verify', { token: tok, body: { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_bad', razorpay_signature: 'deadbeef' } });
    const lab = await labDoc(); const row = await d.collection('payments').findOne({ orderId: order.orderId });
    const audit = await d.collection('auditlogs').findOne({ entityType: 'Payment', entityId: order.orderId, 'meta.result': 'invalid_signature' });
    return { pass: v.status === 400 && lab.subscriptionPlan !== plan.planName && row.status === 'created' && !!audit, actual: `verify=${v.status}:${v.data.code} plan=${lab.subscriptionPlan} ledger=${row.status} audited=${!!audit}` };
  });
  await T('D-04', 'another lab cannot verify this lab\'s order (404)', async () => {
    const v = await api('POST', '/api/payments/verify', { token: W.B.token, body: { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_b', razorpay_signature: sign(order.orderId, 'pay_b') } });
    return { pass: v.status === 404 && (await labDoc()).subscriptionPlan !== plan.planName, actual: `labB verify=${v.status}` };
  });
  let firstEnd;
  await T('D-05', 'valid gateway signature activates the plan for one calendar month; ledger paid; audit', async () => {
    const v = await api('POST', '/api/payments/verify', { token: tok, body: { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_ok1', razorpay_signature: sign(order.orderId, 'pay_ok1') } });
    const lab = await labDoc(); const row = await d.collection('payments').findOne({ orderId: order.orderId });
    firstEnd = lab.subscriptionEndsAt;
    const expEnd = billing.addCycle(row.paidAt, 'monthly');
    const ok = v.status === 200 && v.data.applied === true && lab.subscriptionPlan === plan.planName && lab.subscriptionStatus === 'active'
      && Math.abs(new Date(lab.subscriptionEndsAt) - expEnd) < 5000 && row.status === 'paid' && row.paymentId === 'pay_ok1';
    return { pass: ok, actual: `verify=${v.status} applied=${v.data.applied} plan=${lab.subscriptionPlan} status=${lab.subscriptionStatus} ends=${new Date(lab.subscriptionEndsAt).toISOString()} ledger=${row.status}` };
  });
  await T('D-06', 'replaying the same verification is idempotent (no second extension); a different payment id for a paid order => 409', async () => {
    const v = await api('POST', '/api/payments/verify', { token: tok, body: { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_ok1', razorpay_signature: sign(order.orderId, 'pay_ok1') } });
    const v2 = await api('POST', '/api/payments/verify', { token: tok, body: { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_ok2', razorpay_signature: sign(order.orderId, 'pay_ok2') } });
    const lab = await labDoc();
    return { pass: v.status === 200 && v.data.applied === false && v2.status === 409 && String(lab.subscriptionEndsAt) === String(firstEnd),
      actual: `replay=${v.status} applied=${v.data.applied} otherPayment=${v2.status} endUnchanged=${String(lab.subscriptionEndsAt) === String(firstEnd)}` };
  });
  await T('D-07', 'renewing the same active plan extends from the current end date (no days lost)', async () => {
    const r = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: plan._id, billingCycle: 'monthly' } });
    const o = r.data.order;
    await api('POST', '/api/payments/verify', { token: tok, body: { razorpay_order_id: o.orderId, razorpay_payment_id: 'pay_ren', razorpay_signature: sign(o.orderId, 'pay_ren') } });
    const lab = await labDoc();
    const exp = billing.addCycle(firstEnd, 'monthly');
    return { pass: Math.abs(new Date(lab.subscriptionEndsAt) - exp) < 5000, actual: `end ${new Date(firstEnd).toISOString()} -> ${new Date(lab.subscriptionEndsAt).toISOString()} (expected ${exp.toISOString()})` };
  });
  await T('D-08', 'discount applied only while the offer is valid; the plan list shows the same payable amount', async () => {
    const a = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: disc._id, billingCycle: 'yearly' } });
    const b = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: expired._id, billingCycle: 'yearly' } });
    const list = await api('GET', '/api/subscription-plans');
    const shown = (list.data.plans || []).find((p) => p.planName === disc.planName);
    return { pass: a.data.order.amount === 800000 && b.data.order.amount === 1000000 && shown && shown.payable.yearly.amount === 800000,
      actual: `valid offer=${a.data.order?.amount} expired offer=${b.data.order?.amount} listed=${shown?.payable?.yearly?.amount}` };
  });
  await T('D-09', 'only lab administrators can pay: Technician, Receptionist and SuperAdmin get 403; invalid plan/cycle 400', async () => {
    const t = await api('POST', '/api/payments/create-order', { token: W.staff.techA, body: { planId: plan._id, billingCycle: 'monthly' } });
    const r = await api('POST', '/api/payments/create-order', { token: W.staff.recA, body: { planId: plan._id, billingCycle: 'monthly' } });
    const s = await api('POST', '/api/payments/create-order', { token: W.superToken, body: { planId: plan._id, billingCycle: 'monthly' } });
    const bp = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: '000000000000000000000000', billingCycle: 'monthly' } });
    const bc = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: plan._id, billingCycle: 'weekly' } });
    return { pass: t.status === 403 && r.status === 403 && s.status === 403 && bp.status === 400 && bc.status === 400, actual: `tech=${t.status} recep=${r.status} super=${s.status} badPlan=${bp.status} badCycle=${bc.status}` };
  });
  await T('D-10', 'payment history is per lab (BUG-021: no longer 400)', async () => {
    const mine = await api('GET', '/api/payments/history', { token: tok });
    const other = await api('GET', '/api/payments/history', { token: W.A.token });
    const leak = (other.data.payments || []).some((p) => p.orderId === order.orderId);
    return { pass: mine.status === 200 && (mine.data.payments || []).some((p) => p.orderId === order.orderId && p.status === 'paid') && other.status === 200 && !leak,
      actual: `own=${mine.status} rows=${(mine.data.payments || []).length} labA=${other.status} leak=${leak}` };
  });
  await T('D-11', 'webhook: bad signature 400; signed payment.captured applies an unpaid order once; replay not re-applied', async () => {
    const r = await api('POST', '/api/payments/create-order', { token: tok, body: { planId: plan._id, billingCycle: 'yearly' } });
    const o = r.data.order;
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_wh1', order_id: o.orderId, amount: o.amount } } } });
    const sig = crypto.createHmac('sha256', WH).update(body).digest('hex');
    const post = (s) => fetch(BASE + '/api/payments/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': s }, body }).then(async (x) => ({ status: x.status, data: await x.json() }));
    const bad = await post('00'); const ok = await post(sig); const again = await post(sig);
    const row = await d.collection('payments').findOne({ orderId: o.orderId });
    return { pass: bad.status === 400 && ok.status === 200 && ok.data.applied === true && again.data.applied === false && row.status === 'paid' && row.verifiedBy === 'webhook',
      actual: `bad=${bad.status} ok=${ok.status} applied=${ok.data.applied} replay applied=${again.data.applied} ledger=${row.status}/${row.verifiedBy}` };
  });
  await T('D-12', 'mock gateway is refused in production; placeholder Razorpay keys are treated as "not configured"', async () => {
    const saved = { ...process.env };
    const P = require(path.join(ROOT, 'routes', 'payments.js'))._test;
    process.env.NODE_ENV = 'production'; process.env.PAYMENT_PROVIDER = 'mock';
    const prodMock = P.providerConfig();
    process.env.PAYMENT_PROVIDER = ''; process.env.RAZORPAY_KEY_ID = 'rzp_test_YOUR_KEY_ID'; process.env.RAZORPAY_KEY_SECRET = 'YOUR_KEY_SECRET';
    const placeholder = P.providerConfig();
    Object.assign(process.env, saved);
    return { pass: prodMock === null && placeholder === null, actual: `prodMock=${JSON.stringify(prodMock)} placeholder=${JSON.stringify(placeholder)}` };
  });
  await T('D-13', 'calendar-safe billing periods: 31 Jan + 1 month = end of Feb; 29 Feb + 1 year = 28 Feb', async () => {
    const a = billing.addCycle(new Date(2027, 0, 31), 'monthly'); const b = billing.addCycle(new Date(2028, 1, 29), 'yearly'); const c = billing.addCycle(new Date(2027, 4, 15), 'monthly');
    const f = (x) => `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`;
    return { pass: f(a) === '2027-2-28' && f(b) === '2029-2-28' && f(c) === '2027-6-15', actual: `${f(a)} ${f(b)} ${f(c)}` };
  });
  await T('D-14', 'a plan created by the SuperAdmin with a new name can be purchased (Lab plan enum no longer blocks activation)', async () => {
    const lab = await labDoc();
    return { pass: lab.subscriptionPlan === plan.planName, actual: `lab.subscriptionPlan=${lab.subscriptionPlan}` };
  });

  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
