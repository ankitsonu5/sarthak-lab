# Phase 1: Database Model Inventory (static)

Scope: `back-end/models/*.js` (30 Mongoose models), plus `back-end/services/counter-service.js`, the schemaless `reports` collection written by `back-end/routes/pathologyReports.js`, and the dead Postgres artefacts.
Method: read-only static review. Nothing was executed and no database was contacted. Every claim has a file:line citation.
Stack: Mongoose `^8.19.3` (`package.json:51`). Strict mode is the default, so update paths that are not in the schema are silently stripped.

Legend: **R** = required, **U** = unique, **E** = enum, **D** = default, **idx** = index. "Tenant" means the model has a `labId` field.

---

## 1. Tenant-isolation summary

| Model | Collection | `labId` field | labId required | labId indexed | Used by a mounted route |
|---|---|---|---|---|---|
| Lab | `labs` | n/a (tenant root) | n/a | n/a | yes |
| User | `users` | yes `User.js:6-11` | **no** (default null) | yes | yes |
| Patient | `patients` | yes `Patient.js:5-10` | yes | yes | yes |
| PathologyInvoice | `pathologyinvoices` | yes `PathologyInvoice.js:8-13` | yes | yes | yes |
| PathologyRegistration | `pathologyregistration` (explicit, `PathologyRegistration.js:214`) | yes `:8-13` | yes | yes | yes |
| Appointment | `appointments` | **no** | - | - | yes |
| AuditLog | `auditlogs` | **no** | - | - | yes |
| CategoryHead | `categoryheads` | **no** | - | - | yes |
| Counter | `counters` | **no** | - | - | yes |
| DeletedRecord | `deletedrecords` | **no** | - | - | yes |
| Department | `departments` | **no** | - | - | yes |
| Doctor | `doctors` | **no** | - | - | yes |
| DoctorRoomDirectory | `doctorroomdirectories` | **no** | - | - | yes |
| InventoryBatch | `inventorybatches` | **no** | - | - | yes |
| InventoryItem | `inventoryitems` | **no** | - | - | yes |
| PathologyBooking | `pathologybookings` | **no** | - | - | yes |
| PathologyTest | `pathologytests` | **no** | - | - | yes |
| PatientTestEntry | `patienttestentries` | **no** | - | - | **no** (not required by any route) |
| Prefix | `prefixes` | **no** | - | - | yes |
| Prescription | `prescriptions` | **no** | - | - | yes |
| Report | `reports` | **no** | - | - | yes |
| Room | `rooms` | **no** | - | - | yes |
| ServiceHead | `serviceheads` | **no** | - | - | yes |
| SubscriptionPlan | `subscriptionplans` | n/a (global catalog) | - | - | yes |
| TestCategory | `testcategories` | **no** | - | - | yes |
| TestDefinition | `testdefinitions` | **no** | - | - | yes |
| TestParameter | `testparameters` | **no** | - | - | **no** |
| TestReferenceRange | `testreferenceranges` | **no** | - | - | **no** |
| TestTemplate | `testtemplates` | **no** | - | - | **no** |
| Unit | `units` | **no** | - | - | yes |
| *(schemaless)* pathology reports | `reports` (native driver, `pathologyReports.js:10,18`) | **no** | - | - | yes |

Only 4 of the 28 tenant-scoped models carry `labId`. The four marked "no" in the last column are never `require`d from `back-end/routes` or `back-end/services`; the model-usage grep shows no route imports them.

---

## 2. Per-model inventory

### 2.1 Lab (`Lab.js`)
- **Fields:** `labCode` String R U `:4-9`; `labName` R `:10-14`; `email` R U lowercase `:15-21`; `phone` R `:22-26`; address fields `:27-47`; branding `:50-77` (`reportTemplate` E classic|modern|professional); `subscriptionPlan` E trial|basic|premium D trial `:80-84`; `subscriptionStatus` E pending|active|expired|cancelled D pending `:85-89`; `trialEndsAt`, `subscriptionEndsAt`, `subscriptionStartedAt` `:90-98`; `approvalStatus` E pending|approved|rejected `:108-112`; `approvedBy` ref User `:113-116`; usage counters `totalPatients/totalReports/totalUsers/monthlyReports` Number `:125-140`; `customRoles[]` {name R, label, description, permissions[String], isActive, createdAt} `:147-154`; `settings.printLayout/prefixes/numbering` `:157-177`; `isActive` D true, `deletedAt` (soft delete) `:180-186`; timestamps `:188`.
- **Indexes:** labCode U, email U (field-level); `approvalStatus`, `subscriptionPlan`, `subscriptionStatus`, `{isActive, deletedAt}` `:193-196`.
- **Virtuals/methods:** `planDetails` (hard-coded plan limits) `:199-227`; `canAddUser()` always true `:231-233`; `canAddPatient()` `:236-240`; `canCreateReport()` (mutates the counter but does not save) `:243-256`; `isTrialExpired()` `:259-263`; `hasValidSubscription()` (status must be `active`, trial not expired, sub not ended) `:266-271`; static `generateLabCode()` uses `countDocuments()+1` `:274-278`.
- **Hooks:** pre-save marks an expired trial as `expired` `:281-286`.

