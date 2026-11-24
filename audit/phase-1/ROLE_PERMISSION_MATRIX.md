# Phase 1: Role and Permission Matrix (static)

Scope: `back-end/models/User.js`, `back-end/models/Lab.js`, `back-end/routes/*.js`, `back-end/middleware/*`, `back-end/middlewares/auth.js`, `back-end/utils/ensure-default-users.js`, `minimal-server.js`, `src/app/app-routing-module.ts`, the feature `*-routing.module.ts` files, `src/app/core/guards/*.ts`, `src/app/core/sidebar/sidebar.ts` and `src/app/core/services/auth.ts`.
Method: read-only static review. Nothing was executed. Every claim has a file:line citation.

---

## 1. Roles found

| Role | Where defined or used | Built-in permission set (`User.js` `assignRolePermissions`) | Lab-scoped? |
|---|---|---|---|
| **SuperAdmin** | `User.js:141-143`; seeded `utils/ensure-default-users.js:9-16` | `all` | No (`labId` null) |
| **Admin** (legacy "hospital admin") | `User.js:150-153`; seeded with no lab `ensure-default-users.js:58-72` | manage_users, manage_doctors, manage_patients, manage_appointments, manage_reports, manage_prescriptions, view_all_data, manage_system. **Hard-coded bypass**: `hasPermission` returns true (`User.js:208,219`) | Ambiguous: it can be lab-scoped (created by a LabAdmin, `routes/auth.js:55,129`) but the code treats it as global (RBAC-003) |
| **LabAdmin** | `User.js:144-149`; created at lab registration `routes/labManagement.js:127` | Admin set plus all pathology permissions (15) | Yes |
| **Pathology** | `User.js:170-173`; seeded with **no lab** `ensure-default-users.js:18-26` | manage_pathology, view_lab_tests, create_lab_reports, manage_lab_results, view_patients, manage_test_categories, generate_lab_invoices | Yes (intended) |
| **Technician** | `User.js:154-157` | view_patients, manage_pathology, view_lab_tests, create_lab_reports, manage_lab_results, generate_lab_invoices | Yes |
| **Receptionist** | `User.js:162-165` | view_patients, manage_patients, manage_appointments, view_lab_tests, generate_lab_invoices | Yes |
| **Doctor** | `User.js:158-161` | view_patients, view_appointments, create_prescriptions, create_reports, view_medical_history, update_appointments | Yes |
| **Pharmacy** | `User.js:174-176`; FE redirect `role-dashboard.guard.ts:49-51` (there is no `/pharmacy` route in `app-routing-module.ts`) | view_patients, manage_prescriptions, generate_lab_invoices | Yes |
| **Patient** | `User.js:166-169`; `middlewares/auth.js:79-92` | view_own_* , update_own_profile | Yes |
| **Custom roles** (any string) | `User.role` has no enum (`User.js:28-33`); definitions in `Lab.customRoles[]` (`Lab.js:147-154`), CRUD in `routes/lab-settings.js:146-300` | **None.** `assignRolePermissions` returns `[]` for unknown roles (`User.js:178`) and pre-save overwrites `permissions` (`User.js:184-186`) | Yes |
| *(Postgres-only, dead)* | `database/postgres-schema.sql:84` allows SuperAdmin, LabAdmin, Technician, Doctor, Receptionist | n/a | n/a |

### 1.1 Custom-role permission model
- **Storage:** A custom role is a sub-document on the Lab: `{name, label, description, permissions[String], isActive}` (`Lab.js:147-154`). `permissions` holds arbitrary unvalidated strings (`routes/lab-settings.js:213`).
- **Assignment:** A user's role is a free-text string set at creation (`routes/auth.js:125`, `:313`). The user's `permissions` array is always recomputed from the built-in map (`User.js:184-186`), so a custom role gets `[]`. `Lab.customRoles[].permissions` is **never read** by any backend code; it is referenced only in `models/Lab.js` and `routes/lab-settings.js`.
- **Route-level access for custom roles:** This is `User.allowedRoutes[]` (`User.js:54`), set by LabAdmin/Admin through `PATCH /api/auth/users/:id/routes` (`routes/auth.js:952-976`). It is used **only to hide sidebar items** (`sidebar.ts:332-366`). No Angular guard reads it, and `allowedRoutes` appears in no guard file. No backend code reads it either; outside `routes/auth.js` it appears only in seed scripts and `labManagement.js:132`.
- **Result:** Custom-role permissions are cosmetic. Any custom-role user with a valid token can call every API whose only check is authentication, plus every unauthenticated API (section 3).

