/**
 * Seed a demo lab so lab users (Admin / Pathology) can use the app.
 *
 * Creates (or refreshes) an approved "Demo Lab" with an active Premium
 * subscription valid for 1 year, and links the default lab users to it.
 * Safe to run multiple times.
 *
 *   node scripts/seed-demo-lab.js
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Lab = require('../back-end/models/Lab');
const User = require('../back-end/models/User');

const DEMO_LAB = {
  labCode: 'DEMO001',
  labName: 'Sarthak Demo Lab',
  email: 'demo-lab@labbook.com',
  phone: '9999999999',
  address: 'Demo Street',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001'
};

const LAB_USER_EMAILS = [
  process.env.ADMIN_EMAIL || 'admin@labbook.com',
  process.env.PATHOLOGY_EMAIL || 'pathology@hospital.com'
];

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  const now = new Date();
  const oneYear = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

  const superAdmin = await User.findOne({ role: 'SuperAdmin' });

  const lab = await Lab.findOneAndUpdate(
    { labCode: DEMO_LAB.labCode },
    {
      $set: {
        ...DEMO_LAB,
        subscriptionPlan: 'premium',
        subscriptionStatus: 'active',
        subscriptionStartedAt: now,
        subscriptionEndsAt: oneYear,
        trialEndsAt: oneYear,
        approvalStatus: 'approved',
        approvedAt: now,
        approvedBy: superAdmin?._id
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  console.log(`✅ Lab ready: ${lab.labName} (${lab.labCode}) — premium, active until ${oneYear.toDateString()}`);

  for (const email of LAB_USER_EMAILS) {
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) { console.log(`⚠️  User not found: ${email}`); continue; }
    user.labId = lab._id;
    user.isActive = true;
    await user.save();
    console.log(`🔗 Linked ${user.email} (${user.role}) -> ${lab.labCode}`);
  }

  await mongoose.disconnect();
})().catch(async (err) => {
  console.error('❌ Seed failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