### 2.2 User (`User.js`)
- **Fields:** `labId` ref Lab D null idx `:6-11`; `username` R `:12-16`; `email` R U lowercase `:17-22`; `password` R minlength 6, **no `select:false`** `:23-27`; `role` String R, **no enum** `:28-33`; `permissions[]` E (fixed list of 27) `:34-52`; `allowedRoutes[String]` `:54`; `phone` R **U (global)** `:65-69`; `isActive` D true `:70-73`; `lastLogin` `:74`; `smtpSettings.passEnc` `:81-89`; per-user `labSettings` (duplicates Lab.settings) `:92-129`; `passwordResetToken` String (plain text) and `passwordResetExpires` `:132-133`; timestamps.
- **Indexes:** email U, phone U, labId.
- **Hooks:** pre-save overwrites `permissions = assignRolePermissions(role)` on new or role change, then bcrypt-hashes the password (cost 10) `:182-198`.
- **Methods:** `assignRolePermissions` map `:139-179`; `comparePassword` `:201-203`; `hasPermission` / `hasAnyPermission` (Admin and SuperAdmin bypass) `:206-225`; `canAccessResource` `:228-242`; `toJSON` deletes only `password` `:245-249`.

### 2.3 Patient (`Patient.js`)
- **Fields:** `labId` R idx `:5-10`; `patientId` String **U (global)** `:12-15`; `registrationNumber` Number idx `:16-19`; `firstName` R `:21-25`; `age` Number R min 0 `:42-46`; `ageIn` E Years|Months|Days `:47-51`; `dateOfBirth` `:52`; `gender` E R `:59-63`; address, emergencyContact, medicalHistory, allergies, `bloodGroup` E `:64-90`; `isActive` D true `:98-101`; `editHistory[]` {editedAt, editedBy String, changes Mixed} and `editCount` `:103-108`; timestamps.
- **Indexes:** patientId U; `aadharNo` non-unique sparse `:154`; `{registrationDate:-1, patientId:-1}`, `createdAt`, `phone` `:158-160`. No compound `{labId, patientId}` index.
- **Hooks:** pre-save gets UHID from the **global** counter `patientId_<year>` (format `PAT` + 6 digits) `:120-123`; the fallback is `PAT`+last 6 digits of `Date.now()` `:128`; `registrationNumber` comes from global counter `regNo_<year>` `:135-137`.

### 2.4 PathologyInvoice (`PathologyInvoice.js`)
- **Fields:** `labId` R idx `:8-13`; `receiptNumber` Number (not unique) `:15-17`; `invoiceNumber`, `bookingId` String `:18-23`; `labYearlyNo`, `labDailyNo` `:26-31`; embedded `patient{}` snapshot (no validation) `:34-43`; `doctor{}`, `department{}` `:46-55`; legacy string ids `patientId/doctorId/departmentId/appointmentId` `:59-64`; refs `appointmentRef`, `patientRef`, `doctorRef`, `departmentRef` (idx) `:60,67-69`; `tests[]` {cost, quantity, discount, netAmount: Number} `:72-86`; `payment{subtotal,totalDiscount,totalAmount: Number; paymentMethod/paymentStatus free String; adjustments[]}` `:89-115`; `status` E ACTIVE|CANCELLED|COMPLETED `:140-144`; print flags `:147-154`; `lastEditedBy` String, `editHistory[]` `:162-176`; `dbCrn` idx `:179`; timestamps `:187`.
- **Indexes:** `receiptNumber` (non-unique) `:260`, `patient.registrationNumber`, `bookingDate`, `status` `:262-264`.
- **Hooks:** pre-validate normalises age `:192-231`; pre-save takes `receiptNumber` from the **global** counter `pathology_receipt_<year>` `:234-256`.

### 2.5 PathologyRegistration (`PathologyRegistration.js`)
- **Fields:** `labId` R idx `:8-13`; `receiptNumber` Number **U sparse (global)** `:15-19`; `yearNumber`, `todayNumber` `:22-27`; `patient{}`, `doctor{}`, `department{}` snapshots `:30-51`; `invoiceRef` ref PathologyInvoice `:60-64`; `tests[]` with refs to TestCategory, ServiceHead, TestDefinition `:73-89`; `sampleCollection{collectionDate, collectionTime String, sampleType String, containerType, instructions, collectedBy String}` `:92-99`; `samplesCollected[String]` `:102`; `payment{}` `:105-124`; `status` E REGISTERED|SAMPLE_COLLECTED|IN_PROGRESS|COMPLETED|CANCELLED `:138-142`; `cashEditAllowed` `:145-148`; timestamps.
- **Indexes:** receiptNumber U sparse; `yearNumber`, `todayNumber`, `patient.registrationNumber`, `bookingDate`, `status` `:208-212`.
- **Hooks:** pre-save increments the **global** counters `pathology_receipt_<year>` (the same counter name the invoice uses), `pathology_year_<year>` and `pathology_today_<date>` `:160-204`.