### 1.2 Disabled-user handling
| Check point | Behaviour | Evidence |
|---|---|---|
| Login | `isActive=false` is rejected with 401 | `routes/auth.js:410-413` |
| Per request, `middlewares/auth.js` `authenticateToken` (used by patients, appointments, doctors, departments, inventory, labManagement, counter-management, payments, subscriptionPlans, auditLogs, reports, prescriptions, pathologyBooking, and the invoice/registration mounts) | Loads the user from the DB and rejects if missing or inactive | `middlewares/auth.js:17-20`; mount `minimal-server.js:128,167-168` |
| Per request, local `authenticateToken` inside `routes/auth.js` (all `/api/auth/*` admin endpoints) | **JWT verify only.** No DB lookup and no `isActive` check; `req.user` is the token payload (role taken from the token) | `routes/auth.js:608-623` |
| Per request, `requireAuth` in `lab-settings.js` and `smtp-settings.js` | JWT verify only. Handlers re-load the user but do not check `isActive` | `routes/lab-settings.js:8-16`, `:146-150`; `routes/smtp-settings.js:8` |
| Unauthenticated routers | No check at all | section 3 |
| Lab deactivated or unapproved | Checked only where `multiTenantMiddleware` is applied (`multiTenantMongo.js:49-66`), which is patients (subset), invoice, registration and `pathologyBooking /patients/search` | `minimal-server.js:167-168`; `routes/patients.js:124,260,396,604,651,688` |
| Who can deactivate a user | **SuperAdmin only** (`routes/auth.js:984,1003`). A LabAdmin cannot disable their own staff; they can only edit `allowedRoutes` | `routes/auth.js:952-976` |
| Startup | `ensureDefaultUsers()` **re-activates** the SuperAdmin and Pathology defaults and **resets their passwords** on every boot | `utils/ensure-default-users.js:46-52`; called at `minimal-server.js:97` |

### 1.3 JWT configuration
- Expiry is `process.env.JWT_EXPIRES_IN || '24h'` (`routes/auth.js:475,184`). `.env` sets `JWT_EXPIRES_IN=24h` (`.env:6`). There is no refresh token and no revocation list.
- The token payload is `{userId, role, labId}` (`routes/auth.js:478-482`). The role in the token stays authoritative for `/api/auth/*`, `lab-settings` and `smtp-settings` until expiry (RBAC-007).
- Hard-coded fallback secret `'hospital_management_secret_key_2025_secure_token'` at `routes/auth.js:183,474,617,637`, `middlewares/auth.js:14`, `routes/lab-settings.js:12`. A different fallback, `'your-secret-key-change-in-production'`, appears in dead `middleware/auth.js:4`.
- `.env` (containing `JWT_SECRET`, `MONGODB_URI`, `SUPERADMIN_PASSWORD`, `ADMIN_PASSWORD`; keys at lines 3, 5, 11, 16) is **tracked in git** (`git ls-files .env` returns it; `git check-ignore` says it is not ignored). Values were not read into this report.
- The frontend stores the token in `localStorage`, and `AuthGuard` only checks that it is present. Expiry is not decoded (`auth.guard.ts:19-34`).

---

## 2. Frontend route guard map

Source: `src/app/app-routing-module.ts`, the feature routing modules, `role-dashboard.guard.ts`, `role.guard.ts`, `auth.ts`. Every protected route also has `AuthGuard` (`app-routing-module.ts:24`), which checks only that `localStorage` has `token` and `user` (`auth.guard.ts:19-34`).

