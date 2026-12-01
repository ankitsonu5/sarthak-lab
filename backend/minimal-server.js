
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
// Environment: backend/.env is read first, then the repository-root .env (existing deployments keep
// their .env at the root). dotenv never overrides a variable that is already set.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
// Phase 2 (BUG-036): redact objects (request bodies, patient records) from console output
require('./security/logRedaction').install();

const path = require('path');
const fs = require('fs');

// Phase 2 (BUG-033): fail closed when mandatory security configuration is missing
const { assertSecurityConfig } = require('./security/config');
assertSecurityConfig();
const { sanitizeRequest } = require('./security/sanitize');
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
// Allow overriding port from .env (defaults to 3000 to match Angular proxy)
const PORT = Number(process.env.PORT) || 3000;

// Middleware
// Add request logging middleware FIRST
app.use((req, res, next) => {
  console.log(`📥 ${req.method} ${req.path} - ${new Date().toISOString()}`);
  next();
});

app.use(cors());
const BODY_LIMIT = process.env.BODY_LIMIT || '10mb';
// Stage D: keep the raw body of the payment webhook (its signature is computed over the exact bytes)
app.use(express.json({ limit: BODY_LIMIT, verify: (req, _res, buf) => { if ((req.originalUrl || '').startsWith('/api/payments/webhook')) req.rawBody = buf.toString('utf8'); } }));
app.use(express.urlencoded({ extended: true, limit: BODY_LIMIT }));
// Phase 2 (BUG-003): strip MongoDB operator keys from request bodies/params (NoSQL injection defence)
app.use(sanitizeRequest);

// Serve static files for uploads
// Phase 2 (BUG-034): uploaded files are private. No static serving: every request needs the media-session
// cookie (set at login) or a Bearer token, and the file must belong to a record of the caller's lab.
const { mediaGate } = require('./security/media');
app.use('/uploads', (req, res, next) => (req.method === 'GET' || req.method === 'HEAD') ? mediaGate(req, res) : res.status(405).end());

// Serve static files from Angular build (resolve best available dist path)
const candidateStaticRoots = [
  path.join(__dirname, 'dist', 'browser'),                        // frontend production build (frontend/angular.json outputPath)
  path.join(__dirname, '..', 'frontend', 'dist', 'browser'),
  path.join(__dirname, '..', 'dist', 'lab-management-system', 'browser'),
  path.join(__dirname, '..', 'dist', 'browser')
];
let staticRoot = null;
// Prefer STATIC_ROOT env if valid
if (process.env.STATIC_ROOT && fs.existsSync(path.join(process.env.STATIC_ROOT, 'index.html'))) {
  staticRoot = process.env.STATIC_ROOT;
}
// Otherwise pick first candidate that has index.html
if (!staticRoot) {
  staticRoot = candidateStaticRoots.find(p => fs.existsSync(path.join(p, 'index.html')));
}
if (!staticRoot) {
  // Fall back to first candidate to keep server running
  staticRoot = candidateStaticRoots[0];
  console.warn('⚠️ Could not find index.html in any candidate dist folder. Falling back to:', staticRoot);
} else {
  console.log('🗂️ Serving static Angular build from:', staticRoot);
}
app.use(express.static(staticRoot));