### 2.6 Appointment (`Appointment.js`)
- **Fields:** `yearlyNo/monthlyNo/dailyNo` idx `:8-10`; `appointmentId` U sparse `:11-16`; `patient` ref R `:18-22`; `doctor`, `room`, `department` refs `:23-37`; `appointmentDate` R `:38-42`; `appointmentDay` String idx `:44-47`; `status` E `:69-73`; `type` E `:74-78`; `consultationFee` Number `:114-117`; `paymentMethod` E Cash|UPI R `:118-123`; `isPaid` `:124-127`; `editHistory` `:129-134`.
- **Indexes:** `{patient, appointmentDay}` U partial `:185`; `createdAt`, `{createdAt, status}` `:189-190`.
- **Hooks:** pre-save gets `appointmentId` from the global counter `appointmentId_<year>`; the fallback is a timestamp plus random `:140-182`.

### 2.7 AuditLog (`AuditLog.js`)
- `entityType` R, `entityId` String R idx, `action` E CREATE|UPDATE|DELETE R, `by{userId,role,name}` free strings, `diff`, `meta`, `at` idx `:6-22`; timestamps disabled `:23`; index `{entityType, entityId, at:-1}` `:26`. No `labId`.

### 2.8 CategoryHead (`CategoryHead.js`)
- `categoryId` U sparse `:4-8`; `categoryName` R `:9-13`; manual `createdAt/updatedAt` plus `timestamps:true` (redundant) `:14-23`. Pre-save sets `categoryId` to max+1 via find-sort (race-prone) `:27-53`. Static `findAll()` returns all documents with no tenant filter `:62-64`.

### 2.9 Counter (`Counter.js`)
- `name` String R U `:4-8`; `value` Number R D 0 `:9-13`; timestamps. There is no `sequence` field and no `labId`.
- Service: `CounterService.getNextValue` does an atomic `$inc` upsert `counter-service.js:27-31`; `syncWithCollection` resets a counter to the max found in a collection `:67-120`.

### 2.10 DeletedRecord (`DeletedRecord.js`)
- `entityType` R, `originalCollection` R, `originalId` idx, `receiptNumber` idx, `year` idx, `reason`, `deletedBy` String D 'System', `deletedAt` idx, `data` Mixed `:9-17`. No `labId`.

### 2.11 Department (`Department.js`)
- `departmentId` U `:4-8`; `name` R `:9-13`; `code` `:14-18`; manual timestamps `:19-26`. Pre-save sets `departmentId` to max+1 `:30-57`. Indexes on `name`, `code`, and `isActive` **(the field does not exist)** `:61-63`.

### 2.12 Doctor (`Doctor.js`)
- `doctorId` U sparse `:4-8`; `name` R `:10-14`; `fee` Number R `:15-20`; `phone` R **U (global)** with 10-digit validator `:30-41`; `gender` E R `:50-54`; `department` ref R `:67-71`; `licenseNumber` `:72-76`; schedule sub-document (days enum) `~:102`; timestamps `:127`. Pre-save sets `doctorId` to max+1 `:131-155`. Methods `getAvailableSlotsForDay`, `isAvailable` `:171-185`; statics `findByDepartment`, `findBySpecialization` `:187-196`.

### 2.13 DoctorRoomDirectory (`DoctorRoomDirectory.js`)
- `directoryId` U sparse `:4-8`; `doctor`, `department`, `room` refs R `:9-25`. Indexes on doctor, department, room, and `{doctor, room}` U `:32-38`. Pre-save sets `directoryId = countDocuments()+1` `:41-52`; strip-legacy-field hooks `:75-110`; statics `:116-158`.

### 2.14 InventoryItem / InventoryBatch
- Item: `name` R, `type` E Equipment|Reagent R, `minStock`, `isActive` `InventoryItem.js:4-10`; indexes `:16-18`.
- Batch: `item` ref R, `batchNo`, `lotNo`, `quantity` R, `remainingQuantity` R, `unitCost` Number, `expiryDate` `InventoryBatch.js:4-13`; indexes `:18-19`. No `labId` in either.

### 2.15 PathologyBooking (`PathologyBooking.js`)
- Payment sub-schema: `totalAmount/paidAmount/dueAmount` Number R `:5-20`, `paymentStatus` E `:21-25`, `paymentHistory[]` with `receivedBy` String `:39-56`. BookedTest: `testId` ref ServiceHead R, `price/netAmount` Number `:60-93`, `status` E `:94-98`, `technician`/`pathologist` free String `:104-105`.
- Main: `bookingId` U `:111-114`; `invoiceNumber` U `:115-118`; `patient` ref R `:119-123`; `priority` E `:146-150`; `status` E `:164-168`; `createdBy/updatedBy` String D 'System' `:194-201`.
- Pre-save: `invoiceNumber` = `INV<yy><mm>` + **global, never-reset** counter `pathologyInvoiceNumber` `:212-228`; due amount calculation `:231-242`. Method `calculateExpectedReportDate` `:252-269`.