Abbreviations: SA = SuperAdmin, Adm = Admin, LA = LabAdmin, Path = Pathology, Tech = Technician, Rec = Receptionist, Doc = Doctor, Phar = Pharmacy, Pat = Patient, Cust = custom role.
**Y** = allowed, **N** = blocked, **P** = depends on a permission (Admin/SA bypass through `auth.ts:242,279`).

| Frontend route | Guard source | SA | Adm | LA | Path | Tech | Rec | Doc | Phar | Pat | Cust |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `/dashboard` (redirect) | `role-dashboard.guard.ts:37-53` | → /super-admin | → /dashboard/admin | → pathology | → pathology | → pathology | → pathology | → pathology | → /pharmacy (no route; 404) | stays | stays |
| `/dashboard/admin` | `app-routing-module.ts:35-38`, guard `:65` | N | Y | N | N | N | N | N | N | N | N |
| `/dashboard/pathology` | `:41-44`, guard `:57-63` | N | N | Y | Y | Y | Y | Y | N | N | N |
| `/appointments` | `:50-54` (SubscriptionGuard only) | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| `/appointments/new` | `appointments-routing.module.ts:13-16` | Y | Y | Y | N | N | Y | Y | N | N | N |
| `/appointments/:id/edit` | `appointments-routing.module.ts:19-22` | Y | Y | Y | N | N | Y | Y | N | N | N |
| `/billing` | `:55-59` | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| `/billing/:id` | `billing-routing.module.ts:15-18` | Y | Y | Y | N | N | Y | N | N | N | N |
| `/reception/*` (patient registration and search) | `:60-64` | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| `/setup/*` (doctors, category heads, prefixes, test master, reference ranges, counters) | `:65-70` roles [Admin, LabAdmin] | **N** | Y | Y | N | N | N | N | N | N | N |
| `/lab-setup/*` | `:72-77` roles [Admin, LabAdmin] | N | Y | Y | N | N | N | N | N | N | N |
| `/cash-receipt/*` (receive cash, edit record, edit history) | `:78-83` | Y | Y | Y | Y | **N** | Y | N | N | N | N |
| `/pathology/*` and `/pathology-module/*` (registration, report generation, all reports, scheduled tests, my-subscription) | `:84-95` | **N** | Y | Y | Y | Y | Y | **N** | N | N | **N** |
| `/reporting/*` (daily cash report and summary) | `:96-100` | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| `/inventory/*` | `:101-105`; `inventory-routing.module.ts:9-10` | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| `/profile` | `:106-109` | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y |
| `/roles/*` (user list, add user, permissions, edit-history center) | `:110-115` | Y | Y | Y | N | N | N | N | N | N | N |
| `/super-admin/*` | `:116-121`; `super-admin-routing.module.ts:17-51` | Y | N | N | N | N | N | N | N | N | N |

**Sidebar visibility** (`src/app/core/sidebar/sidebar.ts`):
- SA gets a separate menu (labs, subscriptions, plans, users, roles) at `:194-231`.
- Everyone else gets the full lab menu `:234-318`. Non-owners have only `/setup` and `/lab-setup` links stripped (`:369-375`).
- The "User Management" section is added only for LabAdmin/Admin (`:322-330`).
- `allowedRoutes` trims items only when it is non-empty. If it is empty, the **full** menu shows (`:334-337`).
- Mismatch: Technician, Doctor and custom roles see "Receive Cash" / "Invoices" / "Tests / Lab Reports" links that `RoleGuard` then rejects with `/unauthorized`. The menu also shows `/inventory` and `/reporting` to every role, with no role guard.

---

## 3. Backend capability matrix

**Auth column:** `none` = no authentication; `JWT` = token verify only; `JWT+DB` = `middlewares/auth.js` (checks user is active); `+T` = `multiTenantMiddleware` (lab approval, subscription, `req.labId`).
**Role check:** the role or permission enforced in code. "any" means any authenticated user, including custom roles and Patient.

