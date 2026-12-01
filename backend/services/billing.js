// Phase 2, Stage D — subscription pricing and period calculation (single source of truth for UI and charge).

/** Discount applies only while the offer is valid (no end date, or end date not passed) and is 0 < d < 100. */
function activeDiscount(plan, now = new Date()) {
  const d = Number(plan?.discountPercent || 0);
  if (!(d > 0 && d < 100)) return 0;
  if (plan.offerValidTill && new Date(plan.offerValidTill) < now) return 0;
  return d;
}

/** Amounts in paise (integers). Plan prices are stored in rupees. */
function planPrice(plan, cycle, now = new Date()) {
  const rupees = cycle === 'yearly' ? Number(plan?.priceYearly || 0) : Number(plan?.priceMonthly || 0);
  const listAmount = Math.round(rupees * 100);
  const discountPercent = activeDiscount(plan, now);
  const amount = Math.round((listAmount * (100 - discountPercent)) / 100);
  return { listAmount, discountPercent, amount, currency: 'INR' };
}

/** Calendar-safe: 31 Jan + 1 month = 28/29 Feb (not 3 Mar). */
function addCycle(from, cycle) {
  const d = new Date(from);
  const day = d.getDate();
  if (cycle === 'yearly') d.setFullYear(d.getFullYear() + 1, d.getMonth(), 1);
  else d.setMonth(d.getMonth() + 1, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d;
}

/**
 * Period granted by a payment. Renewing the SAME plan while it is still active extends from its end date
 * (no days lost). Buying a different plan starts it now (no proration — owner decision pending).
 */
function nextPeriod(lab, planName, cycle, now = new Date()) {
  const activeSame = lab && lab.subscriptionStatus === 'active' && lab.subscriptionPlan === planName
    && lab.subscriptionEndsAt && new Date(lab.subscriptionEndsAt) > now;
  const start = activeSame ? new Date(lab.subscriptionEndsAt) : now;
  return { start, end: addCycle(start, cycle), extended: !!activeSame };
}

module.exports = { activeDiscount, planPrice, addCycle, nextPeriod };