### 2.16 PathologyTest (`PathologyTest.js`)
- Parameter, result and selected-test sub-schemas, each with a `normalRange` **String** and `status` E Normal|Abnormal|Critical `:4-81`. Main: `testId` U `:85-89`; `patient`, `doctor` refs R `:90-99`; `testCategory` E (hospital departments) `:100-115`; `status` E `:133-137`; `technician`/`pathologist` free String `:157-164`; `cost/totalCost` Number `:169-180`. Pre-save is a no-op `:190-199`.

### 2.17 PatientTestEntry (`PatientTestEntry.js`), unused
- Result parameters: `value` Mixed R, `unit` R, `normalRange` String R, `isAbnormal` Boolean `:3-33`. Main: `entryId` U sparse `:49-53`; `patientId` ref R `:54-58`; `reportStatus` E Pending|In Progress|Completed|Verified `:90-94`; `verifiedBy` ref **Doctor** and `verifiedDate` `:95-103`.
- Pre-save does `$inc: { sequence: 1 }` on Counter `:113-118`. The `sequence` field is not in the Counter schema (see DB-012). Auto-populate hook `:127-131`; indexes `:134-138`.

### 2.18 Prefix (`Prefix.js`)
- `name` R **U (global)** `:4-9` and again `:39`; `gender` E R `:10-14`; `isActive` `:15-18`; manual timestamps with hooks `:29-37`.

### 2.19 Prescription (`Prescription.js`)
- `prescriptionId` **R** U `:4-8`; `patient`, `doctor`, `appointment` refs R `:9-23`; medicines sub-docs `:24+`; `status` E `:108-112`; `validUntil` **R** `:118-121`. Pre-save sets `prescriptionId = countDocuments()+1` and defaults `validUntil` `:133-145`. Indexes `:148-151`.

### 2.20 Report (`Report.js`)
- `reportId` **R** U `:4-8`; `patient`, `doctor`, `appointment` refs **R** `:9-23`; `reportType` E `:24-28`; `testResults[]` {result String, normalRange String, status E Normal|Abnormal|Critical} `:45-65`; `status` E Pending|In Progress|Completed|Reviewed `:75-79`; `reviewedBy` ref Doctor and `reviewedAt` `:90-96`. Pre-save sets `reportId = countDocuments()+1` `:109-115`. Indexes `:118-121`.
- The **same `reports` collection** also receives schemaless pathology reports via the native driver (`pathologyReports.js:451`, `reportType:'pathology'` at `:420`).

### 2.21 Room (`Room.js`)
- `roomNumber` R **U (global)** `:4-9`; `department` ref R `:10-14`; `isActive` was removed (`:15` comment); manual timestamps; pre-save adds the `RN-` prefix `:33-38`.

### 2.22 ServiceHead (`ServiceHead.js`)
- `category` ref CategoryHead R `:4-8`; `testName` R `:9-13`; `price` **String** R with `min:0` (min has no effect on a String) `:14-18`. Indexes: `{category, testName}` U `:32`; text index on `testName, description` (`description` is not a field) `:35`. Methods `getFormattedPrice`, statics `getByCategory`, `searchTests` `:44-66`.

### 2.23 SubscriptionPlan (`SubscriptionPlan.js`)
- `planName` R U `:4-8`; `displayName` R; `priceMonthly/priceYearly` Number `:16-23`; `discountPercent`, `trialDays`, `features{}` limits (-1 means unlimited) `:25-80`; `isActive` `:95-98`. Static `seedDefaultPlans()` `:104`. This collection is **not** referenced by `Lab.planDetails`, which is hard-coded (`Lab.js:199-227`).

### 2.24 TestCategory (`TestCategory.js`)
- `categoryId` U sparse `:4-8`; `name` R uppercase (not unique) `:9-14`; pre-save sets `categoryId` to max+1 `:20-43`; index `name` `:46`.

### 2.25 TestDefinition (`TestDefinition.js`), the active reference-range store
- `normalValueSchema`: `type` E Numeric range|Text R, `gender` E Any|Male|Female, `minAge`/`maxAge` **String** ("14 Years"), `lowerValue`/`upperValue` **String**, `textValue`, `displayInReport`, `remark` `:4-40`. No critical low/high fields.
- Parameter schema: `order` R, `name` R, `unit` ref Unit, `inputType` E, `resultType` E manual|dropdown|fixed|formula, `formula`, `normalValues[]` `:42-95`.
- Main: `testId` U sparse (optional) `:98-103`; `name` R uppercase (not unique) `:104-110`; `shortName` ref ServiceHead R `:111-115`; `category` ref TestCategory R `:116-120`; `testType` E `:121-125`; `sampleType[]` ref Unit `:127-130`; `normalValues` `:162-164`; `parameters` (validator) `:166-177`; `method`, `instrument` `:178-185`; `tests[]` self-ref for panels `:187-190`. Indexes on `category` and `testType` `:198-199`.

### 2.26 TestParameter (`TestParameter.js`), unused
- `parameterId` U sparse `:20-24`; `name` R `:25-30`; `categoryId` ref R `:31-35`; `unit` R `:36-40`; `normalRanges{male,female,child}` {min,max,textValue} `:41-45`; `sampleType` E R `:50-55`. Pre-save uses CounterService `testParameter` `:65-78`.

