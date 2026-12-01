# Public Self-Registration: Test Report (BUG-029, BUG-014)

## Change

`back-end/routes/selfRegistration.js` was rewritten, and a new tenant-scoped model `back-end/models/SelfRegistration.js` was added (collection `selfregistrations`).

- **Storage.** Submissions are stored in MongoDB under the laboratory resolved **server-side** from the link (`/by-code/:labCode`, or the legacy `/:labId`). The Git-tracked `back-end/database/self-registrations.json` is no longer read or written. Its existing content is untouched.
- **Accepting labs only.** Only an approved, active laboratory with a valid subscription accepts submissions. Unknown, pending, rejected, suspended and expired labs all get the same 404 message, so the link cannot be used to enumerate labs.
- **Validation.**
  - First name: at least 2 characters.
  - Phone: 7–20 digits.
  - Gender: from a fixed list.
  - Age: numeric.
  - Date: YYYY-MM-DD.
  - Field lengths are capped, and only string or number values are accepted, so operator objects are rejected.
- **Duplicate prevention.** The same lab, phone, first name and preferred date within 30 minutes returns the original id (`duplicate: true`) and stores nothing new.
- **Rate limit.** 20 submissions per hour per IP.
- **Legacy lab-less endpoint.** `POST /api/self-registration` is disabled (410) because no tenant can be determined.
- **Staff access.** Reading (`/recent`, `/by-code/:code/recent`, `/:labId/recent`) requires authentication and always returns the **caller's own lab** only. The lab identifier in the URL is ignored. New `PATCH /:publicId/status` (new / contacted / registered / dismissed) is also lab-scoped.
- **Notifications.** The email goes to the lab's own email with HTML-escaped content and minimal PHI. It is disabled in the test environment.

## Tests (final clean run, `evidence/results-stageB-selfreg.json`): 11 executed, 11 PASS

| ID | Scenario | Actual |
|---|---|---|
| B-S-01 | Valid lab code: anonymous submission stored in MongoDB under that lab | 200; stored; `labId` = Lab A |
| B-S-02 | Submission by lab id (legacy link) | 200; `labId` = Lab B |
| B-S-03 | Invalid code, unknown id, pending, suspended, rejected or expired lab | all 404, one identical message, nothing stored; malformed id returns 401 (not on the public allowlist) |
| B-S-04 | Legacy lab-less POST | 410 |
| B-S-05 | Validation: missing name, bad phone, age, date, gender, operator object | 400 ×6 |
| B-S-06 | Duplicate submission | 200 `duplicate: true`, same id, count unchanged |
| B-S-07 | Staff of Lab A via all four list URLs, including Lab B's code and id | 200, only Lab A items, 0 foreign |
| B-S-08 | Anonymous and SuperAdmin read | anonymous 401 / 401; SuperAdmin 403 `PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED` |
| B-S-09 | Status update own lab vs other lab | own 200; Lab B on a Lab A record → 404; value unchanged |
| B-S-10 | Rate limiting | 429 after the 20th submission per hour from one IP (earlier submissions in the same suite count towards it) |
| B-S-11 | Git-tracked JSON file untouched | SHA-256 identical before and after |

The model is also covered at database level (`P-M-SelfRegistration`: find, findById, count, aggregate, update, delete, bulkWrite, SuperAdmin and no-context).

## Defect found and fixed during testing

**BUG-056.** The first run stored `"[object Object]"` as a first name when the field was sent as an object; the sanitiser had stripped the `$gt` key and the empty object was then stringified. Fixed so that only string and number values are accepted, and B-S-05 now passes.

## Remaining (Stage E, needs approval)

- **Existing records in the legacy file.** They have not been migrated. Stage E will prepare a dry-run migration script: map `labCode`/`labId` to a lab, de-duplicate, insert into `selfregistrations`, and leave the file untouched. It will not run against real data without your approval.
- **Untracking and history purge of the file.** These remain owner actions (BUG-049, `CREDENTIAL_ROTATION_CHECKLIST.md`).
- **Frontend.** The notification service still polls the list endpoints. That works unchanged because the response shape (`{ success, items[] }`) was kept.
