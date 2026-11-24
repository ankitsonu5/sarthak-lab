# Phase 1: Frontend Module Inventory (static audit)

**Scope:** Angular 20 frontend in `src/` (routing root `src/app/app-routing-module.ts`). Read-only static review. Nothing was run. Every claim is from source and cites `file:line`. All paths below are relative to `src/app/` unless they start with `src/` or `public/`.

**Approximate counts**
- NgModules: **44** (including routing modules). Lazy feature modules: **13 top-level** (auth, dashboard, appointments, billing, reception, setup, lab-setup, cash-receipt, pathology (loaded twice), reporting, inventory, roles, super-admin) plus **5 nested** under setup (doctors, prefixes, category-heads, lab-setup, setup/pathology). There are also **3 orphan modules** (departments, rooms, doctor-room-directory).
- Routed URL patterns: **about 105** (about 75 if each `/pathology/*` page is not counted again as `/pathology-module/*`). They map to **about 70 distinct routed components**. 11 of the routes point to `NotAvailableComponent` placeholders.
- Components (`@Component`, excluding spec files): **97**.
- `@Injectable` classes: **46**. That is about 36 services, plus 4 guards, 2 interceptors, 1 resolver, 1 debug util and 2 misc.

---

## 0. Root routing and guards

| Prefix | Loads | Guards | data | Evidence |
|---|---|---|---|---|
| `/` | redirect to `/auth/login` | none | none | app-routing-module.ts:15 |
| `/auth` | AuthModule | none | none | app-routing-module.ts:17-18 |
| (protected shell) | ProtectedLayoutComponent | AuthGuard | none | app-routing-module.ts:22-24 |
| `/dashboard` | role redirect (empty children) | RoleDashboardGuard | none | app-routing-module.ts:27-33 |
| `/dashboard/admin` | DashboardModule | RoleDashboardGuard, SubscriptionGuard | expectedRole: 'Admin' | app-routing-module.ts:35-38 |
| `/dashboard/pathology` | PathologyDashboardComponent (eager) | RoleDashboardGuard, SubscriptionGuard | expectedRole: 'Pathology' | app-routing-module.ts:41-44 |
| `/appointments` | AppointmentsModule | SubscriptionGuard | none (no role check) | app-routing-module.ts:51-53 |
| `/billing` | BillingModule | SubscriptionGuard | none | app-routing-module.ts:56-58 |
| `/reception` | ReceptionModule | SubscriptionGuard | none | app-routing-module.ts:61-63 |
| `/setup` | SetupModule | RoleGuard, SubscriptionGuard | roles: Admin, LabAdmin | app-routing-module.ts:66-69 |
| `/lab-setup` | LabSetupModule | RoleGuard, SubscriptionGuard | roles: Admin, LabAdmin | app-routing-module.ts:73-76 |
| `/cash-receipt` | CashReceiptModule | RoleGuard, SubscriptionGuard | roles: Admin, SuperAdmin, Pathology, LabAdmin, Receptionist | app-routing-module.ts:79-82 |
| `/pathology-module` | PathologyModule | RoleGuard, SubscriptionGuard | roles: Pathology, Admin, LabAdmin, Technician, Receptionist | app-routing-module.ts:85-88 |
| `/pathology` | **same** PathologyModule | RoleGuard, SubscriptionGuard | same roles | app-routing-module.ts:91-94 |
| `/reporting` | ReportingModule | SubscriptionGuard | none | app-routing-module.ts:97-99 |
| `/inventory` | InventoryModule | SubscriptionGuard (+AuthGuard per child) | none | app-routing-module.ts:102-104 |
| `/profile` | UserProfileComponent | (AuthGuard from shell) | none | app-routing-module.ts:107-108 |
| `/roles` | RolesModule | RoleGuard, SubscriptionGuard | roles: SuperAdmin, LabAdmin, Admin | app-routing-module.ts:111-114 |
| `/super-admin` | SuperAdminModule | RoleGuard | roles: SuperAdmin | app-routing-module.ts:117-120 |
| `/public/self-register/:labCode` | SelfRegisterComponent (standalone) | none (public) | none | app-routing-module.ts:125-126 |
| `/unauthorized`, `/404`, `**` | Unauthorized / NotFound | none | none | app-routing-module.ts:129-134 |

**How the guards behave**
- `RoleGuard` checks `data.roles` against `user.role`, then `data.permissions` (core/guards/role.guard.ts:28-42).
- `RoleDashboardGuard` sends Pathology, LabAdmin, Technician, Receptionist and Doctor to `/dashboard/pathology`, SuperAdmin to `/super-admin/dashboard`, Admin to `/dashboard/admin` and **Pharmacy to `/pharmacy`, which does not exist** (core/guards/role-dashboard.guard.ts:36-52, 71-76).
- `SubscriptionGuard` reads the `user` object from localStorage on the client (core/guards/subscription.guard.ts:55-60).
- The `allowedRoutes` permission configured in Roles → Permissions only filters the **sidebar** (core/sidebar/sidebar.ts:332-356). No guard enforces it.
- The `AuthInterceptor` is registered in CoreModule (core/core-module.ts:22). It adds `Authorization: Bearer` and logs the user out on a 401 (core/interceptors/auth.interceptor.ts:18-25).

---

## 1. Feature modules and pages

Legend: **Svc** = Angular services injected (names as grepped from constructors). **API** = backend endpoints, relative to `environment.apiUrl`.

### 1.1 Auth: `/auth` (auth/auth-module.ts → auth/auth-routing.module.ts)

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /auth/login | auth/login/login.ts | Login | email, password, rememberMe | onSubmit, show/hide password | Auth → POST /auth/login (core/services/auth.ts:105) |
| /auth/lab-register | auth/lab-register/lab-register.component.ts | Self-signup for a new lab (tenant) | labName, email, phone, address, city, state, pincode, adminFirstName/LastName/Email/Phone | onSubmit | Direct http POST /lab-management/register (lab-register.component.ts:56-58), with a fallback to `http://localhost:3000/api` |
| /auth/register | redirects to /super-admin/users/create | none | none | none | auth-routing.module.ts:15 |
| /auth/forgot-password | auth/forgot-password/forgot-password.ts | Request password reset | email | send | Auth → POST /auth/forgot-password (auth.ts:199) |
| /auth/reset-password | auth/reset-password/reset-password.ts | Reset password | password, confirm | reset | POST /auth/reset-password (auth.ts:203) |
| /auth/create-password | auth/create-password/create-password.ts | First password for an invited user | password, confirm | create | POST /auth/create-password (auth.ts:207) |

### 1.2 Dashboard: `/dashboard/*`

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /dashboard | none (guard redirect only) | Sends the user to the dashboard for their role | none | none | role-dashboard.guard.ts:36-52 |
| /dashboard/admin | dashboard/dashboard/dashboard.ts (dashboard/dashboard-routing.module.ts:6) | Admin KPIs, trends, weather | trendOffset | switchTrendPeriod, prev/nextWindow, notifications | DashboardService → /dashboard/stats, /dashboard/patient-trends, /dashboard/opd-trends, /dashboard/trends, /dashboard/recent-activities, /dashboard/todays-patients (core/services/dashboard.service.ts:83-119). Also calls external api.open-meteo.com (dashboard.service.ts:162). Other services: Appointment, Doctor, PathologyInvoice, Patient, Prescription, SelfRegistration |
| /dashboard/pathology | pathology/pathology-dashboard/pathology-dashboard.component.ts | Lab KPIs (registrations, pending reports) | none | none | GET /pathology-reports (:562), /pathology-registration/list (:697), /pathology-registration/daily-count (:704). Also PathologyInvoiceService and SelfRegistrationService. **The %-change KPIs are `Math.random()`** (:371-374) |