| Capability | Endpoint(s) | Auth | Backend role check | Lab-scoped? | FE allowed roles | Mismatch |
|---|---|---|---|---|---|---|
| Register patient | `POST /api/patients/register` `routes/patients.js:124` | JWT+DB+T | any | yes (`:174`) | all (`/reception`) | FE and BE both open to all roles |
| List/get patient | `patients.js:260,604` | JWT+DB+T | any | yes (`:281-283`, `:609-612`) | all | none |
| **Update patient** | `PUT /api/patients/:id` `patients.js:446` | **none** | none | **no** (`findById` `:452`, `findByIdAndUpdate` `:519`) | FE requires login | **Unauthenticated cross-tenant write** |
| **Delete patient** | `DELETE /api/patients/:id` `patients.js:745` | **none** | none | **no** (`:751,791`) | FE requires login | **Unauthenticated hard delete** |
| Patient daily/yearly counts | `patients.js:59,93` | none | none | no | - | info leak |
| Create invoice / cash receipt | `POST /api/pathology-invoice/create` `pathologyInvoice.js:269` | JWT+DB+T (mount `minimal-server.js:167`) | any | yes (`:571`) | SA, Adm, LA, Path, Rec | Tech, Doc and custom roles are blocked in FE but allowed by BE |
| Get invoice by receipt | `pathologyInvoice.js:652-657` | JWT+DB+T | any | **no** (`findOne({receiptNumber})` `:657`) | as above | cross-lab IDOR |
| Edit invoice | `PUT /api/pathology-invoice/:id` `:1012`, `findById` `:1057` | JWT+DB+T | any | no ownership check | as above | cross-lab write by id |
| Delete receipt | `DELETE /api/pathology-invoice/receipt/:n` `:1339` | JWT+DB+T | **none** | partial | FE edit-record page | any lab user can delete financial records |
| Invoice admin backfills | `pathologyInvoice.js:63,108` | JWT+DB+T | none | no | none | maintenance endpoints exposed to every user |
| Pathology registration CRUD | `/api/pathology-registration/*` (mount `minimal-server.js:168`); delete `pathologyRegistration.js:981` | JWT+DB+T | none | list yes (`:725`); receipt lookup no (`:392`) | Path, Adm, LA, Tech, Rec | Doc and custom roles allowed by BE |
| **Pathology report create/edit/delete (clinical results)** | `/api/pathology-reports` `pathologyReports.js:295,1378,1538` | **none** | **none** | **no** | Path, Adm, LA, Tech, Rec | **Fully unauthenticated read/write/delete of PHI and results** |
| **Test master / categories / units / sample types** | `/api/pathology-master/*` `pathologyMaster.js:81,238,370,428,617,695,927` | **none** | none | no (no labId on model) | Adm, LA (`/setup`) | FE admin-only, BE open to everyone |
| Category heads / service heads (price list) | `categoryHeads.js:65,107,159`; `serviceHeads.js:186,241,290,355` | **none** | none | no | Adm, LA | price list editable without login |
| Prefixes, rooms, doctor-room directory | `prefixes.js:48-89`; `rooms.js:84-179`; `doctor-room-directory.js:110-252` | **none** | none | no | Adm, LA | open writes |
| Doctors: list/public | `doctors.js:99,146` | none | none | no | - | - |
| Doctors: create | `doctors.js:285` | JWT+DB | **any** | no | Adm, LA | Tech, Rec and custom roles can create doctors |
| Doctors: update/delete/toggle | `doctors.js:360,440,466` | JWT+DB | `authorizeRoles('Admin')` | no | Adm, LA | **LabAdmin and SuperAdmin get 403** even though FE shows them the screen |
| Departments | `departments.js:7,21,70` (open); `:90-265` (JWT+DB) | mixed | none | no | Adm, LA | `/migrate-department-ids` and `/test-create` are unauthenticated writes |
| Appointments | `appointments.js:121 book-opd`, `:483 list` (open); `:798` POST `requirePermissions` | mixed | partial | no | all / P | OPD booking and list are unauthenticated |
| OPD/cash reports | `reports.js:14-818` (e.g. `daily-cash` `:552`) | **none** | none | no | all (`/reporting`) | financial reports public |
| Dashboard stats | `dashboard.js:9-402` | **none** | none | no | dashboards | public, aggregated across all labs |
| Inventory | `inventory.js:10-198` | JWT+DB | any | no | all | - |
| Counter reset/sync/rebuild | `counter-management.js:76,115,141,194` | JWT+DB | **any** | global counters | Adm, LA (`/setup/counters`) | any user (custom role, Patient) can reset global receipt/UHID counters |
| Audit logs | `auditLogs.js:7-50` | JWT+DB | any | no | `/roles/edit-history` (SA, Adm, LA) | any user can read all labs' audit logs |
| Create user (direct) | `POST /api/auth/register` `auth.js:32` | JWT | SA, LabAdmin, Admin (`:39-44`); LabAdmin cannot create SA/LA (`:54-60`) | sets labId (`:129`) | SA, Adm, LA | **LabAdmin can create `Admin`**, which escalates (RBAC-003) |
| Invite user | `auth.js:209` | JWT | same (`:216-240`) | yes | SA, Adm, LA | same |
| List users | `GET /api/auth/users` `auth.js:829-850` (duplicate `:1053`) | JWT | SA/Admin: **all labs** (`:836-839`); LabAdmin: own lab (`:841-843`) | partial | SA, Adm, LA | Admin sees every tenant's users |
| **List users (open)** | `GET /api/auth/users-open` `auth.js:854,1065` | **none** | none | no | not needed | **public PII dump** (email, phone, role) |
| Update user / role / password | `PUT /api/auth/users/:id` `auth.js:865-868` | JWT | SA only | n/a | SA (super-admin users); `/roles/permissions/:id` for LA | LabAdmin can change only `allowedRoutes` (`auth.js:952-976`), but the FE roles page offers more (`roles.service.ts:61-71`) |
| Activate/deactivate/delete user | `auth.js:982,1001,1018` | JWT | SA only | n/a | SA | LabAdmin cannot disable staff |
| Custom roles CRUD | `lab-settings.js:146,170,233,274` | JWT | LabAdmin, Admin (`:176,239`) | yes | SA, Adm, LA (`/roles`) | the permissions stored are never enforced |
| Lab settings write | `POST /api/settings/me/lab` `lab-settings.js:31-37` | JWT | LabAdmin, Admin, **Pathology** | per user | Adm, LA (`/lab-setup`) | BE also allows Pathology; settings are stored on the user, not the lab |
| SMTP settings | `smtp-settings.js:20-23` | JWT | SA | n/a | - | - |
| Lab approve/reject/extend/upgrade/notify | `labManagement.js:214-936` | JWT+DB | SA (`:218,346,405,...`) | n/a | SA | none |
| Lab self-registration | `labManagement.js:16` | none | public by design | - | public | - |
| Subscription plans CRUD/seed | `subscriptionPlans.js:61-170` | JWT+DB | SA (`:63,103,139,166`) | n/a | SA | none |
| Payments (Razorpay) | `payments.js:32,116,204` | JWT+DB | any | lab via user | LA (my-subscription) | - |
| Emergency admin reset | `POST /api/auth/reset-admin-password` `auth.js:765-770` | **none** | key `ADMIN_RESET_KEY` **or literal `'EMERGENCY_RESET_2024'`** | n/a | - | backdoor |
| Change password | `auth.js:627-636` | JWT (inline) | self | - | all | no `isActive` check |
| Self-registration (patients) | `selfRegistration.js:43-266` | none | public by design; `GET /recent` lists submissions `:229,252,266` | by code | public | recent submissions readable publicly |

