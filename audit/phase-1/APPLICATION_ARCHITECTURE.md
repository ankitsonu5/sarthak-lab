# Application Architecture — Phase 1 Audit

Product: multi-tenant Pathology Lab SaaS ("Sarthak Lab" / "Lab Book Pathology"). Audit date: 2026-11-24. Repository: `e:\git\sarthak-lab`, branch `main` @ `da306ec`.

## 1. Runtime topology

```
Browser (Angular 20 SPA, :4201 dev)
   │  /api/*, /uploads/*  (Angular dev proxy → proxy.conf.json → :3000)
   ▼
Express 5 monolith  minimal-server.js  (:3000, PORT env)
   ├─ 28 routers from back-end/routes/*.js  (278 endpoints, see API_INVENTORY.md)
   ├─ static /uploads (public), static Angular dist (prod)
   ├─ Mongoose  ── MONGODB_URI (db from URI, e.g. "LAbBook")
   └─ raw MongoClient in routes/pathologyReports.js ── same cluster, HARDCODED db "hospital_management"
Email: nodemailer (per-user/lab SMTP from DB, plus hardcoded Gmail transporter in utils/mailer.js)
Payments: routes/payments.js expects `razorpay` package (not installed) — demo-mode fallback
WhatsApp: frontend wa.me deep links only. No SMS integration.
```

- **Development vs production.** `.env` currently sets `NODE_ENV=production` and points to a MongoDB Atlas database (`LAbBook`). Running `npm run dev` therefore runs against what looks like production data. `ensureDefaultUsers()` also **resets the SuperAdmin and Pathology passwords on every start** (`back-end/utils/ensure-default-users.js:46-52`).
- **Production frontend.** `environment.prod.ts` points to `http://103.181.200.73:3000/api` over plain HTTP. `angular.json` has no `fileReplacements`, so the prod environment file is not actually used (FE-003).

## 2. Backend layers

| Layer | Location | Notes |
|---|---|---|
| Entry / middleware | `minimal-server.js` | Request logger, CORS `*`, 10 MB JSON body, static, routers, SPA fallback |
| Auth | `back-end/middlewares/auth.js` (`authenticateToken`, `authorizeRoles`, `requirePermissions`) | JWT `{userId, role, labId}`, 24h, loads user and checks `isActive`. `back-end/middleware/auth.js` is a second, Postgres-era copy |
| Tenancy | `back-end/middleware/multiTenantMongo.js` | Checks lab approved and subscription valid, injects `req.labId`. **Mounted on only 2 routers** (`pathology-invoice`, `pathology-registration`, `minimal-server.js:167-168`); some routes in `patients.js` use it per route |
| Routes = controllers | `back-end/routes/*.js` | Business logic lives inline in routes (no service layer). Routes are large, e.g. `pathologyInvoice.js` is over 1,600 lines |
| Models | `back-end/models/*.js` (30) | Only 4 models have `labId`. See DATABASE_MODEL_INVENTORY.md |
| Utilities | `back-end/utils/` | mailer, secure (encrypt), ensure-default-users |
| Dead code | `config/postgres.js`, `database/postgres-schema.sql`, `routes/auth-postgres.js`, `routes/labs.js`, in-memory seeding in `config/database.js` | Leftovers from the Postgres / hospital (HMS) era |

## 3. Frontend structure

- Angular 20 NgModule app with lazy feature modules (`src/app/app-routing-module.ts`). There are 13 top-level lazy modules plus nested setup modules, about 97 components and about 36 services. See MODULE_INVENTORY.md.
- Guards: `AuthGuard` checks the token; `RoleGuard` / `RoleDashboardGuard` use `data.roles`; `SubscriptionGuard` redirects to `/pathology/my-subscription?reason=subscription_expired`.
- The token and user object are stored in `localStorage` (keys observed at runtime: `token`, `user`, `labSettings`, `appNotifications`).
- Report printing is done with HTML print windows (`window.print`). jsPDF/html2canvas are present, but the reports list offers no PDF download.
- Legacy hospital (HMS) modules are still present: appointments, OPD/IPD cash receipts, rooms, departments, Ayurveda departments (SHALYA, SHALAKYA, PANCHKARMA).

## 4. Multi-tenancy model (as built)

Shared database with a `labId` discriminator. **In practice isolation is enforced on only a small subset of the API.** About 210 endpoints touch lab data without filtering by `labId` (API_INVENTORY.md), and reports, test master, inventory, dashboard and service heads are global. Runtime tests confirmed cross-lab reads (BUG-007/008/009/010).

## 5. Subscription model

`Lab.subscriptionPlan` (`trial|basic|premium`), `subscriptionStatus`, `trialEndsAt` and `subscriptionEndsAt`, plus `Lab.hasValidSubscription()`. Labs are auto-approved with a 10-day trial at registration. Expiry is enforced only where the tenant middleware runs (BUG-020). The payment path is broken or bypassable (BUG-011/021).

## 6. Data flow — core lab workflow (verified at runtime)

```
Patient register (POST /api/patients/register, labId ✔)
  → Cash receipt / invoice (POST /api/pathology-invoice/create, labId ✔, PAID)
  → Sample registration (POST /api/pathology-registration/create, labId ✔)
  → Scheduled tests list
  → Result entry  (POST /api/pathology-reports → db hospital_management.reports, labId ✘, status "Completed")
  → Print (HTML window, "Electronically Verified" always)
```

## 7. Architecture risks (summary)

1. Authentication and tenancy are opt-in per route instead of default-deny.
2. Two data access paths (Mongoose and a raw MongoClient pointed at a different DB name).
3. Global counters and unique indexes instead of per-lab ones.
4. Secrets in the repository; production `.env` used for local development.
5. No service or validation layer; business logic and logging of PHI live inline in routes.
6. Legacy HMS code mixed with LIS code, which adds confusion and attack surface.
