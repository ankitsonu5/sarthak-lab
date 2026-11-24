#!/usr/bin/env node
/**
 * Explicit, operator-initiated SuperAdmin bootstrap (Phase 2, BUG-016).
 *
 * Creates the FIRST SuperAdmin only. It never modifies an existing account and never resets passwords.
 *
 * Usage (run on the server, not via HTTP):
 *   BOOTSTRAP_SUPERADMIN_EMAIL=owner@example.com \
 *   BOOTSTRAP_SUPERADMIN_PASSWORD='<strong password, min 12 chars>' \
 *   BOOTSTRAP_SUPERADMIN_PHONE=<unique 10-15 digit phone> \
 *   node back-end/scripts/bootstrap-superadmin.js --confirm
 *
 * Requires MONGODB_URI. Refuses to run if any SuperAdmin already exists.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

async function main() {
  if (!process.argv.includes('--confirm')) {
    console.error('Refusing to run without --confirm');
    process.exit(2);
  }
  const uri = process.env.MONGODB_URI;
  const email = String(process.env.BOOTSTRAP_SUPERADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.BOOTSTRAP_SUPERADMIN_PASSWORD || '');
  const phone = String(process.env.BOOTSTRAP_SUPERADMIN_PHONE || '').trim();
  if (!uri) { console.error('MONGODB_URI is required'); process.exit(2); }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error('BOOTSTRAP_SUPERADMIN_EMAIL is invalid'); process.exit(2); }
  if (!/^\d{10,15}$/.test(phone)) { console.error('BOOTSTRAP_SUPERADMIN_PHONE must be 10-15 digits (User.phone is required and unique)'); process.exit(2); }
  if (password.length < 12) { console.error('BOOTSTRAP_SUPERADMIN_PASSWORD must be at least 12 characters'); process.exit(2); }

  await mongoose.connect(uri);
  try {
    const existingSuper = await User.countDocuments({ role: 'SuperAdmin' });
    if (existingSuper > 0) {
      console.error(`Refusing: ${existingSuper} SuperAdmin account(s) already exist. No changes made.`);
      process.exit(3);
    }
    if (await User.exists({ $or: [{ email }, { phone }] })) {
      console.error('Refusing: a user with this email or phone already exists. No changes made.');
      process.exit(3);
    }
    await new User({
      username: email.split('@')[0],
      email,
      password, // hashed by the User pre-save hook
      role: 'SuperAdmin',
      firstName: 'Super',
      lastName: 'Admin',
      phone,
      isActive: true
    }).save();
    console.log(`SuperAdmin created for ${email}. Store the password securely; it is not printed.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((e) => { console.error('Bootstrap failed:', e.message); process.exit(1); });