### 1.3 Appointments: `/appointments`

The module uses its **own inline routes** (appointments/appointments-module.ts:8-12). `appointments-routing.module.ts`, which holds the RoleGuard and permissions, is never imported, so it is dead code.

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /appointments | appointments/appointment-list/appointment-list.ts | List and filter appointments | search, status, startDate, endDate | newAppointment, editAppointment, cancelAppointment | AppointmentService → GET /appointments, /appointments/:id, /appointments/date-range/:s/:e (core/services/appointment.ts:74-114) |
| /appointments/new, /appointments/edit/:id | appointments/appointment-form/appointment-form.ts | Book or edit an appointment | registrationNumber, departmentId, roomId, appointmentDate, appointmentTime, consultationFee, paymentMethod, reason | findPatient, submit, cancel | AppointmentService; reception PatientService → POST /appointments/book-opd, /departments/list, /rooms (reception/patient.service.ts:377, 467, 506) |

### 1.4 Billing: `/billing`

The module uses **inline routes** (billing/billing-module.ts:7-11). `billing-routing.module.ts`, which redirects `''` to `/cash-receipt/edit-record` and adds a RoleGuard, is never imported, so it is dead code.

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /billing | billing/invoice-list/invoice-list.ts | **Placeholder**: the template is `<p>invoice-list works!</p>` (invoice-list.html:1) | none | none | none |
| /billing/invoice, /billing/:id | billing/invoice-detail/invoice-detail.ts | View and print one invoice | none | printInvoice (window.print) | LabSettingsService, DefaultLabConfigService |