### 2.27 TestReferenceRange (`TestReferenceRange.js`), unused
- `rangeId` U sparse `:4-8`; `testParameterId` ref R `:9-13`; `rangeType` E `:18-22`; `gender` E `:23-27`; `minAge/maxAge` Number R `:28-37`; `ageUnit` E `:38-42`; `lowerValue/upperValue` Number (conditionally required) `:44-55`; `priority` 1-10 `:81-86`. No critical-value fields.
- Pre-save: `$inc: { sequence: 1 }` (the field is missing from Counter) `:92-107`. Static `findRangeForPatient` requires an exact `ageUnit` match `:144-159`; methods `isValueNormal`, `getValueStatus` `:162-181`. Indexes `:127-141`.

### 2.28 TestTemplate (`TestTemplate.js`), unused
- `templateId` U sparse; `name` R; `category` R; `reportFormat` E; flags `:3-48`; pre-save CounterService `testTemplate` `:54-67`.

### 2.29 Unit (`Unit.js`)
- `name` R **U (global)** `:4-9`; `kind` E UNIT|SAMPLE D UNIT `:12-16`.

### 2.30 Schemaless pathology report documents (`routes/pathologyReports.js`)
- Separate `MongoClient` with a hard-coded DB name `hospital_management` `:10,15-18`. The Mongoose connection uses the DB from `MONGODB_URI` (`config/database.js:150`).
- Document shape built at `:389-422`: `reportId` (counter `pathology_report_<year>` via native `findOneAndUpdate` `:341-351`), `receiptNo`, `registrationNo`, `patientData{}`, `testResults` (opaque, from the request body), `reportStatus` D 'Completed' `:419`, `reportType:'pathology'` `:420`, `createdBy` from the request body `:422`. There is no `labId`, no verification or approval fields, and no schema validation.

---

## 3. Findings

### DB-001: Most tenant data models have no `labId` (tenant isolation absent at the data layer)
- **Severity:** P0
- **Expected:** Every tenant-owned collection (doctors, departments, rooms, test master, service/category heads, units, prefixes, appointments, bookings, reports, inventory, audit logs, counters) has `labId: {required: true, index: true}`.
- **Actual:** Only Patient, PathologyInvoice, PathologyRegistration and User have `labId` (section 1). Test catalogue, prices, doctors, reports and inventory are shared by all labs. Mongoose strict mode silently drops a `labId` that `multiTenantMiddleware` injects into `req.body` (`middleware/multiTenantMongo.js:78-80`) for these models. `validateLabOwnership` passes when a resource has no `labId` (`multiTenantMongo.js:200`).
- **Evidence:** `models/TestDefinition.js:97-193`, `models/ServiceHead.js:3-29`, `models/Doctor.js:3-128`, `models/Report.js:3-106`, `models/InventoryItem.js:3-13`, `models/AuditLog.js:5-23`, `routes/pathologyReports.js:389-422`.
- **Recommended fix:** Add a required, indexed `labId` to every tenant model. Add a Mongoose plugin that enforces a `labId` filter on find/update/delete. Backfill existing documents, and make `validateLabOwnership` deny when `labId` is missing.
- **Status:** STATIC

### DB-002: Unique indexes and ID counters are global, not per lab
- **Severity:** P1
- **Expected:** Business identifiers are unique per tenant (`{labId:1, patientId:1}` unique, and likewise for receipts and master names). Each lab gets its own contiguous sequence (the lab has `settings.numbering.receiptStart` and `resetRule`, `Lab.js:172-176`).
- **Actual:** These are unique across all labs: `Patient.patientId` (`Patient.js:12-15`), `PathologyRegistration.receiptNumber` (`PathologyRegistration.js:15-19`), `Doctor.phone` (`Doctor.js:30-33`), `Room.roomNumber` (`Room.js:4-8`), `Prefix.name` (`Prefix.js:4-8,39`), `Unit.name` (`Unit.js:4-8`), `ServiceHead {category,testName}` (`ServiceHead.js:32`) and `User.phone` (`User.js:65-69`). Counter names have no lab component: `patientId_<year>` (`Patient.js:122`), `pathology_receipt_<year>` (`PathologyInvoice.js:239`, `PathologyRegistration.js:169`), `appointmentId_<year>` (`Appointment.js:159`), `pathologyInvoiceNumber` (`PathologyBooking.js:217`). As a result, Lab B can never create a room "101" or a unit "mg/dL" if Lab A has one, and receipt and UHID sequences interleave across labs. `Lab.settings.numbering` is never used by the model hooks.
- **Evidence:** as cited.
- **Recommended fix:** Change unique indexes to compound `{labId, field}` and name counters `<entity>_<labId>_<period>`. Migrate the existing indexes.
- **Status:** STATIC

