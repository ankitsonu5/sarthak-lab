// Phase 2 (Stage B): default billing category heads for a newly approved laboratory.
// Category heads are now per-lab master data (tenant plugin). The cash-receipt screen expects these defaults and
// used to create them from the browser on first use, which only lab administrators may now do. Seeding them at
// approval time keeps the billing screen usable for every role. Mirrors
// src/app/setup/category-heads/services/category-head.service.ts ensureDefaultCategoryHeads().
const DEFAULT_CATEGORY_HEADS = [
  'PATHOLOGY', 'X-RAY', 'DIGITAL X-RAY', 'USG', 'CT SCAN', 'MRI', 'OPG', 'MAMMOGRAPHY',
  'ECG', 'EPS', 'EEG', 'CARDIOLOGY', 'OUTSOURCE LAB',
];

/** Idempotent: creates only the missing defaults, sequentially (no id races). Returns number created. */
async function ensureDefaultCategoryHeads(labId) {
  const { runAsLab } = require('../security/context');
  const CategoryHead = require('../models/CategoryHead');
  return runAsLab(labId, async () => {
    const existing = await CategoryHead.find({}).select('categoryName').lean();
    const have = new Set(existing.map((c) => String(c.categoryName || '').trim().toUpperCase()));
    let created = 0;
    for (const name of DEFAULT_CATEGORY_HEADS) {
      if (have.has(name)) continue;
      await new CategoryHead({ categoryName: name }).save();
      created++;
    }
    return created;
  }, 'default-category-heads');
}

module.exports = { DEFAULT_CATEGORY_HEADS, ensureDefaultCategoryHeads };