### 1.5 Reception: `/reception` (reception/reception-routing.module.ts)

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /reception, /reception/patient-registration, /reception/patient | reception/patient-registration/patient-registration.component.ts | Register a patient (UHID) | firstName, lastName, gender, age, ageIn, contact, address, aadharNo, bloodGroup, designation, date | onSubmit, onReset, prefillFromAppointment, **navigate to `/reception/opd-registration`, which does not exist** (:748) | reception PatientService → POST /patients/register, GET /patients/latest, /patients/daily-count, /patients/yearly-count (reception/patient.service.ts:141, 204, 566, 578). Also PrefixService → /prefixes |
| /reception/search-patient | reception/search-patient/search-patient.ts | Search, view, edit and delete patients, including self-registrations | searchTerm, uhidSearchTerm, gender/age/date filters | viewPatient (MatDialog), editPatient, confirmDelete, **markSampleCollected (stub: only a snackbar, TODO :1039)**, **createReportForPatient goes to `/pathology-module/pathology-entry`, which does not exist** (:1052) | PatientService → GET /patients/list, /patients/:id, PUT/DELETE /patients/:id (patient.service.ts:274-355). Also SelfRegistrationService → /self-registration/* |
| /reception/test | reception/test-page.component.ts | **Debug test page** shipped in production routing (reception-routing.module.ts:13) | none | none | none |

### 1.6 Setup: `/setup` (setup/setup-routing.module.ts). Roles: Admin, LabAdmin

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /setup (redirects), /setup/doctor-registration, /setup/doctors/doctor-registration, /setup/doctors, /setup/doctors/registration | setup/doctors/doctor-registration/doctor-registration.component.ts | Add or edit referring doctors | name, gender, age, dateOfBirth, phone, email, department, specialization, qualification, experience, fee, licenseNumber, street, city, state, zipCode, country, image | onSubmit, resetForm, onImageSelected, removeImage. Also navigates to `/setup/departments/list` and `/setup/doctor-room-directory`, **which are not routed** (:913, :920) | setup DoctorService → POST/PUT /doctors, GET /doctors/check-phone (setup/doctors/services/doctor.service.ts:132-264). DepartmentService → /departments. **Falls back to hardcoded departments if the API fails** (:133) |
| /setup/doctor-list, /setup/doctors/doctor-list, /setup/doctors/list | setup/doctors/doctor-list/doctor-list.component.ts | List doctors | searchCriteria.name/department/gender | viewDoctor, editDoctor, deleteDoctor | GET /doctors/list, DELETE /doctors/:id (doctor.service.ts:75, 280). Also DoctorRoomDirectoryService |
| /setup/doctors/profile/:id | setup/doctors/doctor-profile/doctor-profile.component.ts | Doctor profile | none | editDoctor, goBack | GET /doctors/:id |
| /setup/prefixes/list | setup/prefixes/prefix-list/prefix-list.component.ts | Name prefixes (Mr/Mrs…) | none | addNew, edit, delete | PrefixService → /prefixes (setup/prefixes/services/prefix.service.ts:18-42) |
| /setup/prefixes/new, /setup/prefixes/edit/:id | setup/prefixes/prefix-form/prefix-form.component.ts | Add or edit a prefix | name, gender, isActive | save | POST/PUT /prefixes |
| /setup/category-heads/category-head-registration | setup/category-heads/category-head-registration/category-head-registration.component.ts | Test categories (heads) | categoryName, icon | onSubmit, editCategoryHead, delete | CategoryHeadService → /category-heads list/CRUD/toggle-status (setup/category-heads/services/category-head.service.ts:45-172) |
| /setup/category-heads/service-head | setup/category-heads/service-head/service-head.component.ts | Billable test/service list with prices | category, serviceName, price | addService, saveServices, editService, deleteService | ServiceHeadService → /service-heads, /service-heads/seed (services/service-head.service.ts:52-151) |
| /setup/category-heads/search-service | setup/category-heads/search-service/search-service.component.ts | Search services | searchTerm, selectedCategoryId | editService, deleteService, paging | CategoryHeadService, ServiceHeadService |
| /setup/lab-setup (also at /lab-setup) | see 1.7 | none | none | none | none |
| /setup/pathology (redirects), /setup/pathology/test-database | setup/pathology/test-database/test-database.component.ts | Test definitions list | category filter | addNewTest, editTest, viewTest, deleteTest | setup PathologyService → /pathology-master/test-definitions CRUD (setup/pathology/services/pathology.service.ts:472-506) |
| /setup/pathology/test-master | setup/pathology/test-master/test-master.component.ts | Test categories master | name | onSubmit, editCategory, delete, **navigateToReportTemplates (route commented out)** | /pathology-master/categories CRUD (:285-321) |
| /setup/pathology/test-entry | setup/pathology/test-entry/test-entry.component.ts | Create or edit a test definition (parameters, units, sample type, formula, default/normal values) | name, shortName, category, sampleType, method, instrument, unit, resultType, inputType, defaultResult, groupBy, order, isOptional | addParameter, removeParameter, save formula/option/unit/sample type, onSubmit | /pathology-master/units, /sample-types, /parameters, /test-definitions (:242-506). Also ServiceHeadService |
| /setup/pathology/test-detail/:id | setup/pathology/test-detail/test-detail.component.ts | Test detail and normal values | none | editTest, createSimilarTest, edit normal values | GET /pathology-master/test-definitions/:id |
| /setup/pathology/reference-ranges | setup/pathology/reference-ranges/reference-ranges.component.ts | Age/sex normal values per parameter | searchTerm, NormalValueEditor modal | editNormalValues, editParameterNormalValues. **Edit and save are partly TODO** (:605, :624) | /pathology-master/reference-ranges CRUD (:403-432) |
| /setup/pathology/test-panels | setup/pathology/test-panels/test-panels.component.ts | Panels/profiles list | category | addNew, viewPanel, editPanel, promptDelete | /pathology-master/test-definitions (panels) |
| /setup/pathology/test-panels/new, /:id/edit | setup/pathology/test-panels/test-panel-form/test-panel-form.component.ts | Create or edit a panel | name, shortName, category, sampleType, test picker | submit, cancel, sample type add/delete | PathologyService, ServiceHeadService |
| /setup/pathology/test-panels/:id/view | setup/pathology/test-panels/test-panel-view/test-panel-view.component.ts | View a panel | none | editPanel, goBack | GET test-definition |
| /setup/counters | setup/counters/counter-admin.component.ts | Receipt/lab-number counters | none | refreshCounter, nextCounter, resetCounterPrompt | GET /counter-management/:name, POST /counter-management/reset/:name, POST /counter-management/next/:name (counter-admin.component.ts:66-112) |

### 1.7 Lab setup: `/lab-setup` (setup/lab-setup/lab-setup.module.ts:6-9). Roles: Admin, LabAdmin

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /lab-setup | setup/lab-setup/lab-setup.component.ts | Multi-step lab profile/branding wizard: logo, signature, header/footer notes, disclaimer, numbering prefixes, print layout, custom roles, self-registration link and QR | labName, shortName, phone, altPhone, email, website, city, state, pincode, headerNote, footerNote, reportDisclaimer, labDailyPrefix, labYearlyPrefix, receiptStart, reportStart, resetRule, printLayout {template, showHeader, showFooter, showQr, showRefDoctor} | saveAndPreview, onFileChange (logo/signature), addRole, deleteRole, copySelfRegLink, printSelfRegQR | LabSettingsService → GET/POST /settings/me/lab, DELETE /settings/roles/:name (setup/lab-setup/lab-settings.service.ts:57-126). QR comes from external api.qrserver.com (lab-setup.component.ts:131) |
| /lab-setup/template-setup | setup/lab-setup/report-template.component.ts | Choose report template: classic, modern or professional | reportTemplate (radio) | saveTemplate | POST /settings/me/lab (report-template.component.ts:58) |

### 1.8 Cash receipt (billing UI): `/cash-receipt` (cash-receipt/cash-receipt-routing.module.ts)

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /cash-receipt (redirects), /cash-receipt/register-opt-ipd, /register-opd-ipd, /generate-report | cash-receipt/pathology-detail-form/pathology-detail-form.component.ts (5,267 lines) | Patient lookup, test selection, discount, payment, invoice/receipt creation and printing (barcode and QR on the receipt) | registrationNumber, patient, age, ageIn, contact, address, department, doctor, doctorRefNo, mode (OPD/IPD), serviceCategory, collectionDate, registrationDate, paymentMethod, discount, quantity | onSubmit, addSelectedTests, removeTest, payInvoice, editInvoice, deleteInvoice, viewInvoice, **reprintInvoice / print (window.print and document.write)**, edit audit | POST /pathology-invoice/create (:2632, :2961), PUT /pathology-invoice/:id (:894), GET /pathology-invoice/list (:3152). Also PathologyInvoiceService, CategoryHeadService, ServiceHeadService, DoctorService, PatientService, cash-receipt PathologyService (/pathology, /patients/list, /doctors) |
| /cash-receipt/edit-record | cash-receipt/edit-record/edit-record.ts (2,377 lines) | Invoice records management: list, filter, edit, delete, print | receiptNoTerm, searchTerm, dateFilter, paymentModeFilter, visitModeFilter; edit modal fields patientName, paymentMethod, totalAmount | viewRecord, editRecord, saveRecord, deleteRecord, printRecord, refreshData, paging | GET /pathology-invoice/list?limit=1000000 (:361), /reports/daily-cash (:326), /reports/daily-cash/overall-total (:338). PathologyInvoiceService → PATCH /:id/print, DELETE /pathology-invoice/receipt/:no (services/pathology-invoice.service.ts:118, 237) |
| /cash-receipt/edit-history | cash-receipt/edit-history/edit-history.component.ts | History of receipt edits | qReceipt, qText, qPayment, qVisit | applyFilters, openEditAudit | PathologyInvoiceService |
| /cash-receipt/group-creation, /head-setup, /receive-cash-old-session | shared/components/not-available.component.ts | **Placeholder: "not available"** | none | none | cash-receipt-routing.module.ts:13-15 |

### 1.9 Pathology: `/pathology` **and** `/pathology-module`, the same module loaded twice (pathology/pathology-routing.module.ts)

| URL (both prefixes) | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| …/ (redirects), …/dashboard | pathology/pathology-dashboard/pathology-dashboard.component.ts | Same as /dashboard/pathology | none | none | see 1.2 |
| …/registration, …/register-test-opd, …/register-test-ipd | pathology/registration/registration.component.ts | Lab registration from a paid receipt, sample collection date/time, lab daily/yearly numbers | receiptNumber, registrationNumber, patientName, age, ageIn, gender, department, doctorName, doctorRefNo, roomNumber, addressType, totalAmount, sampleCollectionDate/Time | saveOnly, saveAndProceed, onSubmit | GET /pathology-registration/check-receipt/:no (:555), POST /pathology-registration/create (:996, :1375), GET/PUT /pathology-registration/receipt/:no (:1447, :1484), /pathology-master/test-definitions, /pathology-master/categories, /service-heads. Sets `status: 'SAMPLE_COLLECTED'` (:962) |
| …/test-report, …/report-generation, …/generate-report | pathology/test-report/test-report.component.ts (3,588 lines) | **Result entry and report editor**: search by receipt or lab number, enter results, auto-flag, exclude/hide parameters, save, print, WhatsApp | receiptNo, registrationNo, patientName, age, ageIn, gender, doctorName, doctorRefNo, patientType, reportDate, param.result, param.selectedOptionId, excludeFromPrint, whatsappNumber | searchByReceiptNo, updateAndPrintReport, printReport (goes to /pathology-module/print), openWhatsAppShareModal | POST /pathology-reports (:706), PUT /pathology-reports/:id (:945), GET /pathology-reports/by-receipt/:no (:611, :1155), /pathology-registration/lab-number/:n, /receipt, /yearly, /daily, /registration (:528, :1176-1432), /pathology-invoice/receipt/:no (:1195, :1534), /pathology-master/test/:name (:2067), /pathology-master/test-definitions, /categories, /patients (:2809), /pathology-invoices (:2870). Also PdfGeneratorService, ImageGeneratorService, WhatsAppService |
| …/all-reports | pathology/all-reports/all-reports.component.ts | List of saved reports (OPD) | searchTerm, filters.receiptNo/labYearlyNo/dateFrom/dateTo/month/particularDate, isTodayChecked, whatsappNumber | openViewModal, editReport, printReport, deleteReport (confirm :826), shareOnWhatsApp, refreshReports | GET /pathology-reports (paged, :358-363, :598), GET/DELETE /pathology-reports/:id (:630, :835), /pathology-invoice/receipt/:no (:210) |
| …/all-ipd-reports | pathology/all-ipd-reports/all-ipd-reports.ts | IPD version of all-reports, a near-duplicate | same | same | same, plus /pathology-invoice/receipt-modes (:246) |
| …/reports-records | pathology/reports-records/reports-records.component.ts | Records register and PDF export | fromDate, toDate, categoryFilter, receiptNoFilter, recordTypeFilter | generateReportPDF (html2pdf from CDN :418), printReport | GET /pathology-reports (:189), /pathology-registration/yearly, /daily (:222-226), /appointments (:239), /pathology-master/test-definitions (:468) |
| …/print | pathology/print/pathology-print.component.ts | **Final report print view**: A4, header, QR, results table, flags, signature | none | printReport (window.print). Also loads by `?regNo=` from a QR scan | GET /pathology-reports/by-registration/:regNo (:156), /pathology-registration/receipt, /yearly, /daily, /registration (:231-237). Also LabSettingsService |
| …/scheduled-tests | pathology/scheduled-tests/scheduled-tests.component.ts | Paid invoices waiting for sample collection | search, filterReceiptNo, filterStatus, filterDateRange/From/To | toggleSample, onSampleToggle, submitSamples (**saved only to localStorage**, :285-291), goToRegistration | GET /pathology-registration/list (:296). Also PathologyInvoiceService |
| …/registered-report | pathology/registered-report/registered-report.component.ts | Registered samples and report status | searchTerm, filterReceiptNo, filterRegistrationNo, filterTestName, filterStatus, date range | generateReport, promptDelete, toggleCashEdit | GET /pathology-registration/list (:146), /pathology-reports/exists-bulk (:238), /pathology-reports/exists (:592), DELETE /pathology-registration/receipt/:no (:551), PUT …/cash-edit (:616) |
| …/test-summary | pathology/test-summary/test-summary.component.ts | Test count summary | fromDate, toDate, categoryFilter, searchTerm | generateSummaryPDF (html2pdf from CDN :289), printSummary, CSV blob download (:122) | GET /pathology-reports (:140) |
| …/my-subscription | pathology/my-subscription/my-subscription.component.ts (loadComponent) | Lab subscription and Razorpay payment | billingCycle | subscribeToPlan | GET /settings/subscription-info (:120), /subscription-plans (:137), POST /payments/create-order (:180), POST /payments/verify (:250). Razorpay checkout script (:104) |

### 1.10 Reporting: `/reporting` (reporting/reporting-routing.module.ts)

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /reporting (redirects), /reporting/daily-cash-report | reporting/dailycash/daily-cash-report.component.ts | Daily cash (collection) report | fromDate, toDate, selectedMonth, todayDate | generateReport, printReport, **downloadReport (jsPDF + html2canvas)** | GET /reports/daily-cash (:120), /pathology-invoice/list?limit=10000000 (:145) |
| /reporting/daily-cash-summary | reporting/dailycashsummary/daily-cash-summary.component.ts | Category-wise cash summary | fromDate, toDate, selectedMonth, selectedYear | generateReport, printAuto, downloadPdf (html2pdf from CDN :416) | /pathology-invoice/list?limit=10000000 (:130), /reports/daily-cash (:294). Also CategoryHeadService |
| /reporting/daily-ipd-report, /consolidated-ipd-report, /monthly-ipd-report | NotAvailableComponent | **Placeholder** | none | none | reporting-routing.module.ts:15-17 |

### 1.11 Inventory: `/inventory` (inventory/inventory-routing.module.ts)

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /inventory (redirects), /inventory/manage | inventory/manage-inventory/manage-inventory.component.ts | Reagent/equipment items and batches | name, category, type, unit, minStock, description, batchNo, lotNo, quantity, expiryDate, supplierName, search | createItem, addBatch, selectItem | InventoryService → GET/POST/PUT /inventory/items, POST/GET /inventory/items/:id/batches, consume (inventory/services/inventory.service.ts:44-64) |
| /inventory/stock-expiry | inventory/track-stock-expiry/track-stock-expiry.component.ts | Low stock and expiring batches | days, threshold | refresh | GET /inventory/low-stock, /inventory/expiring-soon (:70-75) |

### 1.12 Roles: `/roles` (roles/roles-routing.module.ts). Roles: SuperAdmin, LabAdmin, Admin

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /roles (redirects), /roles/list | roles/role-list/role-list.component.ts | Lab users list | q | toggleActive, openDelete | RolesService → GET /auth/users or /auth/users-open, PATCH /auth/users/:id/toggle-active, DELETE /auth/users/:id (roles/services/roles.service.ts:53-96) |
| /roles/permissions/:id | roles/user-permissions/user-permissions.component.ts | Per-user sidebar route access (allowedRoutes) | route checkboxes | toggleRoute, toggleAllRoutes, save | PATCH /auth/users/:id/routes (roles.service.ts:61-71) |
| /roles/add | roles/add-role/add-role.component.ts | Create a lab user | firstName, lastName, email, phone, password, role, customRole, profile picture | submit, handleFile, preview | Auth → POST /auth/register, POST /auth/users/:id/profile-picture (roles.service.ts:103). Also LabSettingsService (custom roles) |
| /roles/super-admin | roles/super-admin-dashboard/super-admin-dashboard.component.ts | **Second "SuperAdminDashboardComponent"**: lab KPIs and a payment-methods editor kept in localStorage (:158) | newPaymentMethod.code/name | add/removePaymentMethod, switchTrendPeriod | /pathology-registration/list, /pathology-reports/count-total, /pathology-reports/daily-count (:521-557) |
| /roles/edit-history | roles/edit-history-center/edit-history-center.component.ts | Audit log viewer | date, qAction, qText | load, prev/nextDay | AuditLogService → GET /audit-logs, /audit-logs/recent (services/audit-log.service.ts:18-29) |

### 1.13 Super-admin: `/super-admin` (super-admin/super-admin-routing.module.ts). Role: SuperAdmin

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /super-admin (redirects), /super-admin/dashboard | super-admin/dashboard/super-admin-dashboard.component.ts | All labs (tenants) and approvals | searchQuery, filterStatus, filterPlan | approveLab, rejectLab, viewLabProfile | GET /lab-management/labs (:151), PUT …/:id/approve (:341), PUT …/:id/reject (:370) |
| /super-admin/users | super-admin/user-management/user-management.component.ts | All users across labs | searchQuery, filterRole, filterStatus | toggleUserStatus, deleteUser | GET /auth/users (:47), PATCH …/toggle-active (:105), DELETE /auth/users/:id (:128) |
| /super-admin/users/create | auth/register/register.ts (loadComponent) | Create a user | username, firstName, lastName, email, phone, password, role | onSubmit, resetForm | POST /auth/register |
| /super-admin/subscriptions | super-admin/subscription/subscription.component.ts | Lab subscriptions and trials | searchQuery, filterStatus, filterPlan | extendTrial, upgradeToPaid, sendTrialEndingNotification (email) | GET /subscription-plans, /lab-management/labs, POST …/send-trial-notification, PUT …/extend-trial, PUT …/upgrade-plan (:129-313) |
| /super-admin/plans | super-admin/plans-management/plans-management.component.ts | SaaS plans CRUD | planName, displayName, description, priceMonthly, priceYearly, discountPercent, trialDays, badgeColor, offerText, isPopular, sortOrder, features | savePlan, deletePlan, toggleActive, seedDefaultPlans | /subscription-plans/all, POST/PUT/DELETE /subscription-plans, /subscription-plans/seed (:75-234) |
| /super-admin/lab/:id | super-admin/lab-profile/lab-profile.component.ts | Lab profile and its users | none | approveLab, rejectLab | GET /lab-management/labs/:id, /users, PUT approve/reject (:99-170) |

### 1.14 Profile and public pages

| URL | Component | Purpose | Forms/fields | Actions | Svc / API |
|---|---|---|---|---|---|
| /profile | profile/user-profile.component.ts | My profile, password, **per-user SMTP settings** and test email | firstName, lastName, username, email, phone, currentPassword, newPassword, confirmPassword, smtp host/port/secure/user/pass/from, smtpTestTo | save, uploadPicture, onChangePassword, requestApproval, saveSmtp, sendTest (email) | Auth → GET/PUT /auth/profile, POST /auth/profile/picture, GET/POST /settings/me/smtp, POST /auth/test-email, PUT /auth/change-password, POST /auth/request-reset-approval (auth.ts:146-212) |
| /public/self-register/:labCode | public/self-register/self-register.component.ts | Public patient self-registration form for a lab | firstName, lastName, gender, age, phone, address, city, preferredDate, preferredTime, homeCollection, testsNote | submit | SelfRegistrationService → POST /self-registration/by-code/:labCode (shared/services/self-registration.service.ts:36) |

---

## 2. Disconnected, duplicate and debug code

### 2.1 Components that are not routed or not used
| Item | Evidence |
|---|---|
| `test-dashboard.component.ts` (red "TEST DASHBOARD" banner): no references anywhere | test-dashboard.component.ts:1-23 (0 refs) |
| `reception/test-page.component.ts`: **routed** at `/reception/test` | reception/reception-routing.module.ts:13 |
| `core/components/performance-monitor.component.ts`: 0 refs, with mock metrics | performance-monitor.component.ts:200-203 |
| `reception/patient-modal-new/patient-modal-new.component.ts` (1,758 lines, with "One Rupee" logo printing): 0 refs | patient-modal-new.component.ts:107, 1297 |
| `reception/patient-details-modal/patient-details-modal.component.ts`: 0 refs | :47 |
| `roles/shared/role-edit-dialog.component.ts`: 0 refs | :62 |
| `billing/invoice-list/invoice-list.ts`: placeholder that is routed at `/billing` | billing/billing-module.ts:8; invoice-list.html:1 |
| Reporting: `CentralOpdRegistrationComponent` (UP Govt logo), `ConsolidatedOpdReportComponent`, `DailyOpdReportComponent`, `MonthlyOpdReportComponent` are imported or declared but **have no route** | reporting/reporting-routing.module.ts:3-8 vs routes :13-18 |
| Whole modules never routed: `setup/departments` (DepartmentsModule), `setup/rooms` (RoomsModule), `setup/doctor-room-directory` (DoctorRoomDirectoryModule). They are not referenced in setup-routing.module.ts:8-42 | departments.module.ts:25, rooms.module.ts:24, doctor-room-directory.module.ts:23 |
| Dead routing modules: `appointments/appointments-routing.module.ts` and `billing/billing-routing.module.ts` (the modules use inline routes instead) | appointments-module.ts:8-12; billing-module.ts:7-11 |
| Commented-out setup routes: report-templates, patient-test-entry, report-generation, report-history (the folders do not exist) | setup/pathology/pathology-routing.module.ts:44-57 |
| Unused services: PerformanceService, ReportService (includes the unused `/reports/:id/review`), SafeChangeDetectionService, ChangeDetectionDebugger, NotAvailableRouteResolver | core/services/report.service.ts:86-87 |
| Dead code: `edit-record.loadFromLocalStorage()` and `generateSampleData()` (fake patients "Rajesh Kumar"… in Varanasi, doctor "DR M. SHEKHAR") are never called | cash-receipt/edit-record/edit-record.ts:406-468, 1279-1320 |
| Dead code: `cash-receipt/pathology.service.ts` `getTestsByCategoryAndType` has hardcoded test prices (₹120 to ₹1,500). Its caller `onTestTypeChange` is not bound in the template | cash-receipt/pathology.service.ts:229-430; pathology-detail-form.component.ts:1741 |
| `mockAdminLogin()` is still in the Auth service | core/services/auth.ts:315-331 |

### 2.2 Duplicate implementations
| Duplicate | Evidence |
|---|---|
| `/pathology` and `/pathology-module` both lazy-load PathologyModule. The sidebar uses `/pathology/*` while the code navigates to `/pathology-module/*` (about 30 calls, e.g. all-reports.component.ts:804, test-report.component.ts:783) | app-routing-module.ts:85-96 |
| `dashboards/pathology-dashboard/` (unused) vs `pathology/pathology-dashboard/` (used). Two classes are both named `PathologyDashboardComponent`; the diff is about 285 lines | app-routing-module.ts:9 |
| Two `SuperAdminDashboardComponent` classes: `roles/super-admin-dashboard/` (at /roles/super-admin) and `super-admin/dashboard/` | roles-routing.module.ts:5,15; super-admin-routing.module.ts:3 |
| `dashboard/` (admin) vs `dashboards/` folders | none |
| `app.css` (4 lines, used by app.ts:8) vs `app.component.css` (38 lines, unused) | app.ts:8 |
| Lab setup is routed twice: `/lab-setup` and `/setup/lab-setup` | app-routing-module.ts:73; setup-routing.module.ts:32 |
| Doctor registration and list are each reachable at 3 to 4 URLs | setup-routing.module.ts:10-13; doctors-routing.module.ts:9-26 |
| all-reports vs all-ipd-reports: near-identical 1,450-line components | pathology/all-reports, pathology/all-ipd-reports |
| `deriveStatus()` is implemented 3 times with different logic (print, PDF, editor) | pathology-print.component.ts:1020; pdf-generator.service.ts:159; test-report.component.ts:2289-2320 |
| PathologyService exists twice: `cash-receipt/pathology.service.ts` and `setup/pathology/services/pathology.service.ts` | none |

### 2.3 Sidebar and navigation targets
- **Sidebar** (core/sidebar/sidebar.ts:196-330): every sidebar route resolves to a defined route. However, the "Setup" and "Lab Settings" sections are shown to every lab role, while the routes only allow Admin and LabAdmin, so for example a Technician gets `/unauthorized`.
- **Navigation calls in code to routes that do not exist** (they go to 404):
  - `/pharmacy`: login.ts:106, role-dashboard.guard.ts:50, 75
  - `/reception/opd-registration`: patient-registration.component.ts:748, search-patient.ts:907
  - `/pathology-module/pathology-entry`: search-patient.ts:1052
  - `/setup/departments/*`: doctor-registration.component.ts:913, doctor-list.component.ts:682, department-*.ts
  - `/setup/rooms/*`: department-list.component.ts:285, room-*.ts
  - `/setup/doctor-room-directory`: doctor-registration.component.ts:920, doctor-list.component.ts:689
  - The route preloader also lists `/setup/departments` and `/setup/rooms` (core/services/route-preloader.service.ts:20-21)

---

## 3. Hardcoded values

| Type | Finding | Evidence |
|---|---|---|
| API base (prod) | `apiUrl: 'http://103.181.200.73:3000/api'` is a raw IP over plain HTTP | src/environments/environment.prod.ts:4 |
| Env replacement | **angular.json has no `fileReplacements`**, so `environment.prod.ts` is never used. The production build ships `environment.ts` (`production: false`, `apiUrl: '/api'`). `defaultConfiguration` is `development` | angular.json:57-94; src/environments/environment.ts:2-5 |
| Localhost fallbacks | `environment.apiUrl \|\| 'http://localhost:3000/api'` | lab-register.component.ts:56; super-admin-dashboard.component.ts:151,341,370; lab-profile.component.ts:99-167; subscription.component.ts:267-310; user-management.component.ts:47-128 |
| Localhost log | Console log of `http://localhost:3000/api/pathology-invoice/create` | pathology-detail-form.component.ts:2877 |
| Dev proxy | Proxy to localhost:3000 with `logLevel: debug` | proxy.conf.json |
| Runtime CDN scripts | qrcodejs, JsBarcode, html2pdf, jsPDF and html2canvas loaded from CDNs at runtime, with no SRI | pathology-print.component.ts:751,938; pathology-detail-form.component.ts:3903,3934; reports-records.component.ts:418; test-summary.component.ts:289; daily-cash-summary.component.ts:416; central-opd-registration.component.ts:302-394 |
| Third-party services | api.qrserver.com receives the self-registration link; api.open-meteo.com receives a default location of Varanasi (25.3176, 82.9739); lottie.host is used for animations | lab-setup.component.ts:131; dashboard.service.ts:159-162; delete-confirmation-modal.component.ts:29 |
| Lab name (vendor brand shown to tenants) | "Sarthak Diagnostic Network" / "Sarthak Lab" | lab-name.service.ts:9,22; dashboard.ts:46; pathology-dashboard.component.ts:69; dashboards/…:79; registration.component.ts:81 (`SARTHAK DIAGNOSTIC NETWORK`); roles/super-admin-dashboard.component.ts:28; login.html:10; create-password.html:4; reset-password.html:4 |
| Vendor credit | "Design and Developed by Sarthak Tech" | core/footer/footer.html:3; core/sidebar/sidebar.html:84 |
| Default lab identity | `DEFAULT_LAB_NAME = 'Lab Book Pathology'`, `DEFAULT_LAB_ADDRESS = 'Advanced Diagnostic & Pathology Services'` | core/services/default-lab-config.service.ts:13-14 |
| Government images | `public/upgov.png`, `upgovbg-white.png`, `upremovebg.png`, `onerupee.png`, `Hospital-Care.jpg`, `hospital-bg.jpg`, `logib-bg.jpg` (none referenced in src). `src/app/assets/images/myupgov.png` is used by the unrouted Central OPD report. `onerupeermbg.png` is used by the orphan patient-modal-new | central-opd-registration.component.html:128, .ts:246; patient-modal-new.component.ts:1297 |
| Mock data | Hardcoded fallback doctors ("Dr. John Smith", Mumbai, fee 500/600) if the doctors API fails | pathology-detail-form.component.ts:1461-1500 |
| Mock data | Hardcoded test categories and parameters ("mock data for testing") | cash-receipt/pathology.service.ts:130-155 |
| Clinical fallbacks | **Hardcoded CBC/cholesterol parameters and reference ranges** used when a test is missing from the DB (e.g. HB 13.5-18.0, not sex-specific) | test-report.component.ts:1950-1960 |
| Clinical fallbacks | Hardcoded test-to-category mapping | test-report.component.ts:1758 |
| Departments | Hardcoded departments fallback | doctor-registration.component.ts:133 |
| Fake KPIs | `Math.random()` %-change KPIs | pathology/pathology-dashboard.component.ts:371-374; dashboards/…:364 |
| Fake calendar | Mock calendar events | roles/super-admin-dashboard.component.ts:321 |
| Tax/price | No GST/tax logic found (no matches for gst, tax or 18%). Prices come from service-heads, apart from the dead mock above | none |
| Console noise | **1,644** `console.log/warn/info/debug` calls. The worst files are pathology-detail-form (312), test-report (136), registration (105) and patient-modal-new (101). They log PHI: user object (auth.ts:96), report data (pathology-print.component.ts:167), saved report payload (test-report.component.ts:700). `enableConsoleLogging` is checked only once (roles.service.ts:81) | none |
| TODO/FIXME | dashboard.ts:504 (revenue), search-patient.ts:1039 (sample collection), reference-ranges.component.ts:605, 624 (edit/save) | none |

---

## 4. Report generation

| Aspect | Status | Evidence |
|---|---|---|
| Primary patient report | HTML print view `pathology/print/pathology-print.component.*`, printed with `window.print()`; A4 `@page` injected | pathology-print.component.ts:80-88 |
| PDF (WhatsApp/download) | `PdfGeneratorService.generatePathologyReport` builds HTML, rasterises it with **html2canvas (scale 2.5)** and places PNG images in jsPDF, so the text in the PDF is not selectable | core/services/pdf-generator.service.ts:92-97, 789-890 |
| Other PDFs | jsPDF+html2canvas in daily-cash, daily-opd, consolidated-opd. html2pdf (CDN) in reports-records, test-summary, daily-cash-summary, monthly-opd. Image export in image-generator.service.ts | reporting/*/…component.ts imports; image-generator.service.ts:2 |
| Templates classic/modern/professional | **The selection UI exists and is saved** (report-template.component.html:20-126; lab-settings.service.ts:33) but **nothing renders it**. `reportTemplate` is only copied into an object (pathology-print.component.ts:118-120); the print HTML and PDF generator never branch on it. `printLayout.template` ('classic','compact','minimal') is not used for layout either; only showHeader and showFooter are used (pathology-print.component.html:13,152) | none |
| High/Low flags | Implemented: CSS classes `.high`, `.low`, `.abnormal` on rows (pathology-print.component.html:110-132); status derived from the range (pathology-print.component.ts:1020-1054). There is **no textual H/L marker column**, so the flag is styling only and may not survive B/W printing | none |
| Units | Implemented (pathology-print.component.html:96,115,135) | none |
| Reference ranges | Implemented, multi-line (pathology-print.component.html:117,137). Age/sex-specific selection happens client-side in the editor (`chooseNormalValue`, test-report.component.ts:2628+). Backend `find-for-patient` exists but is unused (setup/pathology/services/pathology.service.ts:430). The range parser splits on '-', so negative or "a - b unit" variants can be misparsed (pathology-print.component.ts:1029-1035) | none |
| Critical values | **Not implemented properly.** The editor uses a heuristic, not configured panic limits: `< min*0.5` or `> max*2` gives 'critical' (test-report.component.ts:2310-2312). The print view collapses 'critical' to 'Abnormal' (pathology-print.component.ts:1015). There is no critical alert or notification workflow | none |
| Lab branding | Logo, lab name, address, header/footer notes, disclaimer and signature image come from lab settings (pathology-print.component.html:15-18,160-171; pdf-generator.service.ts:349-351), with a default microscope SVG (default-lab-config.service.ts:15,68) | none |
| Multi-page | Print view: JS computes page breaks so rows are not split (pathology-print.component.ts:772-825). PDF: slices one tall image across pages, repeating the header and footer images (pdf-generator.service.ts:≈860-890, `addPage` at :874), which can cut through a row | none |
| QR on report | Encodes `${origin}/pathology-module/print?regNo=…` (pathology-print.component.ts:715-716). That route is behind AuthGuard, so **a patient scanning it is sent to the login page**. Registration numbers are sequential | none |
| Signature/verification | Footer always shows **"✓ Electronically Verified"** and "Authorized Signatory / Pathologist" whatever the report state (pathology-print.component.html:155-171) | none |
| WhatsApp | Not an API send. It downloads the PDF and opens `wa.me` with text asking the user to attach the file by hand (core/services/whatsapp.service.ts:178-240, 63) | none |
| Email report | Not found. SMTP settings and a test email exist (auth.ts:182-190), but there is no "email report" action in the report pages | none |