### DB-003: Yearly counter reset combined with globally unique IDs breaks registration at year rollover
- **Severity:** P1
- **Expected:** An ID sequence that resets each year either includes the year in the ID or in the unique key.
- **Actual:** The UHID counter is per year (`patientId_${currentYear}`, `Patient.js:121-123`), but the formatted ID is `PAT` + 6 digits with no year (`counter-service.js:33-35`), and `patientId` is globally unique (`Patient.js:14`). On 1 January the counter restarts at 1 and `PAT000001` collides, so the save fails with E11000. The fallback at `Patient.js:128` only covers counter errors, not save errors. The route returns 500 "ID generation conflict" (`routes/patients.js:246-249`). The same pattern applies to `PathologyRegistration.receiptNumber`: it is unique (`:17`) while the counter is per year (`:169-170`).
- **Evidence:** as cited.
- **Recommended fix:** Include the year (and lab) in the ID or in the compound unique key, for example `{labId, year, receiptNumber}`. Add a duplicate-key retry.
- **Status:** STATIC

### DB-004: Count-based and max+1 ID generation is race-prone
- **Severity:** P2
- **Expected:** All IDs come from an atomic counter (`$inc`).
- **Actual:** `countDocuments()+1` is used in `Report.js:111-112`, `Prescription.js:135-136`, `DoctorRoomDirectory.js:44-45` and `Lab.generateLabCode` (`Lab.js:275-277`). Find-max+1 is used in `CategoryHead.js:32-45`, `TestCategory.js:25-35`, `Department.js:37-50` and `Doctor.js:136-148`. Concurrent inserts get the same ID, and the unique index then rejects one of them. Count-based IDs also repeat after a delete. Patient delete *decrements* the counter (`routes/patients.js:770-781`) and pathology report delete adjusts its counter (`routes/pathologyReports.js:~1573-1585`), so IDs get reused. That is unsafe for medical and financial records.
- **Recommended fix:** Use `CounterService.getNextValue` everywhere and never decrement counters.
- **Status:** STATIC

### DB-005: `PathologyInvoice.receiptNumber` is not unique, and invoice and registration share one counter
- **Severity:** P2
- **Expected:** A cash receipt number is unique per lab and year. Registration reuses the invoice's number and never burns a new one.
- **Actual:** The invoice index is non-unique (`PathologyInvoice.js:260`), so duplicate receipts are possible (for example through `counter-management` reset/sync). The registration pre-save increments the **same** `pathology_receipt_<year>` counter whenever a registration is saved without `receiptNumber` (`PathologyRegistration.js:161-170` vs `PathologyInvoice.js:239`), which creates gaps or mismatches. Lookups by receipt alone (`routes/pathologyInvoice.js:657`, `routes/pathologyReports.js:55,374`) are therefore ambiguous across labs.
- **Recommended fix:** Add a unique index `{labId, year, receiptNumber}`. Generate the number only in the invoice. Scope all lookups by `labId`.
- **Status:** STATIC

### DB-006: Money stored as floating-point Number or String, with no validation
- **Severity:** P2
- **Expected:** Amounts are stored as integer paise (or Decimal128) with `min:0`, required totals, and payment method/status enums.
- **Actual:** `ServiceHead.price` is a **String** (`ServiceHead.js:14-18`; `min:0` has no effect). Invoice amounts are unvalidated floats with free-text `paymentMethod`/`paymentStatus` (`PathologyInvoice.js:72-115`, comment "NO VALIDATION" at `:71,88`). The same applies to registration payment (`PathologyRegistration.js:105-124`) and `Appointment.consultationFee` (`:114-117`). Payment enums differ between models: `PathologyBooking.js:21-29` (Paid/Cash) vs invoice defaults `'PAID'`/`'CASH'` (`PathologyInvoice.js:96-103`).
- **Recommended fix:** Migrate to integer minor units (or Decimal128). Use shared enums and server-side recomputation of totals.
- **Status:** STATIC

### DB-007: Audit fields missing or untyped
- **Severity:** P2
- **Expected:** Every clinical and financial document has `createdBy`/`updatedBy` as `ObjectId ref User`, set server-side, plus a tenant-scoped immutable audit log.
- **Actual:** There is no `createdBy`/`updatedBy` on Patient, Invoice, Registration, TestDefinition, Doctor and others. Where such fields exist they are free strings defaulting to `'System'` (`PathologyBooking.js:194-201`, `PathologyInvoice.js:169-175`, `Patient.js:103-106`, `DeletedRecord.js:15`). The pathology report `createdBy` is taken from the request body (`routes/pathologyReports.js:422`). `AuditLog.by` is a free string with no `labId` (`AuditLog.js:11-15`). `CategoryHead`, `Department`, `Room` and `Prefix` declare manual `createdAt/updatedAt` (`CategoryHead.js:14-21`, `Department.js:19-26`, `Room.js:16-23`, `Prefix.js:19-26`).
- **Recommended fix:** Add `createdBy/updatedBy` (ObjectId) via a plugin populated from `req.user`. Add `labId` to AuditLog and DeletedRecord, and make AuditLog append-only.
- **Status:** STATIC

