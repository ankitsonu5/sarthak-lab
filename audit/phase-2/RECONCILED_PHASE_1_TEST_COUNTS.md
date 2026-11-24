# Reconciled Phase 1 Test Counts

**Source of truth:** `audit/phase-1/TEST_CASES.csv`. It was recounted programmatically on 2026-11-24 by grouping rows on the `type` column (`-` means not executed) and on `status`. The Phase 1 files were **not modified**.

## Recount

| Group | PASS | FAIL | PARTIAL | NOT IMPLEMENTED | BLOCKED | NOT TESTED | Total |
|---|---|---|---|---|---|---|---|
| Executed (type ≠ "-") | 119 | 43 | 10 | **2** | 0 | 0 | **174** |
| Not executed (type = "-", rows TC-NT-001..030) | 0 | 0 | 0 | 3 | 1 | 26 | **30** |
| **All rows** | 119 | 43 | 10 | 5 | 1 | 26 | **204** |

## The discrepancy

The Phase 1 handoff reported "174 executed: 119 PASS · 43 FAIL · 10 PARTIAL · 5 NOT IMPLEMENTED · 1 BLOCKED". Those statuses add up to **178**, not 174.

- The 174 is correct: it is the number of executed rows.
- The status breakdown was taken over **all 204 rows** instead of the executed subset. It wrongly counted the 3 NOT IMPLEMENTED rows and the 1 BLOCKED row from the never-executed TC-NT group:
  - TC-NT-008 "Critical values": NOT IMPLEMENTED
  - TC-NT-011 "Result verification / approval / release": NOT IMPLEMENTED
  - TC-NT-012 "Barcode / sample label": NOT IMPLEMENTED
  - TC-NT-030 "Razorpay live checkout": BLOCKED

## Corrected statement

> Phase 1: **204** test cases. **174 executed**: 119 PASS, 43 FAIL, 10 PARTIAL, 2 NOT IMPLEMENTED (TC-LAB-008 lab suspension endpoint, TC-FLOW-16 PDF download). **30 not executed**: 26 NOT TESTED, 3 NOT IMPLEMENTED (feature absent, confirmed statically), 1 BLOCKED.

The executed PASS rate is therefore 119/174 = 68.4%. Phase 1 did not quote a rate, so no other figure changes.

## Second correction found during Phase 2 (not a count issue)

**BUG-002 overstated.** Phase 1 reported "hardcoded Gmail address and app password" in `back-end/utils/mailer.js`. Phase 2 re-inspection shows the values are the placeholders `your@gmail.com` / `your-app-password`. The Phase 1 redaction step hid the values and they were never checked. There is no real credential exposure and no Gmail password to revoke. The dead transporter (which disabled TLS verification) was still removed. Severity is corrected from P0 to P3 in `UPDATED_BUG_TRACKER.csv`, and the Phase 1 tracker is left unchanged as the historical record.
