# API Inventory and Static Security Audit (Phase 1)

Scope: `minimal-server.js` + `back-end/routes/*.js` + `back-end/middleware(s)/*`, `back-end/utils/*`, relevant `back-end/models/*`.
Method: static reading only. No server run, no DB connection. Every finding is **STATIC (not runtime verified)**.
Date: 2026-11-24.

---

## 0. Summary counts

| Metric | Value |
|---|---|
| Router files in `back-end/routes` | 30 |
| Routers mounted in `minimal-server.js` | 28 (2 files not mounted: `auth-postgres.js`, `labs.js`) |
| Endpoints declared in mounted routers | 278 (3 are shadowed duplicates, so 275 reachable) |
| App-level endpoints in `minimal-server.js` | 5 (`GET /__static-check`, `GET /^/chunk-*.js$/`, `GET /api/health`, `GET /test`, `GET /`) + static `/uploads` + SPA fallback |
| Endpoints with **no authentication** (mounted routers) | **134** of 278 (plus 3 app-level debug/health) |
| Endpoints with tenant (labId) isolation Yes/Partial | 26 |
| Endpoints where tenant isolation is N/A (auth flows, self-only, SuperAdmin platform) | 42 |
| Endpoints that touch tenant data **without** labId isolation | **210** |
| P0 findings | 8 |
| P1 findings | 10 |

### Key facts underpinning the tables

* Only 4 Mongoose models have a `labId` field: `User`, `Patient`, `PathologyInvoice`, `PathologyRegistration` (grep `labId` over `back-end/models/*.js`). Every other collection (Appointment, Doctor, Department, Room, Report, PathologyBooking, TestDefinition, TestCategory, CategoryHead, ServiceHead, Prefix, Prescription, InventoryItem/Batch, AuditLog, Counter, DoctorRoomDirectory, Unit, ...) is **shared across all labs**. Tenant column code `No(M)` = model has no labId at all.
* Only two mounts apply tenant middleware at mount level: `minimal-server.js:167` (`/api/pathology-invoice`) and `minimal-server.js:168` (`/api/pathology-registration`), both `authenticateToken, multiTenantMiddleware`.
* Route-level `multiTenantMiddleware` (from `middleware/multiTenantMongo.js`) is used only in `patients.js` (6 routes) and `pathologyBooking.js:13` (1 route).
* `middleware/multiTenantMongo.js:74-75` assigns `req.query.labId`; in Express 5 (`package.json:43` `express ^5.1.0`) `req.query` is a getter that re-parses the URL, so this assignment is a no-op. Isolation therefore depends entirely on handlers reading `req.labId`.
* Three different JWT verifiers exist:
  * `back-end/middlewares/auth.js:5-27` (`authenticateToken`): verifies the JWT, loads the User from the DB, checks `isActive`. `req.user` = Mongoose doc.
  * `back-end/routes/auth.js:608-623` (local `authenticateToken`), `smtp-settings.js:8-17` and `lab-settings.js:8-17` (`requireAuth`): verify the JWT only. `req.user` = the decoded claims `{userId, role, labId}`, with no DB or `isActive` check.
  * `back-end/middleware/auth.js` (`authMiddleware`, Postgres-based): calls `query(...)` at line 63, but the `require` at line 2 is commented out. It throws a ReferenceError if used. It is only used by the unmounted `labs.js` and `auth-postgres.js`.

Legend for Auth column: `none` | `JWT(mw)` = middlewares/auth.js authenticateToken (DB-backed) | `JWT(local)` = claim-only verifier in auth.js/smtp/lab-settings | `MT` = multiTenantMongo | `role:X` = role check (route-level middleware or inline in handler) | `perm:X` = requirePermissions.

---

## 1. Endpoint tables per router

### 1.0 App-level (`minimal-server.js`)