---

## 5. Barcode/sample tracking, verification, release

| Capability | Status | Evidence |
|---|---|---|
| Barcode | **Receipt barcode only**: JsBarcode of receiptNumber or registration number on the cash receipt print (pathology-detail-form.component.ts:3850-3934). There are no sample/tube labels and no per-sample accession ID | none |
| Sample collection | Partial. Registration stores `sampleCollection {date,time}`, `samplesCollected[]` and `status: 'SAMPLE_COLLECTED'` (registration.component.ts:942-962). Sample-type picks in Scheduled Tests are **saved only to browser localStorage** ("backend endpoint not defined yet", scheduled-tests.component.ts:284-291). `markSampleCollected` in search-patient is a **stub** (search-patient.ts:1037-1044) | none |
| Sample states (received/rejected/in-process) | Not implemented. No such states found | none |
| Result verification/approval | **Not implemented.** `reportStatus` is only 'Pending' or 'Completed'. Saving sets 'Completed' straight away (test-report.component.ts:61, 696, 710). `createdBy: 'Current User'` is hardcoded (:698). There is no second-level verify or approve step and no pathologist sign-off. `ReportService.reviewReport` (PATCH /reports/:id/review) exists but is unused (report.service.ts:86) | none |
| Report release/locking | Not implemented. Any allowed role can edit (PUT /pathology-reports/:id, test-report.component.ts:945), reprint or delete (all-reports.component.ts:835) a completed report. There is no release gate before print or WhatsApp, and no amendment/version history for reports (audit logs exist only for receipts and edits: roles/edit-history-center, cash-receipt/edit-history) | none |