---

## 4. Findings

### RBAC-001: Clinical results API (`/api/pathology-reports`) has no authentication or tenant scoping
- **Severity:** P0
- **Expected:** JWT+DB auth, tenant middleware, and role checks (create/edit: Technician/Pathology; verify/release: Pathologist/LabAdmin; delete: none or LabAdmin with audit).
- **Actual:** The router defines no middleware (`routes/pathologyReports.js:1-4`) and is mounted bare (`minimal-server.js:170`). POST `:295`, GET `:634,1201`, PUT `:1378` and DELETE `:1538` (hard delete `:1597-1599`) are open to anonymous callers, and queries never filter by lab.
- **Evidence:** as cited.
- **Recommended fix:** Mount with `authenticateToken, multiTenantMiddleware`. Add `labId` to documents and filters. Add role checks.
- **Status:** STATIC

### RBAC-002: Many tenant APIs are mounted with no authentication at all
- **Severity:** P0
- **Expected:** All non-public APIs require authentication.
- **Actual:** These routers have no auth middleware: `pathologyMaster.js` (all 21 routes), `categoryHeads.js`, `serviceHeads.js`, `prefixes.js`, `rooms.js`, `doctor-room-directory.js`, `dashboard.js`, `pathology.js` (mounts at `minimal-server.js:154,163-175`). The same holds for routes declared before `router.use(authenticateToken)`: `appointments.js:12-483` (`router.use` at `:585`), `reports.js:14-818` (`:878`), `departments.js:7-70` (`:87`) and `doctors.js:48-208` (`:218`). Patient update/delete are open too (`patients.js:446,745`), as is most of `pathologyBooking.js` (`:62-595`). Anonymous callers can change prices, edit or delete patients, and read daily cash.
- **Recommended fix:** Apply `authenticateToken` (DB-backed) globally under `/api`, with an explicit allow-list for public endpoints (login, lab register, self-registration, public plans).
- **Status:** STATIC

