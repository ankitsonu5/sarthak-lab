# DEMO environment — DEMO Diagnostics (synthetic data, NOT FOR CLINICAL USE)

Start: `bash backend/demo/start-demo.sh` → http://localhost:3200 (needs the local MongoDB on 127.0.0.1:27018).
Reseed from scratch: `DEMO_RESET=1 bash backend/demo/start-demo.sh`. Verify: `PLAYWRIGHT_DIR=<dir> node backend/demo/verify-demo.js`.
Isolated DBs `lab_demo` / `lab_demo_reports`; email and online payments disabled; external HTTP blocked. Your real labs, production DB and SuperAdmin are untouched.

| Role | Email | Password |
|---|---|---|
| Demo SuperAdmin (demo DB only) | superadmin@demo-lab.test | Demo-Super-Admin!2026 |
| LabAdmin | admin@demo-lab.test | Demo-Lab-Admin!2026 |
| Pathologist (can verify) | pathologist@demo-lab.test | Demo-Staff-Pass!2026 |
| Technician | tech1@demo-lab.test / tech2@demo-lab.test | Demo-Staff-Pass!2026 |
| Receptionist | reception@demo-lab.test | Demo-Staff-Pass!2026 |
| Pathology staff | pathology@demo-lab.test | Demo-Staff-Pass!2026 |

Data: 20 patients, 5 doctors, 6 staff users, 20 tests (single + profiles), 48 visits over 30 days, 43 verified reports,
pending tests and reports awaiting verification, paid/unpaid/partial invoices, 8 inventory items (incl. expired/expiring/low stock),
5 home-collection requests. Every report carries "DEMO – NOT FOR CLINICAL USE".
Sample PDF: `backend/demo/evidence/DEMO_verified_report.pdf`. These passwords are demo-only; never reuse them anywhere real.
