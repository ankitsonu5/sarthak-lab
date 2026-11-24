# Commercial LIS Feature Gap Analysis — Phase 1

This compares the current build with what Indian commercial pathology labs typically expect from a LIS (NABL/ISO 15189-oriented practice, DPDP Act 2023 for personal data). **Nothing was implemented.**

Legend: ✅ present & working · 🟡 partial / unreliable · ❌ missing

## A. Essential (blocking commercial use)

| # | Capability | Status | Notes / evidence |
|---|---|---|---|
| A1 | Tenant data isolation on every API | ❌ | BUG-006..010; about 210 endpoints unscoped |
| A2 | Authentication on every non-public API | ❌ | 134 of 278 endpoints are unauthenticated (API_INVENTORY) |
| A3 | Secret management and credential rotation | ❌ | BUG-001/002 |
| A4 | Result workflow: entry → technical verification → pathologist approval → release, with locking and amendment history | ❌ | BUG-012 |
| A5 | Digital signature tied to an actual verifying pathologist (name, qualification, reg. no.) | ❌ | Verification stamp is unconditional |
| A6 | Reference ranges by age/gender with H/L flags computed server-side | 🟡 | Range model exists as strings; flags default to "normal" (BUG-013) |
| A7 | Critical/panic values with alert and acknowledgement | ❌ | BUG-039 |
| A8 | Sample lifecycle: collected, received, rejected (with reason), timestamps, collector | 🟡 | Only "Sample Pending / Set" |
| A9 | Barcode/label printing per sample (accession number) | ❌ | Not implemented |
| A10 | Per-lab sequences (patient UHID, accession, receipt, report) | ❌ | Global counters (BUG-031) |
| A11 | Billing: discounts with authorisation, partial payments, dues, refunds, cancellations with reason, GST-compliant invoice | 🟡 | Fields exist; not verified at runtime |
| A12 | Audit trail of who did what (create/edit/verify/print/delete) | 🟡 | AuditLog model exists; reports record "Current User"; hard deletes |
| A13 | Patient report delivery: PDF download, secure share link or OTP, email/WhatsApp with consent | 🟡 | Print only; wa.me link; QR points to a login-protected URL (FE-007) |
| A14 | Lab branding on reports (logo, header, footer, NABL logo option) | 🟡 | Settings stored, not applied on print (BUG-024; FE-006) |
| A15 | Working subscription billing (gateway, invoices, renewal, grace period, suspension) | ❌ | BUG-011/020/021 |
| A16 | Backups, environment separation, HTTPS | ❌ | `.env` = production; prod API over HTTP |
| A17 | Data protection: no PHI in logs, consent, retention policy (DPDP) | ❌ | BUG-036 |

## B. Recommended (competitive parity)

| # | Capability | Status |
|---|---|---|
| B1 | Test panels/profiles/packages with package pricing | 🟡 (UI exists, untested) |
| B2 | Rate lists per referring doctor / B2B client / corporate | ❌ |
| B3 | Referring doctor management and commission/referral reports | 🟡 (doctor master from HMS) |
| B4 | Outsourced-lab tracking (sent-out samples, external results) | 🟡 ("OUTSOURCE LAB" category only) |
| B5 | Worklists by department/analyser, TAT tracking and alerts | ❌ |
| B6 | Delta check (compare with the previous result) and cumulative patient report | ❌ |
| B7 | Home collection / phlebotomist scheduling | ❌ (appointments are HMS-style) |
| B8 | Inventory linked to test consumption (reagent per test) | 🟡 (manual consume API) |
| B9 | Granular RBAC enforced server-side (technician vs pathologist vs front desk) | ❌ (BUG-032) |
| B10 | Multi-branch / collection centres under one lab | ❌ |
| B11 | Daily closing, cash-handover and revenue/dues dashboards | 🟡 |
| B12 | SMS/email notifications (report ready) via a configurable provider | 🟡 (email only) |
| B13 | Patient portal / report verification page (public QR with token) | ❌ |

## C. Future

Instrument (LIS–analyser) interfacing via ASTM/HL7; HL7/FHIR export and ABDM integration; QC (Levey-Jennings, Westgard rules) for NABL; AI-assisted interpretive comments; a mobile app for collection agents; and an analytics warehouse for chain labs.