### RBAC-003: "Admin" role is treated as global, and a LabAdmin can create Admins (cross-tenant escalation)
- **Severity:** P0
- **Expected:** Lab-scoped roles never get global visibility, and only SuperAdmin can create global roles.
- **Actual:** A LabAdmin's restricted-role list for user creation is only `['SuperAdmin','LabAdmin']` (`routes/auth.js:54-60`, `:236-240`), so a LabAdmin can create a user with role `Admin`, which gets the lab's `labId` (`:129`). `GET /api/auth/users` returns **all users across all labs** to `Admin` (`routes/auth.js:836-839`, `:1055-1060`), including reset tokens (RBAC-006). `User.hasPermission`/`hasAnyPermission` give Admin full bypass (`User.js:208,219`), as do `requireOwnership`/`requireAdmin` (`middlewares/auth.js:74,100`) and the FE (`auth.ts:242,279`). A seeded global Admin `admin@hospital.com` with fallback password `admin123` is created when none exists (`utils/ensure-default-users.js:58-72`).
- **Recommended fix:** Retire the `Admin` role or treat it exactly like LabAdmin, scoped by `labId`. Add `Admin` to the restricted list. Filter `/users` by `labId` for every role except SuperAdmin.
- **Status:** STATIC

### RBAC-004: Hard-coded backdoor key and default credentials reset on every boot
- **Severity:** P0
- **Expected:** No literal secrets in code, and no automatic password resets.
- **Actual:** `POST /api/auth/reset-admin-password` accepts the literal `'EMERGENCY_RESET_2024'` with no authentication (`routes/auth.js:765-770`). `ensureDefaultUsers()` runs on every start (`minimal-server.js:97`). It resets the SuperAdmin password to `SUPERADMIN_PASSWORD || 'SuperAdmin@123'` and reactivates the account (`utils/ensure-default-users.js:10-13,46-52`), and does the same for Pathology with `pathology123` (`:20-22`). JWT fallback secrets are hard-coded (`routes/auth.js:474,617`; `middlewares/auth.js:14`), and `.env` with real secrets is committed (section 1.3).
- **Recommended fix:** Remove the endpoint and the literal key. Make default-user seeding a one-time CLI that never overwrites passwords. Fail startup if `JWT_SECRET` is unset. Rotate all secrets and purge `.env` from git history.
- **Status:** STATIC

