const User = require('../models/User');

// Phase 2 (BUG-016, BUG-045): startup is READ-ONLY with respect to user accounts.
//
// Previous behaviour (removed): on every server start this function created SuperAdmin/Pathology/Admin
// accounts with default passwords (e.g. "SuperAdmin@123", "pathology123", "admin123") and RESET the
// password of existing SuperAdmin/Pathology accounts to those values. That silently replaced real
// passwords on production restarts and seeded a lab-less "Pathology" user.
//
// New behaviour: never create, modify, activate or reset any user at startup. If no SuperAdmin exists,
// print an instruction to run the explicit, operator-initiated bootstrap script:
//     node back-end/scripts/bootstrap-superadmin.js
async function ensureDefaultUsers() {
  try {
    const count = await User.countDocuments({ role: 'SuperAdmin' });
    if (count === 0) {
      console.warn('⚠️  No SuperAdmin account exists. Run the explicit bootstrap: node back-end/scripts/bootstrap-superadmin.js');
    }
  } catch (err) {
    console.error('❌ Default user check failed:', err.message);
  }
}

module.exports = { ensureDefaultUsers };