// Debug route to verify static root and file existence
app.get('/__static-check', (req, res, next) => {
  if (IS_PRODUCTION) return next(); // Phase 2: debug endpoint disabled in production
  const sampleChunk = 'chunk-RQB2JUQQ.js';
  const exists = fs.existsSync(path.join(staticRoot, sampleChunk));
  res.json({ staticRoot, sampleChunk, exists, indexExists: fs.existsSync(path.join(staticRoot, 'index.html')) });
});
// Explicit handler for Angular chunk files (in case any middleware interferes)
app.get(/^\/chunk-[A-Za-z0-9]+\.js(\.map)?$/, (req, res) => {
  const requested = req.path.replace(/^\//, '');
  const filePath = path.join(staticRoot, requested);
  console.log(`📦 Serving chunk: ${filePath}`);
  res.sendFile(filePath, (err) => {
    if (err) {
      console.warn(`❓ Could not serve chunk ${requested}:`, err?.code || err?.message);
      res.status(404).send('Not Found');
    }
  });
});


// Connect to MongoDB with retry logic
const connectDB = require('./config/database');
connectDB();

// Models will be imported through routes

// Ensure default critical users
const { ensureDefaultUsers } = require('./utils/ensure-default-users');
// One-time migration: ensure username is NOT unique (drop if exists)
(async () => {
  try {
    const coll = mongoose.connection?.db?.collection('users');
    if (coll) {
      const idx = await coll.indexes();
      const userNameIdx = idx.find(i => i.key && i.key.username && i.unique);
      if (userNameIdx) {
        try { await coll.dropIndex(userNameIdx.name); console.log('🧹 Dropped unique index on users.username'); } catch {}
      }
    }
  } catch (e) { console.warn('Index cleanup skipped:', e?.message); }
})();

ensureDefaultUsers();

// Import routes
const authRoutes = require('./routes/auth');
const doctorRoutes = require('./routes/doctors');
const departmentRoutes = require('./routes/departments');
const patientRoutes = require('./routes/patients');
const appointmentRoutes = require('./routes/appointments');
const prescriptionRoutes = require('./routes/prescriptions');
const reportRoutes = require('./routes/reports');
const roomRoutes = require('./routes/rooms');
const pathologyRoutes = require('./routes/pathology');
const pathologyBookingRoutes = require('./routes/pathologyBooking');
const pathologyInvoiceRoutes = require('./routes/pathologyInvoice');
const pathologyRegistrationRoutes = require('./routes/pathologyRegistration');
const pathologyMasterRoutes = require('./routes/pathologyMaster');
const pathologyReportsRoutes = require('./routes/pathologyReports');
const serviceHeadRoutes = require('./routes/serviceHeads');
const categoryHeadRoutes = require('./routes/categoryHeads');
const dashboardRoutes = require('./routes/dashboard');
const prefixRoutes = require('./routes/prefixes');
const inventoryRoutes = require('./routes/inventory');
const auditLogRoutes = require('./routes/auditLogs');

const selfRegistrationRoutes = require('./routes/selfRegistration');

// Multi-Tenant SaaS Routes
const labManagementRoutes = require('./routes/labManagement');
const subscriptionPlansRoutes = require('./routes/subscriptionPlans');

// 🏢 Multi-Tenant Middleware
const { authenticateToken } = require('./middlewares/auth');
const { multiTenantMiddleware } = require('./middleware/multiTenantMongo');


// Phase 2 Stage B: global default-deny API gate. Authenticates every /api request except the explicit
// public allowlist, enforces lab approval/subscription, SuperAdmin clinical-data restriction, module
// gating and role rules, and establishes the tenant security context (backend/security/policy.js).
const { authGate } = require('./security/authGate');
app.use('/api', authGate);

// Routes
// API health check route
app.get('/api/health', (req, res) => {
  res.json({ message: 'Lab Management System API is running!' });
});

// Test route
app.get('/test', (req, res, next) => {
  if (IS_PRODUCTION) return next(); // Phase 2: debug endpoint disabled in production
  console.log('🧪 Test route accessed');
  res.json({
    message: 'Test successful!',
    timestamp: new Date().toISOString(),
    env: {
      JWT_SECRET: process.env.JWT_SECRET ? 'SET' : 'NOT SET',
      MONGODB_URI: process.env.MONGODB_URI ? 'SET' : 'NOT SET'
    }
  });
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/doctor-room-directory', require('./routes/doctor-room-directory'));
app.use('/api/departments', departmentRoutes);
app.use('/api/patients', patientRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/prescriptions', prescriptionRoutes);

app.use('/api/audit-logs', auditLogRoutes);

app.use('/api/reports', reportRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/pathology', pathologyRoutes);
app.use('/api/pathology-booking', pathologyBookingRoutes);
// 🏢 Multi-Tenant Protected Routes
app.use('/api/pathology-invoice', authenticateToken, multiTenantMiddleware, pathologyInvoiceRoutes);
app.use('/api/pathology-registration', authenticateToken, multiTenantMiddleware, pathologyRegistrationRoutes);
app.use('/api/pathology-master', pathologyMasterRoutes);
app.use('/api/pathology-reports', pathologyReportsRoutes);
app.use('/api/service-heads', serviceHeadRoutes);
app.use('/api/inventory', inventoryRoutes);

app.use('/api/prefixes', prefixRoutes);
app.use('/api/category-heads', categoryHeadRoutes);
app.use('/api/dashboard', dashboardRoutes);

app.use('/api/settings', require('./routes/smtp-settings'));
app.use('/api/settings', require('./routes/lab-settings'));
app.use('/api/self-registration', selfRegistrationRoutes);

app.use('/api/counter-management', require('./routes/counter-management'));

// Multi-Tenant SaaS Routes
app.use('/api/lab-management', labManagementRoutes);
app.use('/api/subscription-plans', subscriptionPlansRoutes);
app.use('/api/payments', require('./routes/payments'));

// All patient routes are handled by /api/patients routes

// Serve Angular app for root (after API/static routes)
app.get('/', (req, res) => res.sendFile(path.join(staticRoot, 'index.html')));

// SPA fallback: serve index.html only for real HTML navigations (not assets)
app.use((req,res,next)=>{
  const path=require('path');
  if(req.method!=='GET') return next();
  if(req.path.startsWith('/api/')||req.path.startsWith('/uploads/')||
     req.path.startsWith('/assets/')||req.path==='/favicon.ico') return next();
  if(req.path.includes('.')) return next();
  if(!((req.headers.accept||'').includes('text/html'))) return next();
  console.log(`🔄 SPA fallback -> ${req.path}`);
  res.sendFile(path.join(staticRoot,'index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
  if (require('./security/upload').handleUploadError(err, res)) return;
  if (err && err.name === 'TenantAccessError') {
    return res.status(err.status || 403).json({ success: false, code: err.code, message: err.message });
  }
  console.error('Unhandled error:', err && err.message);
  res.status(500).json({ success: false, message: 'Internal server error' });
});

// Phase 2: unknown /api routes return JSON 404 instead of falling through to HTML
app.use('/api', (req, res) => res.status(404).json({ success: false, message: 'Not found' }));

// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Minimal server running on port ${PORT}`);
  console.log(`🌐 API URL: http://localhost:${PORT}`);
  console.log(`🔑 JWT_SECRET: ${process.env.JWT_SECRET ? 'LOADED' : 'NOT LOADED'}`);
  console.log(`🗃️ MongoDB: ${process.env.MONGODB_URI ? 'SET' : 'NOT SET'}`);
  console.log(`🔗 Server listening on all interfaces (0.0.0.0:${PORT})`);
});

server.on('error', (err) => {
  console.error('❌ Server error:', err);
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ Port ${PORT} is already in use!`);
  }
});

module.exports = app;