---

## 6. Findings

All findings have the status **STATIC (not runtime verified)**.

| ID | Sev | Title | Expected | Actual | Evidence | Recommended fix |
|---|---|---|---|---|---|---|
| FE-001 | P0 | Report claims "Electronically Verified" without any verification | Verification stamp and signatory appear only after a pathologist approves | Always rendered for every report, including unverified ones | pathology/print/pathology-print.component.html:155-171; test-report.component.ts:696 | Add a verify/approve workflow; render the stamp, signature and name only when `verifiedBy/verifiedAt` is set; otherwise show "PROVISIONAL / NOT VERIFIED" |
| FE-002 | P0 | No result verification, approval or release workflow | Entry → technical verify → pathologist approve → release; reports locked after release | Save sets status 'Completed' at once; reports can be edited, printed, shared or deleted freely; unused review API | test-report.component.ts:61,696,710,945; all-reports.component.ts:835; core/services/report.service.ts:86 | Implement report states (Draft/Entered/Verified/Released/Amended) with role checks and backend enforcement; block print/WhatsApp before release; versioned amendments |
| FE-003 | P0 | Production API over plain HTTP to a raw IP, and the prod environment file is never used | HTTPS API base set per environment, and prod build uses prod config | environment.prod.ts uses `http://103.181.200.73:3000/api`; angular.json has no fileReplacements, so the production build ships environment.ts (`production:false`); default build config is development | src/environments/environment.prod.ts:4; angular.json:57-94 | Add `fileReplacements`, serve the API over HTTPS on a domain, set `defaultConfiguration: production`, remove the localhost fallbacks |
| FE-004 | P1 | Stored XSS in print windows (patient name and other data written unescaped via document.write) | All interpolated values HTML-escaped | `${this.invoiceData.patient?.name}` is inserted into an HTML string written into a same-origin window; the JWT is in localStorage | pathology-detail-form.component.ts:3847, 4171; test-report.component.ts:3092; lab-setup.component.ts:163; core/services/auth.ts:108 | Escape every interpolated value (or render with Angular templates); consider httpOnly cookies for the token |
| FE-005 | P1 | Critical (panic) values not supported | Configurable critical limits per parameter, prominent flag, notification/acknowledgement | Heuristic (`<min*0.5`, `>max*2`) in the editor; print collapses critical to "Abnormal"; no alerting | test-report.component.ts:2310-2312; pathology-print.component.ts:1015 | Add critical low/high to the test master; show "CRITICAL" on the report; add a call-back/acknowledge log |
| FE-006 | P1 | Report template selection (classic/modern/professional) has no effect | The chosen template changes the report layout | The value is saved but never used by the print view or PDF generator | report-template.component.ts:58; pathology-print.component.ts:118-120; pathology-print.component.html (no branch) | Implement the three layouts in print and PDF, or remove the setting |
| FE-007 | P1 | Report QR code unusable by patients | QR opens a public, tokenised report verification page | QR points to `/pathology-module/print?regNo=` behind AuthGuard; the identifier is sequential | pathology-print.component.ts:715-716; app-routing-module.ts:22-24,85 | Public `/r/:signedToken` verification route with a non-guessable token; backend checks it |
| FE-008 | P1 | Per-user route permissions (allowedRoutes) only hide sidebar items | Route guard enforces allowedRoutes | Only the sidebar is filtered; any URL is reachable by typing it, and the `/pathology-module/*` aliases bypass it too | core/sidebar/sidebar.ts:332-356; core/guards/role.guard.ts:28-42 | Add a guard that checks allowedRoutes (normalised for alias prefixes); enforce on the backend |
| FE-009 | P1 | Billing and appointments routes lose their intended guards (dead routing modules) | RoleGuard/permissions on /billing/:id and /appointments/new, edit | The modules define inline routes without guards; the guarded routing modules are never imported; `/billing` shows the "invoice-list works!" placeholder | billing/billing-module.ts:7-11; billing-routing.module.ts:7-20; appointments-module.ts:8-12; appointments-routing.module.ts:13-23; invoice-list.html:1 | Import the routing modules (delete the inline routes) or move the guards inline; remove the placeholder |
| FE-010 | P1 | Report audit identity hardcoded | createdBy/updatedBy = authenticated user (set by the backend) | `createdBy: 'Current User'` | test-report.component.ts:698 | Drop it from the client; the backend sets it from the JWT |
| FE-011 | P1 | Hardcoded fallback clinical parameters and reference ranges | Only lab-configured tests and ranges appear on reports | CBC/cholesterol params and ranges hardcoded and used if the DB lookup fails (not sex/age specific) | test-report.component.ts:1950-1960, 1758 | Remove the fallbacks; show an error "test not configured" |
| FE-012 | P1 | HTTP cache not scoped to user or tenant and not cleared on logout | Cache keyed per user/tenant and cleared at logout | In-memory GET cache keyed by URL only (5 min); `logout()` does not clear it and navigates in the SPA, so the next user in the same tab can get the previous user's or lab's responses | core/interceptors/cache.interceptor.ts:8-9,42-48,70; core/services/auth.ts:132-137; core/header/header.ts:149-153 | Clear the cache on logout and login (or full reload); include the user/lab id in the key; exclude PHI endpoints |
| FE-013 | P1 | PHI logged to the browser console in production | No PHI in logs; logging gated by environment | 1,644 console calls including user objects and full report payloads; no global disable | core/services/auth.ts:96; pathology-print.component.ts:167; test-report.component.ts:700 | Logger service gated by `environment.production`; strip logs in the build |
| FE-014 | P2 | Navigation to non-existent routes | All router targets defined | `/pharmacy`, `/reception/opd-registration`, `/pathology-module/pathology-entry`, `/setup/departments/*`, `/setup/rooms/*`, `/setup/doctor-room-directory` | login.ts:106; role-dashboard.guard.ts:50,75; patient-registration.component.ts:748; search-patient.ts:907,1052; doctor-registration.component.ts:913,920; doctor-list.component.ts:682,689 | Route the departments/rooms/directory modules, or remove the buttons and redirects |
| FE-015 | P2 | Sample tracking incomplete | Sample IDs/labels, collected/received/rejected states persisted on the server | Sample picks saved to localStorage only; "mark sample collected" is a stub; no tube barcode labels | scheduled-tests.component.ts:284-291; search-patient.ts:1037-1044; pathology-detail-form.component.ts:3850-3934 | Add a sample entity and API, label printing (JsBarcode is already used), and state transitions |
| FE-016 | P2 | Vendor and other-lab branding hardcoded in a multi-tenant app | Tenant lab name and logo from settings everywhere | "Sarthak Diagnostic Network" defaults in dashboards, registration and login; UP Govt and "One Rupee" images in components and public/ | lab-name.service.ts:9,22; registration.component.ts:81; dashboard.ts:46; login.html:10; central-opd-registration.component.html:128; public/upgov.png | Use lab settings or a neutral default; delete the government assets |
| FE-017 | P2 | Debug and test components shipped | No debug routes in production | `/reception/test` routed; test-dashboard, performance-monitor and mockAdminLogin are present | reception-routing.module.ts:13; test-dashboard.component.ts; core/services/auth.ts:315 | Remove them |
| FE-018 | P2 | Duplicate route trees and components | One canonical URL per page | `/pathology` and `/pathology-module`, `/lab-setup` and `/setup/lab-setup`, 3-4 doctor URLs, two PathologyDashboardComponent and two SuperAdminDashboardComponent classes, all-reports and all-ipd-reports | app-routing-module.ts:85-96; setup-routing.module.ts:10-13,32 | Pick canonical routes and redirect the aliases; delete the `dashboards/` folder and the duplicate classes |
| FE-019 | P2 | Fake data shown to users | KPIs and lists come from the API only | `Math.random()` %-change KPIs; mock fallback doctors in billing when the API fails | pathology-dashboard.component.ts:371-374; pathology-detail-form.component.ts:1461-1500 | Compute the KPIs on the server; show an error state instead of mock data |
| FE-020 | P2 | Role and menu mismatch | Menu shows only the pages a role can open | The Setup and Lab Settings menus are shown to Technician and Receptionist, but the routes allow only Admin and LabAdmin. Several modules (reception, reporting, inventory, appointments, billing) have no role restriction | core/sidebar/sidebar.ts:236-330; app-routing-module.ts:51-104 | Filter the menu by role; add role data to the unguarded modules |
| FE-021 | P2 | Unpinned runtime CDN scripts without SRI (PHI pages) | Libraries bundled via npm | qrcodejs, JsBarcode, html2pdf, jsPDF and Razorpay are injected at runtime from jsdelivr and cdnjs | pathology-print.component.ts:751,938; pathology-detail-form.component.ts:3903,3934; reports-records.component.ts:418 | Bundle the libraries (jspdf and html2canvas are already deps) or add integrity attributes |
| FE-022 | P2 | PDF is a rasterised image and can split rows | Vector/text PDF with page-aware rows | html2canvas image sliced across pages | core/services/pdf-generator.service.ts:789-890 | Generate the PDF server-side (e.g. headless Chrome) or use jsPDF text/autotable |
| FE-023 | P2 | Subscription gating trusts the client localStorage user | Server-side enforcement | The guard parses localStorage `user` | core/guards/subscription.guard.ts:55-60 | Keep it as a UX hint; enforce on the backend |
| FE-024 | P2 | Very large unbounded list fetches | Server-side pagination and aggregation | `limit=1000000` and `limit=10000000` invoice fetches | edit-record.ts:361; daily-cash-report.component.ts:145; daily-cash-summary.component.ts:130 | Paginate or aggregate on the server |
| FE-025 | P2 | Reference-range editing incomplete | Edit and save ranges works | TODOs for edit and update | reference-ranges.component.ts:605,624 | Finish it or hide it |
| FE-026 | P3 | Orphan modules and components, and dead code | No unreachable code | departments, rooms and doctor-room-directory modules; 4 unrouted reporting components; patient-modal-new (1,758 lines); unused services; dead `generateSampleData` and mock price table | see section 2.1 | Delete them or route them |
| FE-027 | P3 | Unused stylesheet `app.component.css` | One stylesheet | app.ts uses app.css | app.ts:8 | Delete app.component.css |
| FE-028 | P3 | Third-party data leakage (self-reg link to qrserver.com; weather defaults to Varanasi) | QR generated locally; no external calls by default | api.qrserver.com, api.open-meteo.com | lab-setup.component.ts:131; dashboard.service.ts:159-162 | Generate the QR locally; make weather optional |
| FE-029 | P3 | High/Low shown by colour only | Text "H"/"L" flag column, so it survives B/W print | CSS classes only | pathology-print.component.html:110-132 | Add an explicit flag column or a suffix |