### DB-008: Clinical result model gaps (no verification workflow, no critical values, no structured results)
- **Severity:** P1
- **Expected:** A lab result model with per-parameter numeric value, unit, reference range snapshot, H/L/critical flag, and a status workflow (Draft → Entered → Verified/Authorised → Released → Amended). It should record `enteredBy`, `verifiedBy` (ref User, pathologist), `verifiedAt`, `releasedAt`, amendment history and signature, and lock edits after release.
- **Actual:** The live pathology report has no schema. `testResults` is stored verbatim from the request, `reportStatus` defaults to `'Completed'` on creation, and there are no verifier, approval or amendment fields (`routes/pathologyReports.js:389-422`). Edits and hard deletes are not locked by status (`:1378`, `:1597-1599`). The schema-bearing alternatives are either unused (`PatientTestEntry.js:90-103`, whose verifier refs Doctor, not User) or store `normalRange`/`value` as Strings (`PathologyTest.js:9-28,38-58`, `Report.js:50-63`).
- **Recommended fix:** Create a `LabResult`/`PathologyReport` Mongoose model with `labId`, a status enum, verification and release fields, an immutable version history, and a ban on edit/delete after release.
- **Status:** STATIC

### DB-009: Reference ranges stored as strings, with no critical limits
- **Severity:** P1
- **Expected:** Ranges keyed by gender plus an age band in a normalised unit (days), numeric low/high, critical low/high, and units, so flagging can be computed server-side.
- **Actual:** The active store (`TestDefinition.normalValues`) keeps `minAge`/`maxAge` as strings like "14 Years" and `lowerValue`/`upperValue` as strings (`TestDefinition.js:15-31`). No critical or panic fields exist anywhere. The numeric model `TestReferenceRange` is unused, and its lookup requires an exact `ageUnit` match, so an infant whose age is in Months never matches a Years range (`TestReferenceRange.js:144-158`). `TestParameter.normalRanges` covers only male/female/child (`TestParameter.js:41-45`).
- **Recommended fix:** Normalise ages to days and store numeric low/high and critical low/high. Compute flags server-side and snapshot the applied range into the result.
- **Status:** STATIC

### DB-010: Sample tracking fields are minimal
- **Severity:** P2
- **Expected:** Per-sample records with sample/barcode ID, container, collected by (User ref) and at, received-in-lab at, rejection reason, and storage location.
- **Actual:** There is only `sampleCollection{collectionDate, collectionTime: String, sampleType: String, collectedBy: String}` and `samplesCollected[String]` (`PathologyRegistration.js:92-102`). There is no barcode or accession ID, receipt time, or rejection status.
- **Recommended fix:** Add a `samples[]` sub-schema or a `Sample` collection with `labId`, an accession number unique per lab, and status timestamps.
- **Status:** STATIC

### DB-011: Soft delete is inconsistent; clinical and financial records are hard-deleted
- **Severity:** P1
- **Expected:** Patients, invoices and reports are soft-deleted (`isDeleted`, `deletedAt`, `deletedBy`), with retention.
- **Actual:** `Patient.isActive` exists (`Patient.js:98-101`), but the route calls `findByIdAndDelete` (`routes/patients.js:791`). Invoices are hard-deleted (`routes/pathologyInvoice.js:1410`) with an optional snapshot in `DeletedRecord`. Pathology reports are hard-deleted (`routes/pathologyReports.js:1597-1599`). `Department` indexes `isActive` but has no such field (`Department.js:63`), and `Room` removed `isActive` (`Room.js:15`), yet both routers expose `/:id/restore` (`routes/departments.js:243`, `routes/rooms.js:179`). Only `Lab` has `deletedAt` (`Lab.js:184-186`).
- **Recommended fix:** Use a uniform soft-delete plugin with a query filter. Forbid hard delete of clinical and financial data.
- **Status:** STATIC

### DB-012: Latent counter bug, because `$inc: {sequence}` targets a field missing from the Counter schema
- **Severity:** P2 (latent; the models are currently unused)
- **Expected:** Counter updates use the schema field `value`.
- **Actual:** `PatientTestEntry.js:113-118` and `TestReferenceRange.js:96-101` increment `sequence`, which the Counter schema lacks (`Counter.js:4-14`). Under Mongoose strict mode the path is stripped, so `counter.sequence` is `undefined` and the ID becomes `"PTEundefined"`/`"REFundefined"`. The second insert would then violate the unique `entryId`/`rangeId`.
- **Recommended fix:** Use `CounterService.getNextValue`, or delete the dead models.
- **Status:** STATIC

### DB-013: `required: true` on IDs that are generated in pre-save makes creation fail
- **Severity:** P2
- **Expected:** Generated fields are not `required`, or they are generated in `pre('validate')`.
- **Actual:** `Report.reportId` is required (`Report.js:4-8`) and `Prescription.prescriptionId`/`validUntil` are required (`Prescription.js:4-8,118-121`), but these are set in `pre('save')` (`Report.js:109-115`, `Prescription.js:133-145`). In Mongoose, validation runs before user `pre('save')` hooks, so `new Report({...}).save()` without `reportId` fails validation.
- **Recommended fix:** Move generation to `pre('validate')` or drop `required`.
- **Status:** STATIC