| Method | Path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /__static-check | minimal-server.js:56 | none | N/A | Debug: reveals server static root path |
| GET | /^\/chunk-*.js(.map)?$/ | minimal-server.js:62 | none | N/A | Serve Angular chunks |
| GET | /api/health | minimal-server.js:134 | none | N/A | Health check |
| GET | /test | minimal-server.js:139 | none | N/A | Debug: reports whether JWT_SECRET/MONGODB_URI are set |
| GET | / | minimal-server.js:192 | none | N/A | SPA index |
| (static) | /uploads/* | minimal-server.js:27-28 | none | No | Public static serving of `uploads/` and `back-end/uploads/` (user/doctor images) |

### 1.1 `/api/auth` → `back-end/routes/auth.js` (mount minimal-server.js:152, no mount middleware)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| POST | /api/auth/register | auth.js:32 | JWT(local) + inline role SuperAdmin/LabAdmin/Admin (:39-44) | Partial (LabAdmin users get own labId :127; SuperAdmin global) | Create user with password, emails plaintext password, returns JWT of new user |
| POST | /api/auth/invite-user | auth.js:209 | JWT(local) + inline role (:216-222) | Partial | Create user + invite token email; response includes `passwordResetToken` |
| POST | /api/auth/login | auth.js:383 | none | N/A | Login, issue JWT `{userId, role, labId}` (:479-483) |
| PUT | /api/auth/profile | auth.js:529 | JWT(local) + role SuperAdmin | N/A | SuperAdmin self-profile update (incl. password without current password) |
| POST | /api/auth/profile/picture | auth.js:578 | JWT(local) + multer (before role check) + role SuperAdmin | N/A | Upload own profile picture |
| GET | /api/auth/profile | auth.js:594 | JWT(local) | N/A | Current user profile |
| PUT | /api/auth/change-password | auth.js:627 | inline jwt.verify (:637) | N/A | Change own password |
| POST | /api/auth/forgot-password | auth.js:672 | none | N/A | Create reset token + email |
| POST | /api/auth/reset-password | auth.js:701 | none | N/A | Reset password by token |
| POST | /api/auth/create-password | auth.js:719 | none | N/A | Set password by invite token, activates user |
| POST | /api/auth/request-reset-approval | auth.js:740 | none | N/A | Emails SuperAdmin a reset request |
| POST | /api/auth/reset-admin-password | auth.js:765 | **none** (adminKey check bypassable) | No (first `Admin` globally) | Emergency reset of Admin password |
| POST | /api/auth/test-email | auth.js:821 (handler :800) | JWT(local) + role SuperAdmin | N/A | Send SMTP test email to an arbitrary address |
| POST | /api/auth/test-email1 | auth.js:823 | JWT(local) + role SuperAdmin | N/A | Alias of test-email |
| GET | /api/auth/users | auth.js:829 | JWT(local) + inline role | Partial (SuperAdmin **and Admin** get all users globally :836-838; LabAdmin own lab :841-843) | List users |
| GET | /api/auth/users-open | auth.js:854 | **none** | No | Public list of all users (username, email, role, name, phone) |
| PUT | /api/auth/users/:id | auth.js:865 | JWT(local) + role SuperAdmin | N/A | Update any user; `{...req.body}` mass assignment (:873, :897) |
| PATCH | /api/auth/users/:id/routes | auth.js:952 | JWT(local) + role LabAdmin/Admin | Yes (:962-964) | Set allowedRoutes for same-lab user |
| PATCH | /api/auth/users/:id/active | auth.js:982 | JWT(local) + role SuperAdmin | N/A | Set isActive |
| PATCH | /api/auth/users/:id/toggle-active | auth.js:1001 | JWT(local) + role SuperAdmin | N/A | Toggle isActive |
| DELETE | /api/auth/users/:id | auth.js:1018 | JWT(local) + role SuperAdmin | N/A | Delete user |
| POST | /api/auth/users/:id/profile-picture | auth.js:1033 | JWT(local) + multer (before role check) + role SuperAdmin | N/A | Upload user picture |
| GET | /api/auth/users (dup, shadowed) | auth.js:1053 | JWT(local) + role SuperAdmin/Admin | No | Dead duplicate of :829 |
| GET | /api/auth/users-open (dup, shadowed) | auth.js:1065 | **none** | No | Dead duplicate of :854 |
| GET | /api/auth/__routes | auth.js:1079 | **none** | N/A | Debug: lists all auth routes |

### 1.2 `/api/doctors` → `doctors.js` (minimal-server.js:153)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/doctors/fix-names | doctors.js:48 | **none** | No(M) | One-off migration: mutates doctor names via GET |
| GET | /api/doctors/check-phone | doctors.js:83 | none | No(M) | Check phone uniqueness |
| GET | /api/doctors/list | doctors.js:99 | none | No(M) | Doctor list (regex search :108-121) |
| GET | /api/doctors/public/:id | doctors.js:146 | none | No(M) | Public doctor details |
| GET | /api/doctors/department/:departmentId | doctors.js:164 | none | No(M) | Doctors by department |
| GET | /api/doctors/:id/available-slots | doctors.js:175 | none | No(M) | Slots |
| GET | /api/doctors/meta/departments | doctors.js:198 | none | No(M) | Distinct departments |
| GET | /api/doctors/meta/specializations | doctors.js:208 | none | No(M) | Distinct specializations |
| GET | /api/doctors/ | doctors.js:221 | JWT(mw) (router.use :218) | No(M) | Paginated list |
| GET | /api/doctors/:id | doctors.js:269 | JWT(mw) | No(M) | Doctor by id |
| POST | /api/doctors/ | doctors.js:285 | JWT(mw), **no role** | No(M) | Create doctor + image upload; `{...req.body}` (:289) |
| PUT | /api/doctors/:id | doctors.js:360 | JWT(mw) + role:Admin | No(M) | Update doctor; `{...req.body}` (:365) |
| DELETE | /api/doctors/:id | doctors.js:440 | JWT(mw) + role:Admin | No(M) | Delete doctor |
| PATCH | /api/doctors/:id/toggle-status | doctors.js:466 | JWT(mw) + role:Admin | No(M) | Toggle active |

### 1.3 `/api/doctor-room-directory` → `doctor-room-directory.js` (minimal-server.js:154)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/doctor-room-directory/ | doctor-room-directory.js:9 | none | No(M) | List (regex search :24) |
| GET | /api/doctor-room-directory/:id | :81 | none | No(M) | Get one |
| POST | /api/doctor-room-directory/ | :110 | **none** | No(M) | Create |
| PUT | /api/doctor-room-directory/:id | :190 | **none** | No(M) | Update |
| DELETE | /api/doctor-room-directory/:id | :252 | **none** | No(M) | Delete |
| GET | /api/doctor-room-directory/dropdowns/doctors | :281 | none | No(M) | Dropdown |
| GET | /api/doctor-room-directory/dropdowns/departments | :303 | none | No(M) | Dropdown |
| GET | /api/doctor-room-directory/dropdowns/rooms | :324 | none | No(M) | Dropdown |

### 1.4 `/api/departments` → `departments.js` (minimal-server.js:155)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/departments/list | departments.js:7 | none | No(M) | Dropdown list |
| POST | /api/departments/migrate-department-ids | :21 | **none** | No(M) | Migration that writes departmentIds |
| POST | /api/departments/test-create | :70 | **none** | No(M) | Test endpoint: create department |
| GET | /api/departments/ | :90 | JWT(mw) (router.use :87) | No(M) | List (regex built from input :146) |
| GET | /api/departments/:id | :125 | JWT(mw) | No(M) | Get one |
| POST | /api/departments/ | :140 | JWT(mw), no role | No(M) | Create (`new RegExp('^'+name+'$')` :146,156) |
| PUT | /api/departments/:id | :177 | JWT(mw), no role | No(M) | Update |
| DELETE | /api/departments/:id | :225 | JWT(mw), no role | No(M) | Soft delete |
| PATCH | /api/departments/:id/restore | :243 | JWT(mw), no role | No(M) | Restore |
| GET | /api/departments/stats/overview | :265 | JWT(mw) | No(M) | Stats |

### 1.5 `/api/patients` → `patients.js` (minimal-server.js:156)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/patients/daily-count | patients.js:59 | none | No (global Counter) | Patient counter |
| GET | /api/patients/yearly-count | :93 | none | No (global Counter) | Patient counter |
| POST | /api/patients/register | :124 | JWT(mw)+MT | Yes (labId: req.labId :174) | Register patient |
| GET | /api/patients/list | :260 | JWT(mw)+MT | Yes (:281-283) | Search/list patients (unescaped regex :302-309) |
| GET | /api/patients/latest | :396 | JWT(mw)+MT | Yes (:402-403) | Latest patient |
| PUT | /api/patients/:id | :446 | **none** | **No** (findById :452, findByIdAndUpdate :519) | Update patient PII |
| GET | /api/patients/:id | :604 | JWT(mw)+MT | Yes (:610-611) | Get patient |
| GET | /api/patients/suggestions/:query | :651 | JWT(mw)+MT | Yes (:660-661) | UHID suggestions (`$regex: '^'+query` :658) |
| GET | /api/patients/registration/:registrationNumber | :688 | JWT(mw)+MT | Yes (:703-704) | Lookup by reg no |
| DELETE | /api/patients/:id | :745 | **none** | **No** (findById :751, findByIdAndDelete :791) | Delete patient + decrements counter |

### 1.6 `/api/appointments` → `appointments.js` (minimal-server.js:157)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/appointments/test | appointments.js:12 | none | N/A | Test stub |
| POST | /api/appointments/test-mark-rahi-completed | :18 | **none** | No(M) | Hardcoded test that bulk-updates appointments of patients named "Rahi Yadav" (:23-44) |
| GET | /api/appointments/counters/daily | :70 | none | No(M) | Counter |
| GET | /api/appointments/counters/monthly | :96 | none | No(M) | Counter |
| POST | /api/appointments/book-opd | :121 | **none** | No(M) | Book OPD appointment |
| POST | /api/appointments/book-opd-original | :223 | **none** | No(M) | Legacy booking |
| GET | /api/appointments/list | :483 | **none** | No(M) | List appointments with populated patient PII incl. aadharNo/address (:556-557) |
| GET | /api/appointments/ | :588 | JWT(mw) (router.use :585) | No(M) (Patient/Doctor role filter only :595-599) | List |
| GET | /api/appointments/registration/:registrationNumber | :643 | JWT(mw) | No(M) | By reg no |
| GET | /api/appointments/suggestions/:query | :729 | JWT(mw) | No(M) | Suggestions (loops to total count) |
| GET | /api/appointments/:id | :773 | JWT(mw) | No(M) | Get one |
| POST | /api/appointments/ | :798 | JWT(mw)+perm:manage/view_appointments | No(M) | Create; `new Appointment(req.body)` (:829) |
| PUT | /api/appointments/:id | :846 | JWT(mw), no perm | No(M) | Update; `findByIdAndUpdate(id, req.body)` (:851-855) |
| PATCH | /api/appointments/:id/cancel | :897 | JWT(mw) | No(M) | Cancel |
| PATCH | /api/appointments/:id/complete | :943 | JWT(mw) | No(M) | Complete |
| GET | /api/appointments/date-range/:startDate/:endDate | :998 | JWT(mw) | No(M) | Range query |

### 1.7 `/api/prescriptions` → `prescriptions.js` (minimal-server.js:158)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/prescriptions/ | prescriptions.js:10 | JWT(mw) (router.use :7) | No(M) | List |
| GET | /api/prescriptions/:id | :49 | JWT(mw) | No(M) | Get |
| POST | /api/prescriptions/ | :76 | JWT(mw)+perm | No(M) | Create (`...req.body` :79) |
| PUT | /api/prescriptions/:id | :101 | JWT(mw) | No(M) | Update (req.body :112) |
| PATCH | /api/prescriptions/:id/cancel | :132 | JWT(mw) | No(M) | Cancel |
| GET | /api/prescriptions/patient/:patientId | :161 | JWT(mw)+perm | No(M) | By patient |
| GET | /api/prescriptions/patient/:patientId/active | :175 | JWT(mw) | No(M) | Active by patient |
| DELETE | /api/prescriptions/:id | :199 | JWT(mw)+role:Admin | No(M) | Delete |

### 1.8 `/api/audit-logs` → `auditLogs.js` (minimal-server.js:160)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/audit-logs/daily | auditLogs.js:10 | JWT(mw) (router.use :7), no role | No(M) | Daily audit log (before/after docs) |
| GET | /api/audit-logs/recent | :50 | JWT(mw), no role | No(M) (`AuditLog.find({})` :53) | Up to 2000 most recent logs |

### 1.9 `/api/reports` → `reports.js` (minimal-server.js:162)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/reports/consolidated-opd | reports.js:14 | **none** (comment "No auth required for testing" :13) | No | OPD report |
| GET | /api/reports/central-opd-registration | :118 | **none** | No | OPD register |
| GET | /api/reports/daily-opd | :306 | **none** | No | Daily OPD |
| GET | /api/reports/daily-pathology | :379 | **none** | No (PathologyInvoice has labId, not filtered) | Daily pathology revenue |
| GET | /api/reports/monthly-opd | :463 | **none** | No | Monthly OPD |
| GET | /api/reports/daily-cash | :552 | **none** | No (`CategoryHead.find({})` :565, invoices unfiltered) | Daily cash/financial report |
| GET | /api/reports/daily-cash/overall-total | :818 | **none** | No | Cash total |
| GET | /api/reports/ | :881 | JWT(mw) (router.use :878) | No(M) | Report list |
| GET | /api/reports/:id | :925 | JWT(mw) | No(M) | Get |
| POST | /api/reports/ | :956 | JWT(mw)+perm | No(M) | Create (`...req.body` :959) |
| PUT | /api/reports/:id | :979 | JWT(mw) | No(M) | Update (req.body :990) |
| PATCH | /api/reports/:id/review | :1009 | JWT(mw)+perm | No(M) | Review |
| DELETE | /api/reports/:id | :1040 | JWT(mw)+role:Admin | No(M) | Delete |
| GET | /api/reports/patient/:patientId | :1055 | JWT(mw)+perm | No(M) | By patient |

### 1.10 `/api/rooms` → `rooms.js` (minimal-server.js:163) — no auth anywhere

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/rooms/ | rooms.js:6 | none | No(M) | List |
| GET | /api/rooms/department/:departmentId | :47 | none | No(M) | By department |
| GET | /api/rooms/:id | :68 | none | No(M) | Get |
| POST | /api/rooms/ | :84 | **none** | No(M) | Create |
| PUT | /api/rooms/:id | :123 | **none** | No(M) | Update |
| DELETE | /api/rooms/:id | :163 | **none** | No(M) | Delete |
| PATCH | /api/rooms/:id/restore | :179 | **none** | No(M) | Restore |

### 1.11 `/api/pathology` → `pathology.js` (minimal-server.js:164) — no auth anywhere

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/pathology/ | pathology.js:8 | none | No(M) | List PathologyTest |
| GET | /api/pathology/:id | :34 | none | No(M) | Get |
| POST | /api/pathology/ | :67 | **none** | No(M) | Create test order |
| PUT | /api/pathology/:id | :200 | **none** | No(M) | Update (`req.body` straight into update :217) |
| DELETE | /api/pathology/:id | :241 | **none** | No(M) | Delete |

### 1.12 `/api/pathology-booking` → `pathologyBooking.js` (minimal-server.js:165)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/pathology-booking/patients/search | pathologyBooking.js:13 | JWT(mw)+MT | Yes (:34-35) | Patient search (unescaped regex :20-28) |
| GET | /api/pathology-booking/patients/:id | :62 | **none** | **No** (findById :67) | Patient by id |
| POST | /api/pathology-booking/patients | :93 | **none** | **No** (no labId set; `findOne({phone})` :107) | Create patient |
| GET | /api/pathology-booking/tests | :158 | none | No(M) | Test list |
| GET | /api/pathology-booking/categories | :190 | none | No(M) | Categories |
| POST | /api/pathology-booking/bookings | :215 | **none** | No(M) | Create booking |
| GET | /api/pathology-booking/bookings | :368 | **none** | No(M) | List bookings |
| GET | /api/pathology-booking/bookings/:id | :413 | **none** | No(M) | Booking detail |
| GET | /api/pathology-booking/bookings/:id/print | :446 | **none** | No(M) | Printable booking |
| PUT | /api/pathology-booking/bookings/:id/payment | :521 | **none** | No(M) | Record payment |
| PUT | /api/pathology-booking/bookings/:id/status | :595 | **none** | No(M) | Change status |

### 1.13 `/api/pathology-invoice` → `pathologyInvoice.js` (minimal-server.js:167, mount: `authenticateToken, multiTenantMiddleware`)

All routes: Auth = JWT(mw)+MT (mount), **no role checks**.

| Method | Full path | Handler | Tenant | Purpose |
|---|---|---|---|---|
| GET | /api/pathology-invoice/test | pathologyInvoice.js:13 | N/A | Test stub (counted as No) |
| GET | /api/pathology-invoice/test-data | :19 | No (`PathologyRegistration.find()` :30) | Debug: returns 5 latest registrations globally |
| GET | /api/pathology-invoice/admin/backfill-refs | :63 | No | Migration via GET (writes) |
| POST | /api/pathology-invoice/admin/backfill-age | :108 | No | Migration |
| GET | /api/pathology-invoice/daily-count | :188 | No | Counter |
| GET | /api/pathology-invoice/yearly-count | :228 | No | Counter |
| POST | /api/pathology-invoice/create | :269 | Yes (labId: req.labId :571) | Create invoice |
| GET | /api/pathology-invoice/receipt/:receiptNumber | :652 | **No** (`findOne({receiptNumber})` :657) | Invoice by receipt |
| GET | /api/pathology-invoice/yearly/:yearlyNo | :793 | No | By yearly no |
| GET | /api/pathology-invoice/daily/:dailyNo | :827 | No | By daily no |
| GET | /api/pathology-invoice/registration/:registrationNo | :863 | No | By reg no |
| GET | /api/pathology-invoice/list | :904 | Yes (:912-913) | List invoices |
| PUT | /api/pathology-invoice/:id | :1012 | **No** (findById :1057, findByIdAndUpdate :1222) | Edit invoice |
| GET | /api/pathology-invoice/receipt/:receiptNumber/linked | :1297 | No | Linked records |
| GET | /api/pathology-invoice/last-receipt | :1324 | No | Last receipt (global) |
| DELETE | /api/pathology-invoice/receipt/:receiptNumber | :1339 | **No** (:1345) | Delete invoice |
| PATCH | /api/pathology-invoice/:id/print | :1439 | No (:1443) | Mark printed |
| GET | /api/pathology-invoice/reports/department | :1476 | No | Revenue by department |
| GET | /api/pathology-invoice/reports/category | :1522 | No | Revenue by category |
| GET | /api/pathology-invoice/reports/daily | :1573 | No | Daily revenue |
| GET | /api/pathology-invoice/reports/receipts | :1621 | No (:1627) | Receipt report |

### 1.14 `/api/pathology-registration` → `pathologyRegistration.js` (minimal-server.js:168, mount: `authenticateToken, multiTenantMiddleware`)

All routes: Auth = JWT(mw)+MT (mount), no role checks.

| Method | Full path | Handler | Tenant | Purpose |
|---|---|---|---|---|
| GET | /api/pathology-registration/test | pathologyRegistration.js:12 | No | Test stub |
| GET | /api/pathology-registration/daily-count | :18 | No | Counter |
| GET | /api/pathology-registration/yearly-count | :63 | No | Counter |
| GET | /api/pathology-registration/check-receipt/:receiptNumber | :97 | No | Receipt exists? |
| GET | /api/pathology-registration/receipt/:receiptNumber | :127 | **No** (`findOne({$or:[receiptNumber...]})` :139) | Registration by receipt |
| GET | /api/pathology-registration/yearly/:yearlyNo | :209 | No | By yearly no |
| GET | /api/pathology-registration/daily/:dailyNo | :260 | No | By daily no |
| GET | /api/pathology-registration/registration/:registrationNo | :311 | No | By reg no |
| POST | /api/pathology-registration/create | :364 | Yes (labId :602) | Create registration |
| GET | /api/pathology-registration/list | :705 | Yes (:725-726) | List |
| POST | /api/pathology-registration/backfill-invoice-ref | :854 | No | Migration |
| PUT | /api/pathology-registration/receipt/:receiptNumber/cash-edit | :901 | No | Edit cash fields |
| PUT | /api/pathology-registration/receipt/:receiptNumber/lab-numbers | :941 | No | Edit lab numbers |
| DELETE | /api/pathology-registration/receipt/:receiptNumber | :981 | **No** (findOneAndDelete :994) | Delete registration |

### 1.15 `/api/pathology-master` → `pathologyMaster.js` (minimal-server.js:169) — no auth anywhere

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/pathology-master/test-definitions | pathologyMaster.js:10 | none | No(M) | List test definitions |
| GET | /api/pathology-master/test-definitions/:id | :44 | none | No(M) | Get |
| POST | /api/pathology-master/test-definitions | :81 | **none** | No(M) | Create (`{...req.body}` :86) |
| PUT | /api/pathology-master/test-definitions/:id | :238 | **none** | No(M) | Update (`{...req.body}` :244) |
| DELETE | /api/pathology-master/test-definitions/:id | :370 | **none** | No(M) | Delete |
| GET | /api/pathology-master/categories | :401 | none | No(M) | Categories |
| POST | /api/pathology-master/categories | :428 | **none** | No(M) | Create (`{...req.body}` :433) |
| PUT | /api/pathology-master/categories/:id | :502 | **none** | No(M) | Update (:508) |
| GET | /api/pathology-master/categories/:id/usage | :577 | none | No(M) | Usage |
| DELETE | /api/pathology-master/categories/:id | :617 | **none** | No(M) | Delete |
| GET | /api/pathology-master/test-categories | :663 | none | No(M) | List |
| POST | /api/pathology-master/cleanup-test-definitions | :695 | **none** | No(M) | Bulk rewrite of all test definitions (:700) |
| GET | /api/pathology-master/units | :771 | none | No(M) | Units |
| POST | /api/pathology-master/units | :782 | **none** | No(M) | Create unit |
| POST | /api/pathology-master/units/bulk | :803 | **none** | No(M) | Bulk create |
| GET | /api/pathology-master/sample-types | :833 | none | No(M) | Sample types |
| GET | /api/pathology-master/sample-types/:id/usage | :844 | none | No(M) | Usage |
| DELETE | /api/pathology-master/sample-types/:id | :857 | **none** | No(M) | Delete |
| POST | /api/pathology-master/sample-types/bulk | :874 | **none** | No(M) | Bulk create |
| GET | /api/pathology-master/units/:id/usage | :905 | none | No(M) | Usage |
| DELETE | /api/pathology-master/units/:id | :927 | **none** | No(M) | Delete |

### 1.16 `/api/pathology-reports` → `pathologyReports.js` (minimal-server.js:170) — no auth anywhere; uses its own raw `MongoClient` (pathologyReports.js:3-9) on the `reports` collection

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| POST | /api/pathology-reports/ | pathologyReports.js:295 | **none** | No(M) | Create lab result report |
| GET | /api/pathology-reports/count-total | :521 | none | No(M) | Count |
| GET | /api/pathology-reports/daily-count | :540 | none | No(M) | Count |
| GET | /api/pathology-reports/ | :634 | **none** | No(M) | List/search all reports (patient name, results) |
| GET | /api/pathology-reports/by-registration/:registrationNo | :947 | **none** | No(M) | Report by reg no |
| GET | /api/pathology-reports/by-receipt/:receiptNo | :1029 | **none** | No(M) | Report by receipt |
| GET | /api/pathology-reports/exists | :1086 | none | No(M) | Exists check |
| GET | /api/pathology-reports/exists-bulk | :1110 | none | No(M) | Bulk exists |
| GET | /api/pathology-reports/:id | :1201 | **none** | No(M) | Report by id |
| PUT | /api/pathology-reports/:id | :1378 | **none** | No(M) | Modify medical results |
| DELETE | /api/pathology-reports/:id | :1538 | **none** | No(M) | Delete report |
| POST | /api/pathology-reports/admin/repair-links | :1628 | **none** | No(M) | Bulk repair migration |

### 1.17 `/api/service-heads` → `serviceHeads.js` (minimal-server.js:171) — no auth anywhere

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/service-heads/:categoryId | serviceHeads.js:66 | none | No(M) | By category |
| GET | /api/service-heads/ | :139 | none | No(M) | List |
| POST | /api/service-heads/ | :186 | **none** | No(M) | Create (prices) |
| PUT | /api/service-heads/:id | :241 | **none** | No(M) | Update (prices) |
| DELETE | /api/service-heads/:id | :290 | **none** | No(M) | Delete |
| DELETE | /api/service-heads/:id (dup, shadowed) | :321 | none | No(M) | Dead duplicate |
| POST | /api/service-heads/seed | :355 | **none** | No(M) | Seed (empty default list, comment :5-7) |

### 1.18 `/api/inventory` → `inventory.js` (minimal-server.js:172)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/inventory/items | inventory.js:35 | JWT(mw) (router.use :10) | No(M) | List (`new RegExp(search)` :39) |
| POST | /api/inventory/items | :53 | JWT(mw) | No(M) | Create |
| PUT | /api/inventory/items/:id | :68 | JWT(mw) | No(M) | Update |
| DELETE | /api/inventory/items/:id | :82 | JWT(mw) | No(M) | Delete |
| POST | /api/inventory/items/:id/batches | :95 | JWT(mw) | No(M) | Add batch |
| GET | /api/inventory/items/:id/batches | :128 | JWT(mw) | No(M) | List batches |
| POST | /api/inventory/consume | :140 | JWT(mw) | No(M) | Consume stock |
| GET | /api/inventory/low-stock | :178 | JWT(mw) | No(M) | Low stock |
| GET | /api/inventory/expiring-soon | :198 | JWT(mw) | No(M) | Expiring |

### 1.19 `/api/prefixes` → `prefixes.js` (minimal-server.js:174) — no auth anywhere

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/prefixes/list | prefixes.js:6 | none | No(M) | Dropdown |
| GET | /api/prefixes/ | :16 | none | No(M) | List |
| POST | /api/prefixes/ | :48 | **none** | No(M) | Create (unescaped regex :56) |
| PUT | /api/prefixes/:id | :69 | **none** | No(M) | Update |
| DELETE | /api/prefixes/:id | :89 | **none** | No(M) | Delete |

### 1.20 `/api/category-heads` → `categoryHeads.js` (minimal-server.js:175) — imports auth (:3) but never uses it

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/category-heads/list | categoryHeads.js:8 | none | No(M) | List (`new RegExp(search)` :17-19) |
| GET | /api/category-heads/:id | :51 | none | No(M) | Get |
| POST | /api/category-heads/ | :65 | **none** | No(M) | Create (`{...req.body}` :69) |
| PUT | /api/category-heads/:id | :107 | **none** | No(M) | Update (`{...req.body}` :111) |
| DELETE | /api/category-heads/:id | :159 | **none** | No(M) | Delete |
| GET | /api/category-heads/category/:categoryType | :181 | none | No(M) | By type |
| PATCH | /api/category-heads/:id/toggle-status | :192 | **none** | No(M) | Toggle |

### 1.21 `/api/dashboard` → `dashboard.js` (minimal-server.js:176) — no auth anywhere

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/dashboard/stats | dashboard.js:9 | none | No | Global stats (patients, appointments, revenue) |
| GET | /api/dashboard/patient-trends | :204 | none | No | Trends |
| GET | /api/dashboard/opd-trends | :273 | none | No | Trends |
| GET | /api/dashboard/todays-patients | :350 | none | No (`Patient.find` :359, names :362) | Today's patient names |
| GET | /api/dashboard/recent-activities | :402 | none | No | Recent activity |

### 1.22 `/api/settings` (1st mount) → `smtp-settings.js` (minimal-server.js:178)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| POST | /api/settings/me/smtp | smtp-settings.js:20 | JWT(local) + DB role SuperAdmin (:22-23) | N/A | Save SMTP creds (encrypted, secure.js) |
| GET | /api/settings/me/smtp | :56 | JWT(local) | N/A | Get masked SMTP |

### 1.23 `/api/settings` (2nd mount) → `lab-settings.js` (minimal-server.js:179)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/settings/me/lab | lab-settings.js:20 | JWT(local) | Yes (self) | Get lab settings (stored on User, not Lab) |
| POST | /api/settings/me/lab | :31 | JWT(local) + DB role LabAdmin/Admin/Pathology | Yes (self) | Save lab settings to `me.labSettings` (:44) |
| GET | /api/settings/subscription-info | :94 | JWT(local) | N/A | Uses `me.labCode` (:100); User has no labCode field, so it is broken |
| GET | /api/settings/roles | :146 | JWT(local) | Yes (me.labId :151-155) | Custom roles |
| POST | /api/settings/roles | :170 | JWT(local) + role LabAdmin/Admin | Yes | Create role |
| DELETE | /api/settings/roles/:roleName | :233 | JWT(local) + role LabAdmin/Admin | Yes | Soft-delete role |
| PUT | /api/settings/roles/:roleName | :274 | JWT(local) + role LabAdmin/Admin | Yes | Update role (permissions array unvalidated :306) |

### 1.24 `/api/self-registration` → `selfRegistration.js` (minimal-server.js:180) — public; stores into a JSON file `back-end/database/self-registrations.json` (:14-15)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| POST | /api/self-registration/ | selfRegistration.js:43 | none | No | Patient self-registration (no lab) |
| POST | /api/self-registration/:labId | :103 | none | Partial (tags labId from URL) | Per-lab self-registration |
| POST | /api/self-registration/by-code/:labCode | :165 | none | Partial | Per-lab by code |
| GET | /api/self-registration/by-code/:labCode/recent | :229 | **none** | Partial (filter by URL param, no auth) | Last 20 registrations (PII) for a lab code |
| GET | /api/self-registration/:labId/recent | :252 | **none** | Partial | Last 20 for a labId |
| GET | /api/self-registration/recent | :266 | **none** | No | Last 20 across all labs (name, phone, address) |

### 1.25 `/api/counter-management` → `counter-management.js` (minimal-server.js:182)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/counter-management/all | counter-management.js:13 | JWT(mw), no role | No(M) | All counters |
| GET | /api/counter-management/:counterName | :52 | JWT(mw) | No(M) | Get counter |
| POST | /api/counter-management/sync/:counterName | :76 | JWT(mw), no role | No(M) | Sync counter from arbitrary `collectionName/fieldName` in body (:79) |
| POST | /api/counter-management/fix-all | :115 | JWT(mw), no role | No(M) | Fix all counters |
| POST | /api/counter-management/reset/:counterName | :141 | JWT(mw), no role | No(M) | Reset any counter to any value (:144-146) |
| POST | /api/counter-management/ensure/opd-year | :169 | JWT(mw) | No(M) | Ensure counter |
| POST | /api/counter-management/rebuild/opd | :194 | JWT(mw) | No(M) | Rebuild |
| POST | /api/counter-management/rebuild/opd-month | :263 | JWT(mw) | No(M) | Rebuild |
| POST | /api/counter-management/rebuild/opd-day | :328 | JWT(mw) | No(M) | Rebuild |
| POST | /api/counter-management/next/:counterName | :374 | JWT(mw) | No(M) | Increment |
| GET | /api/counter-management/health/check | :398 | none | N/A | Health (writes test counter) |

### 1.26 `/api/lab-management` → `labManagement.js` (minimal-server.js:185)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| POST | /api/lab-management/register | labManagement.js:16 | **none** | N/A | Public lab signup; auto-approved, active 10-day trial (:71-90); creates LabAdmin (:124-138) |
| GET | /api/lab-management/labs | :214 | JWT(mw) + role SuperAdmin (:218) | N/A | List labs |
| GET | /api/lab-management/my-lab | :302 | JWT(mw) | Yes (user.labId :313) | Own lab |
| PUT | /api/lab-management/labs/:id/approve | :342 | JWT(mw) + SuperAdmin | N/A | Approve |
| PUT | /api/lab-management/labs/:id/reject | :401 | JWT(mw) + SuperAdmin | N/A | Reject |
| GET | /api/lab-management/labs/:id | :462 | JWT(mw) + SuperAdmin | N/A | Lab details; stats are stubs (:485-488) |
| GET | /api/lab-management/labs/:id/users | :525 | JWT(mw) + SuperAdmin | N/A | Lab users |
| POST | /api/lab-management/labs/:id/send-trial-notification | :562 | JWT(mw) + SuperAdmin | N/A | Email lab admin |
| PUT | /api/lab-management/labs/:id/extend-trial | :716 | JWT(mw) + SuperAdmin | N/A | Extend trial |
| PUT | /api/lab-management/labs/:id/upgrade-plan | :791 | JWT(mw) + SuperAdmin | N/A | Manual plan change |
| GET | /api/lab-management/expiring-trials | :891 | JWT(mw) + SuperAdmin | N/A | Expiring trials |
| POST | /api/lab-management/send-bulk-notifications | :936 | JWT(mw) + SuperAdmin | N/A | Bulk email |

### 1.27 `/api/subscription-plans` → `subscriptionPlans.js` (minimal-server.js:186)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| GET | /api/subscription-plans/ | subscriptionPlans.js:11 | none | N/A | Public active plans |
| GET | /api/subscription-plans/all | :35 | JWT(mw) + SuperAdmin | N/A | All plans |
| POST | /api/subscription-plans/ | :61 | JWT(mw) + SuperAdmin | N/A | Create (`new SubscriptionPlan(req.body)` :67-78) |
| PUT | /api/subscription-plans/:id | :101 | JWT(mw) + SuperAdmin | N/A | Update (`$set: req.body` :109) |
| DELETE | /api/subscription-plans/:id | :137 | JWT(mw) + SuperAdmin | N/A | Delete |
| POST | /api/subscription-plans/seed | :164 | JWT(mw) + SuperAdmin | N/A | Seed |

### 1.28 `/api/payments` → `payments.js` (minimal-server.js:187)

| Method | Full path | Handler | Auth | Tenant | Purpose |
|---|---|---|---|---|---|
| POST | /api/payments/create-order | payments.js:32 | JWT(mw), no role | N/A (self) | Razorpay order or mock "demo" order |
| POST | /api/payments/verify | :116 | JWT(mw), no role | N/A (self) | Verify signature / demo bypass, then upgrade plan |
| GET | /api/payments/history | :204 | JWT(mw) | N/A | Stub: always returns `[]` (:211-217) |

---

## 2. Unused / duplicate routers and middleware

### 2.1 Router files present but NOT mounted
* `back-end/routes/auth-postgres.js` (3 endpoints: POST /login :13, POST /register :158, GET /me :284). Uses `middleware/auth.js` (Postgres). Not mounted in minimal-server.js (`/api/auth` mounts `routes/auth.js` at :152).
* `back-end/routes/labs.js` (4 endpoints: POST /register :13, GET / :157, GET /my-lab :234, PUT /:id/approve :284). Uses `middleware/multiTenant.js` (Postgres `setLabContext`, multiTenant.js:6) and `middleware/auth.js` (`authMiddleware`, which references an undefined `query`, middleware/auth.js:2 vs :63). It is superseded by `labManagement.js`.
* `back-end/routes/utils/backfill-pathology-refs.md` is documentation, not a router.

### 2.2 Duplicate mounts / duplicate routes
* `/api/settings` is mounted twice: `smtp-settings.js` (minimal-server.js:178) and `lab-settings.js` (minimal-server.js:179). The paths do not collide today (`/me/smtp` vs `/me/lab`, `/roles`, `/subscription-info`), but each file has its own `requireAuth` copy.
* `auth.js` declares `GET /users` twice (:829 and :1053) and `GET /users-open` twice (:854 and :1065). The second declarations are unreachable.
* `serviceHeads.js` declares `DELETE /:id` twice (:290 and :321). The second is unreachable.
* `appointments.js` has two booking implementations, `/book-opd` (:121) and `/book-opd-original` (:223).

### 2.3 Duplicate middleware implementations
| File | Export | Backing store | JWT secret fallback | Used by |
|---|---|---|---|---|
| `back-end/middlewares/auth.js` | `authenticateToken`, `authorizeRoles`, `requirePermissions`, `requireOwnership`, `requireAdmin`, `requireDoctor`, `validateUser` | MongoDB (User.findById :17) | `'hospital_management_secret_key_2025_secure_token'` (:14) | minimal-server.js:128 and 15 routers |
| `back-end/middleware/auth.js` | `generateToken`, `verifyToken`, `authMiddleware`, `roleMiddleware`, `permissionMiddleware`, `superAdminOnly` | PostgreSQL (`query` undefined; require commented at :2) | `'your-secret-key-change-in-production'` (:4) | only unmounted auth-postgres.js, labs.js |
| `back-end/middleware/multiTenantMongo.js` | `multiTenantMiddleware`, `checkSubscriptionLimits`, `validateLabOwnership`, `addLabFilter`, `getLabQuery` | MongoDB | n/a | minimal-server.js:129, patients.js:6, pathologyBooking.js:8. `checkSubscriptionLimits`, `validateLabOwnership`, `getLabQuery` are never used by any route (grep) |
| `back-end/middleware/multiTenant.js` | Postgres variant | PostgreSQL | n/a | only unmounted labs.js |
| `routes/auth.js:608` local `authenticateToken` | claim-only | none | hardcoded (:617) | auth.js routes |
| `routes/smtp-settings.js:8` / `routes/lab-settings.js:8` `requireAuth` | claim-only copies | none | hardcoded (:12 each) | those files |

`validateUser` (middlewares/auth.js:121) reads `req.user.userId`, but `authenticateToken` in the same file sets `req.user` to a Mongoose doc (:22), which has no `userId`. It is dead or broken (it is not used by any route).

---

## 3. External integrations

| Integration | Where | Real or stub |
|---|---|---|
| Email (nodemailer `^7.0.6`, package.json:54) | `back-end/utils/mailer.js:43-95` `sendEmail()` | **Real**: uses a per-user SMTP config (decrypted with `utils/secure.js`) or env `SMTP_*`/`EMAIL_*`. It returns false silently when nothing is configured (:75-78). |
| Email placeholder transporter | `mailer.js:10-21` (`your@gmail.com` / `your-app-password`, `rejectUnauthorized:false`) and `sendRegistrationMail` (:24-40) | **Dead / stub**. The function is exported but not used by any route. |
| Email senders (endpoints) | auth.js register (:169), invite (:355), forgot (:690), request-reset-approval (:757), users/:id (:933), test-email (:806); labManagement register (:155), trial notification (:680), upgrade (:843), bulk (:970); selfRegistration (:88, :153) | Real, if SMTP is configured |
| Razorpay | `payments.js:9-25` | **Effectively stub**. `razorpay` is not in package.json or node_modules, so `require('razorpay')` throws and `razorpay` stays null. Every create-order returns a mock `order_demo_*` (:55-69), and verify accepts any `order_demo_*` id without a signature (:140-148). In addition, every handler requires `user.labCode` (:39, :130, :207), but `models/User.js` has no `labCode` field, so all three endpoints return 400 "Lab not found". |
| WhatsApp | Frontend only: `src/app/core/services/whatsapp.service.ts:63, :238` builds `https://wa.me/...` links | Client-side deep link only. No server-side API, no Twilio/Meta integration (no backend matches for whatsapp/twilio/sms). |
| SMS | none found | n/a |
| PostgreSQL | `back-end/config/postgres.js`, used only by unmounted files | Unused |

---

## 4. Findings

All findings have status **STATIC (not runtime verified)**.

### API-001: Unauthenticated admin password reset, bypassable key check
* **Severity:** P0
* **Expected:** No unauthenticated endpoint can reset a privileged password. Any emergency key must come from a required secret, compared in constant time.
* **Actual:** `POST /api/auth/reset-admin-password` has no auth. The check is `if (adminKey !== process.env.ADMIN_RESET_KEY && adminKey !== 'EMERGENCY_RESET_2024')`. This allows (a) the hardcoded key `EMERGENCY_RESET_2024`, and (b) **omitting `adminKey` entirely** when `ADMIN_RESET_KEY` is unset (`undefined !== undefined` is false). The committed `.env` does not define `ADMIN_RESET_KEY`. The endpoint then sets any `newPassword` (no validation) on the first `role:'Admin'` user and returns that user's email. Per API-007, the `Admin` role sees all users globally.
* **Evidence:** back-end/routes/auth.js:765-797 (key check :770, `findOne({role:'Admin'})` :775, password set :783, email returned :789); .env keys (no ADMIN_RESET_KEY).
* **Fix:** Delete the endpoint. Recovery should be a CLI script run on the server. If it must stay, require `ADMIN_RESET_KEY` at startup, use `crypto.timingSafeEqual`, rate limit it, and never return the email.

### API-002: NoSQL operator injection in password reset / invite flows (account takeover)
* **Severity:** P0
* **Expected:** Token and email inputs are coerced to strings. Query filters never accept operator objects.
* **Actual:** `express.json()` (minimal-server.js:23) accepts objects. No `sanitizeFilter` or mongo-sanitize is configured anywhere (grep found nothing).
  * `/reset-password` runs `User.findOne({ passwordResetToken: token, passwordResetExpires: {$gt: now} })` with raw `token`. A body of `{"token":{"$ne":null},"newPassword":"x"}` resets the password of any user who has a live token.
  * `/create-password` has the same pattern and also sets `isActive=true`.
  * `/forgot-password` runs `User.findOne({ email })` with raw `email` (`{"$regex":"^super"}` matches an arbitrary user) and saves a fresh token for that user **before** sending mail.
  * Chain: forgot-password with an operator object plants a token on the target, then reset-password with `$ne` takes over that account (including SuperAdmin).
* **Evidence:** back-end/routes/auth.js:674-680 (forgot), :703-710 (reset), :721-730 (create), :742-744 (request-reset-approval, same `findOne({email})`).
* **Fix:** `String(token)`, `String(email).trim().toLowerCase()`. Enable `mongoose.set('sanitizeFilter', true)` globally. Store only SHA-256 hashes of reset tokens and compare hashes. Add a per-IP/email rate limit.

### API-003: Unauthenticated read/modify/delete of patient PII across all labs
* **Severity:** P0
* **Expected:** Every patient-data endpoint requires auth and filters by `labId`.
* **Actual:**
  * `PUT /api/patients/:id` and `DELETE /api/patients/:id` have no middleware (the rest of patients.js uses `authenticateToken, multiTenantMiddleware`).
  * `GET /api/appointments/list` is unauthenticated and populates patient `phone, aadharNo, address`.
  * `/api/pathology-booking/*` is unauthenticated except `/patients/search`, which exposes patient by id, patient creation, and booking list/detail/print/payment/status.
  * `GET /api/self-registration/recent` returns the latest self-registrations (name, phone, address) for all labs.
* **Evidence:** back-end/routes/patients.js:446, :452, :519, :745, :751, :791; appointments.js:483, :556-557 (populate incl. aadharNo); pathologyBooking.js:62, :67, :93, :215, :368, :413, :446, :521, :595; selfRegistration.js:266-274.
* **Fix:** Apply `authenticateToken, multiTenantMiddleware` at the mount for `/api/patients`, `/api/appointments`, `/api/pathology-booking`. Add `labId` to every query (use `getLabQuery(req, ...)` from multiTenantMongo.js:236). Remove `/self-registration/recent` or protect it and scope it by lab.

### API-004: Pathology result reports fully unauthenticated (create/read/update/delete)
* **Severity:** P0
* **Expected:** Medical results are readable or editable only by authenticated staff of the owning lab.
* **Actual:** `/api/pathology-reports` is mounted with no middleware, and the router has no auth. It uses a raw `MongoClient` on the `reports` collection, so Mongoose schemas and middleware are bypassed. The collection has no `labId`. Anyone can list all reports, fetch by receipt/registration/id, alter results (`PUT /:id`), delete (`DELETE /:id`), and run the bulk `admin/repair-links`.
* **Evidence:** minimal-server.js:170; back-end/routes/pathologyReports.js:3-9, :295, :634, :947, :1029, :1201, :1378, :1538, :1628.
* **Fix:** Mount with `authenticateToken, multiTenantMiddleware`. Add `labId` to stored reports and to every filter. Restrict PUT/DELETE/admin to roles. Move to the Mongoose model.

### API-005: Unauthenticated cross-lab financial reports
* **Severity:** P0
* **Expected:** Cash and revenue reports are authenticated, role-restricted, and lab-scoped.
* **Actual:** Seven `/api/reports/*` endpoints sit before `router.use(authenticateToken)`: consolidated-opd, central-opd-registration, daily-opd, daily-pathology, monthly-opd, daily-cash, daily-cash/overall-total. The source comment says "No auth required for testing". reports.js has zero references to `labId`, although `PathologyInvoice` has one. `/api/dashboard/*` (revenue/patient stats, today's patient names) is also unauthenticated. So are the `/api/pathology-invoice/reports/*` routes, which are authenticated but not lab-scoped (see API-008).
* **Evidence:** back-end/routes/reports.js:13-14, :118, :306, :379, :463, :552, :818, :878 (auth starts here); dashboard.js:9, :204, :273, :350-362, :402.
* **Fix:** Move `router.use(authenticateToken)` to the top of reports.js, add `multiTenantMiddleware`, filter every aggregation by `labId`, and protect dashboard.js the same way.

### API-006: Secrets committed to git; default credentials force-reset on every boot
* **Severity:** P0
* **Expected:** `.env` is untracked. No default privileged credentials exist. Startup never overwrites passwords.
* **Actual:**
  * `.env` is tracked (`git ls-files` lists `.env`; commits da306ec, 7b88386, e4468a6). It contains non-empty `MONGODB_URI`, `JWT_SECRET`, `SUPERADMIN_PASSWORD`, `ADMIN_PASSWORD` (values not reproduced here).
  * `ensureDefaultUsers()` runs on every start (minimal-server.js:97). It creates or **resets** the SuperAdmin and Pathology passwords to env values, with the hardcoded fallbacks `SuperAdmin@123` / `pathology123`, and re-activates them.
  * It also creates a global `Admin` (`admin123` fallback) with `labId:null`.
* **Evidence:** .env (tracked); back-end/utils/ensure-default-users.js:10-13, :20-22, :48-52, :57-73; minimal-server.js:82, :97.
* **Fix:** Rotate the MongoDB credentials, JWT secret and all default passwords now. Remove `.env` from git and purge it from history. Make default-user seeding a one-time CLI script that never resets existing passwords.

### API-007: Privilege escalation, lab tenant to global `Admin`, plus reset-token disclosure
* **Severity:** P0
* **Expected:** Lab-level admins cannot create roles with platform-wide power. User listings never expose secrets.
* **Actual:**
  * Anyone can self-register a lab (public, auto-approved; API-032) and become `LabAdmin`.
  * LabAdmin's blocked list for `/register` and `/invite-user` is only `['SuperAdmin','LabAdmin']`, so a LabAdmin can create role `Admin`.
  * `Admin` is treated as platform-wide in many places: `GET /api/auth/users` returns **all users of all labs**; `requireAdmin`/`requireOwnership` treat Admin like SuperAdmin; `User.hasPermission/hasAnyPermission` grant Admin everything.
  * `User.toJSON` strips only `password`, so `/users` output includes `passwordResetToken`/`passwordResetExpires`. Those can be fed to `/create-password` or `/reset-password` to take over other labs' pending admins or any user mid-reset.
  * `/invite-user` also returns the created user's `passwordResetToken` in its response.
  * Role is free text (User.js:28-33, "No enum restriction").
* **Evidence:** labManagement.js:16, :84-86, :124-138; auth.js:54-61, :235-242, :363-367, :836-838; middlewares/auth.js:74, :100; models/User.js:28-33, :206-222, :245-249.
* **Fix:** Use an explicit allow-list of lab-creatable roles. Never let `Admin` be global; scope it by `labId` in every check. Add `passwordResetToken`, `passwordResetExpires`, `smtpSettings` to `toJSON` removal (or `select:false`). Remove the token from the invite response.

### API-008: Systemic missing tenant isolation (cross-lab data leakage)
* **Severity:** P0
* **Expected:** All tenant data carries `labId`, and every read/write is filtered by `req.labId`.
* **Actual:**
  * Only User, Patient, PathologyInvoice and PathologyRegistration models have `labId`. Appointments, prescriptions, reports, pathology reports, bookings, doctors, departments, rooms, inventory, test catalog, category/service heads (prices), prefixes, counters and audit logs are global.
  * Even in the mount-protected routers, only `create` and `list` filter by lab. Receipt lookup, edit, delete, revenue reports and counters are not scoped: pathologyInvoice.js:657, :1057, :1222, :1345, :1476-1649; pathologyRegistration.js:139, :901, :941, :994.
  * `GET /api/audit-logs/recent` returns all logs, which contain before/after snapshots of patient documents (e.g. patients.js:211), to any authenticated user.
  * `multiTenantMiddleware`'s `req.query.labId` injection is a no-op on Express 5 (multiTenantMongo.js:74-75).
  * Counted: 210 of 278 endpoints touch tenant data without labId filtering.
* **Evidence:** grep `labId` across models (only 4 files); grep `labId` per route file (0 in appointments, auditLogs, categoryHeads, counter-management, dashboard, departments, doctor-room-directory, doctors, inventory, pathology, pathologyMaster, pathologyReports, prefixes, prescriptions, reports, rooms, serviceHeads); auditLogs.js:53.
* **Fix:** Add `labId` (required, indexed) to every tenant model with a migration. Enforce it centrally with a Mongoose plugin that injects `labId` into every query from AsyncLocalStorage, plus `validateLabOwnership` for `:id` routes. Mount all tenant routers with `authenticateToken, multiTenantMiddleware`. Make counters per-lab.

### API-009: Hardcoded JWT / encryption secret fallbacks
* **Severity:** P1
* **Expected:** The app refuses to start without `JWT_SECRET`. There is no literal fallback.
* **Actual:** The literal `'hospital_management_secret_key_2025_secure_token'` is used for signing and verifying when the env var is missing: middlewares/auth.js:14, routes/auth.js:183, :474, :617, :637, smtp-settings.js:12, lab-settings.js:12. It is also the fallback SMTP-password encryption key at utils/secure.js:7. middleware/auth.js:4 uses `'your-secret-key-change-in-production'`. With the fallback active, anyone can forge `{userId, role:'SuperAdmin'}` tokens. The claim-only verifiers trust `role` directly (API-010). The current `.env` does set JWT_SECRET, but `.env` is in git (API-006).
* **Evidence:** as listed.
* **Fix:** Load the secret once in a config module and throw if it is missing or shorter than 32 bytes. Use a separate `EMAIL_SECRET`.

### API-010: Claim-only JWT verification (no DB / isActive / role refresh)
* **Severity:** P1
* **Expected:** Every request re-validates that the user exists, is active, and holds the current role and lab.
* **Actual:** `routes/auth.js` defines its own `authenticateToken` that sets `req.user = decoded` with no DB lookup. All SuperAdmin user-management endpoints (`/users/:id`, `/users/:id/active`, delete, `/register`, `/invite-user`) authorize on the token's `role` claim. Deactivated or deleted users, or users whose role was lowered, keep access until expiry (24h default). The same applies in smtp-settings.js:8-17 and lab-settings.js:8-17 (those re-load the user for some routes). The tokens also lack `iss`/`aud` and revocation.
* **Evidence:** back-end/routes/auth.js:608-623, :479-483; smtp-settings.js:8-17; lab-settings.js:8-17.
* **Fix:** Use the DB-backed `middlewares/auth.js` `authenticateToken` everywhere and delete the local copies. Add a `tokenVersion` on User for revocation.

### API-011: Unsafe file uploads (no type/size limits, role check after write, SVG allowed, public static serving)
* **Severity:** P1
* **Expected:** Uploads are validated (MIME sniffing, extension allow-list, size limit) before writing, written only after authorization, never served as active content, and served with `Content-Disposition`/`nosniff`.
* **Actual:**
  * The `auth.js` multer has no `fileFilter` and no `limits`, and it keeps the client extension (`.html`, `.svg`, ...).
  * `upload.single('image')` runs **before** the SuperAdmin check, so any valid token can write arbitrary files to `back-end/uploads/users`.
  * `doctors.js` allows `svg` (script-capable). It checks the extension and the client MIME string only, and `POST /api/doctors` has no role check.
  * `/uploads` is served publicly from both `uploads/` and `back-end/uploads/` on the SPA origin. The result is stored XSS / HTML hosting.
* **Evidence:** back-end/routes/auth.js:17-25, :578-581, :1033-1036; doctors.js:26-42 (svg :33), :285; minimal-server.js:27-28.
* **Fix:** Put the role check before multer. Add `limits.fileSize`. Allow only jpg/png/webp, verified by magic bytes. Generate the extension server-side. Drop SVG. Serve uploads with `X-Content-Type-Options: nosniff` and `Content-Disposition: attachment`, or from a separate domain/bucket.

### API-012: Payments: demo bypass grants paid plans for free, client-controlled plan/amount, endpoints non-functional
* **Severity:** P1
* **Expected:** Orders are created server-side from the plan price. Verification checks the gateway signature and the order-to-plan binding. Subscription changes come only from verified payments or webhooks.
* **Actual:**
  * `razorpay` is not installed, so the gateway is never initialized.
  * `/verify` upgrades the lab to the **client-supplied** `planName`/`billingCycle` whenever `razorpay_order_id` starts with `order_demo_`, with no signature. This is unconditional, even in production mode.
  * `amount` comes from the client (:34, :73).
  * The signature comparison is not constant-time (:157), and the order is never persisted or bound to a plan.
  * Every endpoint first requires `user.labCode`, which does not exist on User, so all requests currently 400.
  * `/history` is a hardcoded stub.
* **Evidence:** back-end/routes/payments.js:10-25, :34, :39, :55-69, :73, :140-148, :157, :179-197, :211-217; models/User.js (no labCode).
* **Fix:** Use `user.labId`. Compute the amount from `SubscriptionPlan`. Persist orders. Remove demo mode outside `NODE_ENV=development`. Use `timingSafeEqual`. Add a Razorpay webhook with signature verification. Restrict to LabAdmin.

### API-013: Unauthenticated mutation of shared master data and one-off migration endpoints
* **Severity:** P1
* **Expected:** Configuration and price data is writable only by authenticated admins of the owning lab. Migration endpoints are not exposed over HTTP.
* **Actual:** No auth is applied on create/update/delete for:
  * test definitions, categories, units and sample types: pathologyMaster.js:81, :238, :370, :428, :502, :617, :695, :782, :803, :857, :874, :927
  * service heads (prices): serviceHeads.js:186, :241, :290, :355
  * category heads: categoryHeads.js:65, :107, :159, :192
  * prefixes: prefixes.js:48, :69, :89
  * rooms: rooms.js:84, :123, :163, :179
  * doctor-room directory: doctor-room-directory.js:110, :190, :252
  * pathology tests: pathology.js:67, :200, :241
  * departments: departments.js:21, :70
  * doctors fix-names via GET: doctors.js:48
  * a hardcoded test that bulk-updates "Rahi Yadav" appointments: appointments.js:18-44

  These collections are global, so one anonymous request alters data for every lab.
* **Evidence:** as listed; minimal-server.js:163-176 (no mount middleware).
* **Fix:** Mount these routers with `authenticateToken, multiTenantMiddleware` and role checks. Delete the test and migration endpoints, or move them to CLI scripts.

### API-014: Public user directory
* **Severity:** P1
* **Expected:** The user list is authenticated and lab-scoped.
* **Actual:** `GET /api/auth/users-open` (declared twice) returns username, email, role, name, phone and isActive of **every** user in every lab, without auth. This feeds credential stuffing and the reset-takeover chain in API-002.
* **Evidence:** back-end/routes/auth.js:852-861, :1065-1076.
* **Fix:** Remove it, or require auth and filter by `labId`.

### API-015: Audit logs readable by any authenticated user, all labs
* **Severity:** P1
* **Expected:** Audit logs are restricted to admins and scoped by lab.
* **Actual:** `router.use(authenticateToken)` only. There is no role check, and `AuditLog.find({})` returns up to 2000 entries containing before/after documents (patient PII, invoices).
* **Evidence:** back-end/routes/auditLogs.js:7, :10-48, :50-53; examples of PII in logs: patients.js:211, :540, :814.
* **Fix:** Require an admin role, add `labId` to AuditLog, filter by it, and redact PII in diffs.

### API-016: NoSQL injection leaks an arbitrary patient record (pathology-booking create patient)
* **Severity:** P1
* **Expected:** `phone` is coerced to a string before querying.
* **Actual:** The unauthenticated `POST /api/pathology-booking/patients` validates `!phone` only, then runs `Patient.findOne({ phone })`. With `{"phone":{"$ne":null},...}` it matches an arbitrary patient and returns `_id, patientId, firstName, lastName, phone` in the 400 response. Iterating with `$gt`/`$regex` enumerates all patients across labs.
* **Evidence:** back-end/routes/pathologyBooking.js:93-121.
* **Fix:** `String(phone).trim()` before querying. Enable `sanitizeFilter`. Add auth and a lab scope.

### API-017: Counter manipulation by any authenticated user
* **Severity:** P1
* **Expected:** Only admins can reset or rebuild sequence counters, and only per lab.
* **Actual:**
  * Every `/api/counter-management` mutation requires only a token, with no role check.
  * `reset/:counterName` sets any counter to any value.
  * `sync/:counterName` accepts `collectionName`/`fieldName` from the body.
  * Counters are global, so receipt and UHID numbering for all labs can be corrupted, producing duplicate receipt numbers. Receipt numbers are the lookup keys in API-008.
* **Evidence:** back-end/routes/counter-management.js:76-80, :115, :141-146, :194, :263, :328, :374.
* **Fix:** Add `authorizeRoles('SuperAdmin')`, validate `collectionName` against an allow-list, and make counters per lab.

### API-018: Public self-registration endpoints expose PII and inject HTML into emails
* **Severity:** P1
* **Expected:** Public intake is write-only, rate-limited and escaped. Listing requires lab staff auth.
* **Actual:**
  * The three `GET .../recent` endpoints are public (`/recent` covers all labs).
  * The data lives in a JSON file capped at 200 entries (silent data loss, race conditions).
  * Input is interpolated unescaped into notification email HTML.
  * There is no rate limit or captcha.
* **Evidence:** back-end/routes/selfRegistration.js:14-36, :71-72, :80-88, :229-274.
* **Fix:** Store in Mongo with `labId`, protect the listing, HTML-escape email content, and add a rate limit and captcha.

### API-019: Mass assignment
* **Severity:** P2
* **Expected:** Handlers whitelist updatable fields.
* **Actual:** `req.body` is spread or passed directly into create/update at:
  * appointments.js:829, :851-855
  * prescriptions.js:79, :112
  * reports.js:959, :990
  * pathology.js:217 (unauthenticated)
  * categoryHeads.js:69, :111 (unauthenticated)
  * doctors.js:289, :365
  * pathologyMaster.js:86, :244, :433, :508 (unauthenticated)
  * subscriptionPlans.js:67-78, :109
  * auth.js:873/:897: SuperAdmin `PUT /users/:id` lets the caller set `labId`, `role`, `passwordResetToken`, `smtpSettings`, `isActive`, `permissions`.

  Combined with API-013 this lets anonymous callers set arbitrary fields, including `labId` and status flags.
* **Fix:** Use explicit DTO whitelists (e.g. `pick(req.body, [...])`) or validation schemas (Joi/zod). Use strict schemas.

### API-020: Regex injection / ReDoS from user input
* **Severity:** P2
* **Expected:** User input is escaped before building a RegExp, with length caps.
* **Actual:** Unescaped `new RegExp(input)` or `$regex: input` appears at:
  * patients.js:296, :299, :302-309, :356, :658
  * pathologyBooking.js:20-28
  * categoryHeads.js:17-19 (unauthenticated)
  * doctors.js:108-121 (unauthenticated), :230-245
  * doctor-room-directory.js:24 (unauthenticated)
  * inventory.js:39
  * appointments.js:524 (unauthenticated `/list`)
  * departments.js:146, :156, :190, :202
  * prefixes.js:56 (unauthenticated)

  Catastrophic patterns can pin the MongoDB CPU. Escaping is done correctly in pathologyRegistration.js:763, pathologyMaster.js:815/:885 and pathologyReports.js:696/:704.
* **Fix:** Use one shared `escapeRegex()` helper, cap length at about 64 characters, and prefer anchored prefix search.

### API-021: User enumeration
* **Severity:** P2
* **Expected:** Responses are identical whether or not an account exists.
* **Actual:**
  * `/request-reset-approval` returns "If the email exists..." for unknown emails but "Request sent to SuperAdmin for approval" for known ones.
  * Lab registration returns 409 "A user with this email already exists".
  * `/register` and `/invite-user` reveal duplicates (lower risk, authenticated).
  * `/users-open` (API-014) lists every user outright.
* **Evidence:** back-end/routes/auth.js:745, :760; labManagement.js:53-59.
* **Fix:** Return a uniform message and add rate limits.

### API-022: Weak credential handling
* **Severity:** P2
* **Expected:** Reset tokens are hashed, there are password policy and rate limits, and passwords are never emailed in plaintext.
* **Actual:**
  * Reset and invite tokens are stored in plaintext (auth.js:678-680, :305-321; labManagement.js:120-137).
  * There is no password strength check on change/reset/create (auth.js:651, :707, :726) beyond the schema `minlength: 6` (User.js:26).
  * `/register` and `PUT /users/:id` email the plaintext password (auth.js:157, :170, :925, :935).
  * `/register` returns a JWT for the **newly created** user to the creator (auth.js:181-192), which allows impersonation.
  * There is no rate limiting or lockout on `/login` or `/forgot-password` (no rate-limit/helmet in minimal-server.js).
  * `PUT /profile` changes the password without the current password (auth.js:536-541).
* **Fix:** Hash tokens, use invite links only, drop the token from the `/register` response, add express-rate-limit and helmet, and enforce a password policy.

### API-023: Debug / test endpoints exposed in production
* **Severity:** P2
* **Expected:** No debug routes in production.
* **Actual:**
  * `GET /test` reports whether secrets are set (minimal-server.js:139-149).
  * `GET /__static-check` reveals the filesystem path (:56-60).
  * `GET /api/auth/__routes` (auth.js:1079).
  * `GET /api/appointments/test` (appointments.js:12).
  * `GET /api/pathology-invoice/test` and `/test-data`, which returns real registrations (pathologyInvoice.js:13, :19-30).
  * `GET /api/pathology-registration/test` (pathologyRegistration.js:12).
  * GET-based migrations: pathologyInvoice.js:63, doctors.js:48.
* **Fix:** Remove them, or guard with `NODE_ENV==='development'` plus SuperAdmin.

### API-024: Permissive CORS
* **Severity:** P2
* **Expected:** CORS is restricted to `CORS_ORIGIN`.
* **Actual:** `app.use(cors())` allows any origin. The `CORS_ORIGIN` key in `.env` is never read.
* **Evidence:** minimal-server.js:21.
* **Fix:** `cors({ origin: process.env.CORS_ORIGIN.split(',') })`.

### API-025: Public lab signup auto-approved with active trial
* **Severity:** P2
* **Expected:** Signup is verified (email ownership, captcha), and approval is gated if the business requires it.
* **Actual:** `POST /api/lab-management/register` creates an approved lab with an active 10-day trial and a LabAdmin, with no captcha or rate limit. The SuperAdmin approve/reject endpoints therefore never apply (they filter `approvalStatus:'pending'`, labManagement.js:356, :416). This is the entry point for the API-007 chain.
* **Evidence:** back-end/routes/labManagement.js:16, :71-90.
* **Fix:** Add a captcha and rate limit. Decide whether approval should be pending by default.

### API-026: Missing input validation generally
* **Severity:** P2
* **Expected:** Schema validation on all bodies and params (ObjectId format, types, lengths).
* **Actual:**
  * No validation library is used.
  * `findById(req.params.id)` is called on arbitrary strings, which raises CastErrors returned as `error.message` to clients (e.g. labManagement.js error payloads `error: error.message` :204, :292).
  * `JSON.parse` on body fields without try/catch (doctors.js:293-298).
  * The custom role `permissions` array is unvalidated (lab-settings.js:306).
  * Error messages leak internals (e.g. `'Login failed: ' + error.message`, auth.js:524).
* **Fix:** Add zod/Joi validators per route, ObjectId validation middleware, and a generic error response.

### API-027: Lab settings stored per user, not per lab
* **Severity:** P3
* **Expected:** Lab branding and numbering live on the Lab document.
* **Actual:** `POST /api/settings/me/lab` writes `me.labSettings` on the User, so different users of the same lab get different settings. A `Pathology` role user may also write it (:37).
* **Evidence:** back-end/routes/lab-settings.js:37, :44, :86.
* **Fix:** Move to `Lab.settings` and restrict to LabAdmin.

### API-028: Stubs, hardcoded and broken responses
* **Severity:** P3
* **Expected:** Production endpoints return real data or 501.
* **Actual:**
  * `/api/payments/history` always returns `[]` (payments.js:211-217).
  * `GET /api/lab-management/labs/:id` stats are wrong: it counts users by `labCode` and patients/reports globally (labManagement.js:485-488).
  * `/api/settings/subscription-info` depends on a nonexistent `labCode` (lab-settings.js:100-111).
  * The service-heads seed list is intentionally empty (serviceHeads.js:5-7).
  * mailer.js has a placeholder transporter with `your@gmail.com` and `rejectUnauthorized:false` (mailer.js:10-21).
  * The appointments test endpoint targets a specific named patient (appointments.js:18-26).
* **Fix:** Implement or remove these.

### API-029: Duplicate / dead code paths
* **Severity:** P3
* **Expected:** One implementation per concern.
* **Actual:**
  * Duplicate routes: auth.js:1053/:1065, serviceHeads.js:321.
  * Duplicate mounts on `/api/settings` (minimal-server.js:178-179).
  * Unmounted Postgres routers and middleware with a broken `query` reference (middleware/auth.js:2, :63; multiTenant.js:6).
  * Two auth middleware folders (`middleware/` vs `middlewares/`).
  * Unused `checkSubscriptionLimits`/`validateLabOwnership`/`getLabQuery` (multiTenantMongo.js:97-245).
  * `multiTenantMiddleware`'s `req.query.labId` write is a no-op under Express 5 (multiTenantMongo.js:74-75).
* **Fix:** Delete the Postgres code, consolidate into one `middlewares/` folder, and actually use `validateLabOwnership`/`getLabQuery`.

---

## 5. P0/P1 index

| ID | Sev | Title | Primary evidence |
|---|---|---|---|
| API-001 | P0 | Unauthenticated reset-admin-password, hardcoded key / missing-key bypass | auth.js:765-797 |
| API-002 | P0 | NoSQL injection in forgot/reset/create-password, account takeover | auth.js:676, :705, :723 |
| API-003 | P0 | Unauthenticated patient PII read/update/delete | patients.js:446, :745; appointments.js:483; pathologyBooking.js:62-595 |
| API-004 | P0 | Pathology reports CRUD fully unauthenticated | pathologyReports.js:295-1628; minimal-server.js:170 |
| API-005 | P0 | Unauthenticated cross-lab financial/OPD reports and dashboard | reports.js:14-818; dashboard.js:9-402 |
| API-006 | P0 | `.env` with secrets in git; default creds reset at boot | .env; ensure-default-users.js:10-73 |
| API-007 | P0 | LabAdmin creates global `Admin`; reset tokens leaked in /users | auth.js:54-61, :836-838; User.js:245-249 |
| API-008 | P0 | Systemic missing tenant isolation (210 endpoints) | models (4 with labId); pathologyInvoice.js:657, :1057, :1345 |
| API-009 | P1 | Hardcoded JWT secret fallbacks | middlewares/auth.js:14; auth.js:183, :474, :617, :637 |
| API-010 | P1 | Claim-only JWT verification, no isActive/role refresh | auth.js:608-623 |
| API-011 | P1 | Unsafe uploads (no filter, role check after write, SVG, public) | auth.js:17-25, :578; doctors.js:33; minimal-server.js:27-28 |
| API-012 | P1 | Payments demo bypass / client-set plan / broken labCode | payments.js:140-148, :39 |
| API-013 | P1 | Unauthenticated master-data mutation and migrations | pathologyMaster.js, serviceHeads.js, rooms.js, etc. |
| API-014 | P1 | Public user directory `/users-open` | auth.js:854, :1065 |
| API-015 | P1 | Audit logs readable by any user, all labs | auditLogs.js:7, :53 |
| API-016 | P1 | NoSQL injection leaks patient via pathology-booking | pathologyBooking.js:107-119 |
| API-017 | P1 | Any user can reset global counters | counter-management.js:141-146 |
| API-018 | P1 | Public self-registration PII listing + email HTML injection | selfRegistration.js:266, :80-88 |