### RBAC-005: Unauthenticated user directory (`/api/auth/users-open`)
- **Severity:** P0
- **Expected:** No public user listing.
- **Actual:** `routes/auth.js:854-861` and the duplicate at `:1065-1076` return username, email, role, phone and isActive for **every user in every lab** without a token.
- **Recommended fix:** Delete both routes.
- **Status:** STATIC

### RBAC-006: User listing leaks password-reset/invite tokens and SMTP secrets
- **Severity:** P1
- **Expected:** Secrets are never serialised.
- **Actual:** `toJSON` removes only `password` (`User.js:245-249`). `/users` returns full documents (`routes/auth.js:837,842,1060`), so `passwordResetToken` (stored in plain text, `User.js:132`) and `smtpSettings.passEnc` (`User.js:87`) reach the client. Combined with `/create-password` (`auth.js:719-731`, which also sets `isActive=true`), this allows takeover of any account with a pending invite or reset.
- **Recommended fix:** Use `select:false`, a `toJSON` deny-list, and hashed tokens.
- **Status:** STATIC

### RBAC-007: Deactivation and role changes are not enforced on `/api/auth/*`, `lab-settings` or `smtp-settings`
- **Severity:** P1
- **Expected:** Every request re-validates the user (exists, `isActive`, current role and lab).
- **Actual:** The local `authenticateToken` in `routes/auth.js:608-623` and `requireAuth` in `lab-settings.js:8-16` / `smtp-settings.js:8` only verify the JWT and trust `role`/`labId` from the token. A deactivated or demoted LabAdmin keeps creating users (`auth.js:32`), editing route access (`:952`) and editing custom roles (`lab-settings.js:170`) for up to 24h (`auth.js:475`). Note that `register`/`invite` do re-load the lab but not the actor. Lab suspension is also not enforced on most routers (section 1.2).
- **Recommended fix:** Use one DB-backed auth middleware everywhere, add a token version or revocation list, and reduce access-token TTL with refresh tokens.
- **Status:** STATIC

### RBAC-008: Custom-role permissions and `allowedRoutes` are never enforced server-side
- **Severity:** P1
- **Expected:** The backend authorises each capability by permission, and custom roles map to permission sets that are enforced.
- **Actual:** `Lab.customRoles[].permissions` is stored (`Lab.js:151`, `lab-settings.js:213`) but read nowhere. The user's `permissions` is `[]` for custom roles (`User.js:178,184-186`). `allowedRoutes` only filters the sidebar (`sidebar.ts:332-366`); no guard or API checks it. Only 7 backend routes use `requirePermissions`/`authorizeRoles` at all (`appointments.js:798`, `prescriptions.js:76,161,199`, `reports.js:956,1009,1040,1055`, `doctors.js:360,440,466`), and none of them cover pathology, billing or reports.
- **Recommended fix:** Define a permission catalogue for pathology and billing. Resolve the effective permissions as the role defaults plus the lab's custom-role definition. Enforce them with `requirePermissions` on every route and mirror that in Angular guards.
- **Status:** STATIC

### RBAC-009: Frontend-hidden capabilities that the backend allows (role mismatches)
- **Severity:** P1
- **Expected:** The FE and BE role sets match.
- **Actual (examples):**
  - Technician, Doctor and custom roles are blocked from `/cash-receipt` (`app-routing-module.ts:78-83`), but invoice create/edit/delete accept any lab user (`minimal-server.js:167`; `pathologyInvoice.js:269,1012,1339`).
  - `/setup` is Admin/LabAdmin only (`app-routing-module.ts:65-70`), but the test master, price list and prefixes have no auth (RBAC-002), and doctor create accepts any role (`doctors.js:285`).
  - Counter reset is reachable by any authenticated user (`counter-management.js:141`) although the FE exposes it only under `/setup/counters`.
  - Audit logs are readable by any user (`auditLogs.js:7-50`) while the FE limits them to `/roles` (SA, Adm, LA).
  - Lab-settings write also allows `Pathology` (`lab-settings.js:37`) while the FE limits it to Admin/LabAdmin (`app-routing-module.ts:72-77`).