### DB-014: Sensitive user fields exposed; reset and invite tokens stored in plain text
- **Severity:** P1
- **Expected:** `password`, `passwordResetToken` and `smtpSettings.passEnc` use `select:false`. Reset tokens are stored as a SHA-256 hash. `toJSON` removes all secrets.
- **Actual:** `password` has no `select:false` (`User.js:23-27`). Tokens are stored raw (`User.js:132-133`; set at `routes/auth.js:680-682` and `:318-319`; matched raw at `:705,723`). `toJSON` deletes only `password` (`User.js:245-249`), so `GET /api/auth/users` (`routes/auth.js:837,842,1060`) and `POST /invite-user` (`:366-369`) return `passwordResetToken` and `smtpSettings.passEnc`. Anyone who sees the list can take over accounts with pending invites or resets. The password minimum is 6 characters (`User.js:26`).
- **Recommended fix:** Add `select:false` to secrets. Hash tokens before storing them. Extend `toJSON` to strip all secret fields. Raise the password policy.
- **Status:** STATIC

### DB-015: User `labId` not required for lab roles; lab settings duplicated per user
- **Severity:** P2
- **Expected:** `labId` is required unless `role === 'SuperAdmin'`, and lab settings live only on `Lab`.
- **Actual:** `labId` defaults to null for every role (`User.js:6-11`). Seeded `Pathology` and `Admin` users are created without a lab (`utils/ensure-default-users.js:18-26,61-70`). Lab settings are stored per user in `User.labSettings` (`User.js:92-129`, written by `routes/lab-settings.js:31+`) and duplicate `Lab.settings` (`Lab.js:157-177`), so two users in one lab can have different headers and prefixes.
- **Recommended fix:** Add a conditional `required` validator and move settings to `Lab`.
- **Status:** STATIC

### DB-016: Subscription limits hard-coded and out of sync with the `SubscriptionPlan` collection
- **Severity:** P2
- **Expected:** `Lab.planDetails` reads limits from `SubscriptionPlan`.
- **Actual:** The limits and prices are a literal map (`Lab.js:199-227`). `canAddUser()` always returns true despite `maxUsers: 2` (`Lab.js:203,231-233`). `canCreateReport()` resets the counter in memory without saving (`Lab.js:248-253`). `subscriptionPlan` is an enum of 3 values (`Lab.js:80-84`), so a plan created in `SubscriptionPlan` (`SubscriptionPlan.js:4-8`) cannot be assigned.
- **Recommended fix:** Reference the plan by ObjectId and load its limits from it.
- **Status:** STATIC

### DB-017: Pathology reports split across two connections and share the `reports` collection with a conflicting schema
- **Severity:** P1
- **Expected:** One connection and one collection per entity, with a schema.
- **Actual:** `pathologyReports.js` opens its own `MongoClient` with the hard-coded DB `hospital_management` (`:7-18`). The rest of the app uses the DB named in `MONGODB_URI` (`config/database.js:135,150`). If the URI's database name differs, reports are written to a different database than invoices and patients. That module also writes `pathologyinvoices`/`pathologyregistration` indexes in that DB (`:29-34`). Its documents share the `reports` collection with the Mongoose `Report` model, which requires `patient/doctor/appointment` (`Report.js:9-23`).
- **Recommended fix:** Use the shared Mongoose connection and a dedicated `pathologyreports` collection with a model.
- **Status:** STATIC

### DB-018: Postgres schema, config and routes are dead and outdated
- **Severity:** P3
- **Expected:** Unused persistence code is removed, or kept in sync if planned.
- **Actual:** `config/postgres.js` requires `pg` (`:1`), which is not a dependency in `package.json` (dependency list lines 37-51 show `bcrypt`, `jsonwebtoken`, `mongoose`; no `pg`). Its only consumers are `routes/auth-postgres.js:4`, `routes/labs.js:4` and `middleware/multiTenant.js:6`, none of which is mounted in `minimal-server.js:100-187`. `middleware/auth.js:2` comments out the `query` import but still calls `query(...)` at `:63`, so it would throw. `database/postgres-schema.sql` has a role CHECK of only 5 roles (`:84`), a different subscription status set (`:37`), and a seeded SuperAdmin with a placeholder hash and a malformed email (`:483-492`).
- **Recommended fix:** Delete these files (or move them to `/archive`) to avoid confusion and accidental mounting.
- **Status:** STATIC

### DB-019: Unused models and inconsistent duplicate catalogues
- **Severity:** P3
- **Expected:** A single source for test parameters, ranges and templates.
- **Actual:** `PatientTestEntry`, `TestParameter`, `TestReferenceRange` and `TestTemplate` are not imported by any route (route-import grep). `PathologyTest.testCategory` enumerates hospital departments (SHALAKYA, PANCHKARMA, AMBULANCE) (`PathologyTest.js:103-114`). The ServiceHead text index includes a nonexistent `description` field (`ServiceHead.js:35`).
- **Recommended fix:** Remove the dead models or consolidate them into one catalogue.
- **Status:** STATIC
