# Stage A Security Regression Report (re-run during Stage B)

Branch `phase-2/security-stabilization` with the uncommitted Stage B changes applied. Environment: disposable mongod `127.0.0.1:27018` (replica set `rs0`, data directory outside the repository), DBs `lab_p2_test` / `lab_p2_reports`, backend `:3100` started with `audit/phase-2/harness/offline-preload.js` (refuses non-local DBs, captures email, blocks outbound HTTP), `OUTBOUND_EMAIL_MODE=disabled`, `PAYMENT_PROVIDER=mock`. Production Atlas `LAbBook` was never contacted. `blocked-outbound.log` was not created, meaning no outbound email or HTTP was attempted.

## Result

**27 executed, 27 PASS, 0 FAIL, 0 BLOCKED.** These are from the final clean run on a freshly dropped database (`evidence/results-stageA.json`, run by `harness/run-stageB.sh`).

| ID | Check | Result |
|---|---|---|
| A-01 | forgot-password response identical for known and unknown email | PASS |
| A-02 | reset token stored as SHA-256 digest, purpose-bound, 15-minute expiry | PASS |
| A-03 | NoSQL operator token on `/reset-password` cannot take over SuperAdmin (Phase 1 TC-AUTH-016) | PASS |
| A-04 | operator token on `/create-password` rejected | PASS |
| A-05 | malformed token types rejected | PASS |
| A-06 | valid token works once; replay rejected | PASS |
| A-07 | purpose binding (invite and reset tokens are not interchangeable) | PASS |
| A-08 / A-09 | expired token and legacy plaintext token rejected | PASS |
| A-10 | weak new password rejected; token not consumed | PASS |
| A-11 | `/reset-admin-password` gone (410) | PASS |
| A-12 | `/users-open` returns 410; `/__routes` now 401 (previously 404, because the global gate denies unknown routes to anonymous callers) | PASS |
| A-13 | `/users` never returns token or password material | PASS |
| A-14 ×3 | LabAdmin cannot create SuperAdmin, LabAdmin or Admin | PASS |
| A-15 | `/register` returns no session token for the created user | PASS |
| A-16 | token forged with the former hardcoded secret rejected (now **401** from the global gate; previously 403) | PASS |
| A-17 | expired and tampered tokens rejected (401) | PASS |
| A-18 / A-19 | deactivated user blocked; state not disclosed without the correct password | PASS |
| A-20 | login NoSQL injection stripped | PASS |
| A-21 / A-22 | login and forgot-password rate limits | PASS |
| A-23 | request-reset-approval gives a constant response | PASS |
| A-24 | no lab-less default users seeded at startup | PASS |
| A-25 | change-password enforces active user and password policy | PASS |

## Behaviour changes visible in Stage A tests

- An invalid or expired JWT now returns **401** (`TOKEN_INVALID`) from the global gate on every protected endpoint. It was previously 403 on some routers. The frontend interceptor already logs the user out on 401.
- Unknown `/api/*` paths return 401 to anonymous callers and JSON 404 to authenticated callers. They no longer fall through to HTML.

## Runs that did not count

- **Run 1:** A-17 was BLOCKED because the test runner had been started without the harness environment (`env.sh`), so it had no test JWT secret. This was a test-setup error; the product was not at fault.
- **Run 2:** 7 FAIL with HTTP 429, because the in-memory rate limiters were still exhausted from run 1 (expected limiter behaviour). The runner now restarts the backend after Stage A.
- **Run 3 and the final clean run:** 27/27 PASS.

## Server restart does not reset passwords

`harness/run-stageB.sh` hashes every user's password hash and active flag before and after a backend restart: **15 users, identical** (`evidence/B-restart-before.json`, `B-restart-after.json`, `B-restart-result.txt`). The SuperAdmin was created only by the explicit `back-end/scripts/bootstrap-superadmin.js --confirm`.