- **Recommended fix:** Make the BE authoritative for each row of section 3 and generate the FE `data.roles` from the same source.
- **Status:** STATIC

### RBAC-010: Cross-tenant IDOR on lab-scoped routers (lookups by receipt or id without `labId`)
- **Severity:** P1
- **Expected:** Every find/update/delete includes `labId: req.labId`.
- **Actual:** `PathologyInvoice.findOne({receiptNumber})` (`pathologyInvoice.js:657,1302`), `findById(id)` for edit (`:1057`), registration `findOne({receiptNumber})` (`pathologyRegistration.js:392,411`) and `findById(invoiceRef)` (`:171,227,278,331`). Receipt numbers are sequential and global (DB-002), so a user can enumerate other labs' receipts and patient snapshots. `validateLabOwnership` exists (`multiTenantMongo.js:171-219`) but is never used (it is exported only).
- **Recommended fix:** Use the `getLabQuery(req, …)` helper (`multiTenantMongo.js:236-245`) in every query.
- **Status:** STATIC

### RBAC-011: Doctor management blocked for LabAdmin and SuperAdmin; open to other roles
- **Severity:** P2
- **Expected:** LabAdmin manages doctors for their own lab.
- **Actual:** Update, delete and toggle require `authorizeRoles('Admin')` only (`doctors.js:360,440,466`; `middlewares/auth.js:36`), so LabAdmin and SuperAdmin get 403 although the FE shows `/setup/doctors` to LabAdmin (`app-routing-module.ts:65-70`). Create has no role check (`doctors.js:285`).
- **Recommended fix:** Use `authorizeRoles('LabAdmin','Admin')` scoped by `labId` on all doctor writes.
- **Status:** STATIC

### RBAC-012: LabAdmin cannot deactivate or remove their own staff
- **Severity:** P2
- **Expected:** The lab owner can disable a departing employee immediately.
- **Actual:** Active toggle and delete are SuperAdmin only (`routes/auth.js:984,1003,1020`). LabAdmin can only edit `allowedRoutes` (`:952-976`). Even after a SuperAdmin disables a user, `/api/auth/*` still accepts their token (RBAC-007).
- **Recommended fix:** Allow LabAdmin to toggle `isActive` for users with the same `labId`, excluding LabAdmin and SuperAdmin.
- **Status:** STATIC

### RBAC-013: Frontend guards are client-side only and inconsistent
- **Severity:** P2
- **Expected:** Guards reflect server-verified state, and role lists are consistent.
- **Actual:**
  - `AuthGuard` trusts `localStorage` `user.role` and never checks token expiry (`auth.guard.ts:19-34`).
  - `SubscriptionGuard` reads `user.lab` from `localStorage` (`subscription.guard.ts:55-63`).
  - SuperAdmin is excluded from `/setup` and `/pathology` (`app-routing-module.ts:69,94`), and Doctor from `/pathology` (`:94`), yet Doctor is sent to `/dashboard/pathology` (`role-dashboard.guard.ts:34`).
  - Pharmacy is redirected to `/pharmacy`, which has no route (`role-dashboard.guard.ts:49-51`; there is no `pharmacy` path in `app-routing-module.ts:14-135`).
  - The sidebar shows links the guard rejects (section 2).
  - Login allows expired-subscription users in (`routes/auth.js:446-449`) and relies on the FE guard.
- **Recommended fix:** Treat FE guards as UX only, use one role-to-route config, and decode/validate the token expiry.
- **Status:** STATIC

### RBAC-014: Dead Postgres auth stack would crash if mounted
- **Severity:** P3
- **Expected:** No dead auth code.
- **Actual:** `middleware/auth.js:63` calls `query` while its import is commented out (`:2`). `routes/labs.js:4` and `routes/auth-postgres.js:4` require `config/postgres` (which needs `pg`, not a dependency). None of these is mounted (`minimal-server.js:100-187`).
- **Recommended fix:** Delete them.
- **Status:** STATIC