---

## Routed URL list (for browser testing)

/auth/login, /auth/lab-register, /auth/forgot-password, /auth/reset-password, /auth/create-password, /dashboard, /dashboard/admin, /dashboard/pathology, /appointments, /appointments/new, /appointments/edit/:id, /billing, /billing/invoice, /billing/:id, /reception/patient-registration, /reception/patient, /reception/search-patient, /reception/test, /setup/doctor-registration, /setup/doctor-list, /setup/doctors, /setup/doctors/registration, /setup/doctors/doctor-registration, /setup/doctors/list, /setup/doctors/doctor-list, /setup/doctors/profile/:id, /setup/prefixes/list, /setup/prefixes/new, /setup/prefixes/edit/:id, /setup/category-heads/category-head-registration, /setup/category-heads/service-head, /setup/category-heads/search-service, /setup/lab-setup, /setup/lab-setup/template-setup, /setup/pathology/test-database, /setup/pathology/test-master, /setup/pathology/test-entry, /setup/pathology/test-detail/:id, /setup/pathology/reference-ranges, /setup/pathology/test-panels, /setup/pathology/test-panels/new, /setup/pathology/test-panels/:id/view, /setup/pathology/test-panels/:id/edit, /setup/counters, /lab-setup, /lab-setup/template-setup, /cash-receipt/register-opt-ipd, /cash-receipt/register-opd-ipd, /cash-receipt/generate-report, /cash-receipt/edit-record, /cash-receipt/edit-history, /cash-receipt/group-creation*, /cash-receipt/head-setup*, /cash-receipt/receive-cash-old-session*, /pathology/{dashboard, registration, register-test-opd, register-test-ipd, test-report, report-generation, generate-report, all-reports, all-ipd-reports, reports-records, print, scheduled-tests, registered-report, test-summary, my-subscription} (same under /pathology-module/), /reporting/daily-cash-report, /reporting/daily-cash-summary, /reporting/daily-ipd-report*, /reporting/consolidated-ipd-report*, /reporting/monthly-ipd-report*, /inventory/manage, /inventory/stock-expiry, /profile, /roles/list, /roles/add, /roles/permissions/:id, /roles/super-admin, /roles/edit-history, /super-admin/dashboard, /super-admin/users, /super-admin/users/create, /super-admin/subscriptions, /super-admin/plans, /super-admin/lab/:id, /public/self-register/:labCode, /unauthorized, /404

(* = NotAvailable placeholder)
