const mongoose = require('mongoose');

const categoryHeadSchema = new mongoose.Schema({
  categoryId: {
    type: String,
    unique: true,
    sparse: true
  },
  categoryName: {
    type: String,
    required: true,
    trim: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Auto-generate categoryId before saving - Sequential ID without year-wise counter
categoryHeadSchema.pre('save', async function(next) {
  // Generate categoryId only for new documents
  if (this.isNew && !this.categoryId) {
    try {
      // Find the highest existing categoryId (no year-wise counter for setup/master data)
      const lastCategory = await this.constructor.findOne(
        { categoryId: { $regex: /^CAT\d{5}$/ } },
        { categoryId: 1 }
      ).sort({ categoryId: -1 });

      let nextNumber = 1;
      if (lastCategory && lastCategory.categoryId) {
        // Extract number from CAT00001 format
        const lastNumber = parseInt(lastCategory.categoryId.substring(3));
        nextNumber = lastNumber + 1;
      }

      // Generate new categoryId with CAT prefix and 5-digit number
      this.categoryId = `CAT${nextNumber.toString().padStart(5, '0')}`;
      console.log(`✅ Generated category ID: ${this.categoryId}`);
    } catch (error) {
      console.error('Error generating categoryId:', error);
      return next(error);
    }
  }
  next();
});

// Update updatedAt on save
categoryHeadSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

// Static method to find all categories
categoryHeadSchema.statics.findAll = function() {
  return this.find({}).sort({ createdAt: -1 });
};

// Phase 2 (BUG-050): used by GET /api/category-heads/category/:categoryType but never defined (500 at baseline).
// Matches the legacy `category` type (present on older documents / sent by the UI) or the category name.
// Exact, case-insensitive match on a bounded string; tenant-scoped by the plugin.
categoryHeadSchema.statics.findByCategory = function (categoryType) {
  const t = String(categoryType || '').trim().toUpperCase().slice(0, 50);
  if (!t) return this.find({ _id: null });
  return this.find({ $or: [{ category: t }, { categoryName: t }] }).sort({ categoryName: 1 });
};

// Phase 2 Stage B: tenant isolation (labId filter on every query/aggregate/write; per-lab unique indexes)
categoryHeadSchema.plugin(require('../security/tenantPlugin').tenantPlugin, { mode: 'tenant' });

module.exports = mongoose.model('CategoryHead', categoryHeadSchema);
