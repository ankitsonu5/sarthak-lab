# Lab Approval and Subscription Lifecycle: Test Report (BUG-018, BUG-020)

Owner decision applied: **new laboratories require manual SuperAdmin approval.** Pending, rejected, suspended and expired laboratories cannot use operational APIs, and the backend enforces this in `back-end/security/authGate.js`.

## What changed

| Area | Before | After |
|---|---|---|
| Registration (`POST /api/lab-management/register`) | Auto-approved; 10-day trial started at once | `approvalStatus: pending`, `subscriptionStatus: pending`, no trial dates. Rate limited to 10 per hour per IP. Admin still receives the create-password invite. |
| Approval (`PUT /labs/:id/approve`, SuperAdmin) | Set active, no trial dates | Only from `pending`. Starts the trial (`LAB_TRIAL_DAYS`, default 10) and seeds the 13 default billing category heads for the new lab. Audited (`AuditLog` action `APPROVE`). |
| Rejection | Existing, not audited | Reason stored (max 1000 characters). Audited (`REJECT`). A rejected lab cannot be approved through the approve endpoint. |
| Suspension | Did not exist | `PUT /labs/:id/suspend` requires a reason; only from `approved`. Audited (`SUSPEND`). Login refused and existing sessions blocked immediately. |
| Reactivation | Did not exist | `PUT /labs/:id/reactivate`, only from `suspended`. Trial and subscription dates untouched. Audited (`REACTIVATE`). |
| Module configuration | Did not exist | `PUT /labs/:id/modules` (SuperAdmin), validated list. Audited (`MODULES`). |
| Expiry | Enforced on about 3 routers | Enforced by the global gate on every operational endpoint. Renewal and account endpoints are exempt. |
| Login | Blocked pending and rejected labs | Also blocks suspended or deactivated labs. Response includes `lab.enabledModules`. |

Endpoints still reachable while blocked:
- **Pending, rejected or suspended labs** (`STATUS_EXEMPT`): own profile, change password, `my-lab`, `subscription-info`, `settings/me/lab`.
- **Expired subscriptions** (`SUBSCRIPTION_EXEMPT`): the above, plus `/api/payments/*` and `GET /api/subscription-plans`, so the lab can renew.

## Tests (final clean run, `evidence/results-stageB-lifecycle.json`): 11 executed, 11 PASS

| ID | Scenario | Actual |
|---|---|---|
| B-L-01 | Registration creates a pending lab | 201; approval=pending, subscription=pending, no `trialEndsAt` |
| B-L-02 | Pending: admin can set a password but cannot log in or use APIs | create-password 200; login 403; `patients/list` 403 `LAB_NOT_APPROVED`; `my-lab` 200 (exempt) |
| B-L-03 | Only SuperAdmin approves | LabAdmin of another lab gets 403; still pending |
| B-L-04 | Approval starts the trial and is audited | 200; trial 10.000 days; `approvedBy` set; audit record present; login 200; patients 200 |
| B-L-04b | Approval seeds default billing category heads in that lab only | 13 heads, PATHOLOGY present, no duplicates |
| B-L-05 | Repeated approval does not restart or extend the trial | second approve 404; `trialEndsAt` unchanged |
| B-L-06 | Suspend requires a reason; blocks login and existing session; audited | no reason → 400; suspend 200; session 403 `LAB_SUSPENDED`; login 403; LabAdmin self-reactivate 403 |
| B-L-07 | Reactivation restores access without touching the trial; repeat is a no-op | 200; repeat 404; trial unchanged; patients 200; exactly 1 audit record |
| B-L-08 | Expired subscription blocks operations; renewal and account remain | patients 403 `SUBSCRIPTION_INACTIVE`; plans 200; profile 200; subscription-info 200; login 200; `payments/history` 400 (BUG-021, Stage D; not blocked by the gate) |
| B-L-09 | Rejection with reason, audited; cannot be approved later | reject 200; approve-after-reject 404; no trial |
| B-L-10 | SuperAdmin platform functions | list labs 200; lab profile 200 with **per-lab** patient count (the old code counted every lab); expiring trials 200 |

The gate sweep repeats these states across **every** protected endpoint (`results-stageB-gate.json`):
- **Pending (C), rejected (D), suspended (E):** all 244 protected endpoints (every method) return 403 with the matching code, except the 6 status-exempt ones.
- **Expired (F):** all except 10 exempt endpoints return 403 `SUBSCRIPTION_INACTIVE`. 0 violations.

Through the real browser (`evidence/B-ui-flow.json`, screenshots `B-flow__01..06`):
1. UI lab registration stored the lab as pending.
2. Login while pending was refused with "Your lab registration is pending approval".
3. The SuperAdmin clicked **Approve** on the dashboard card and the lab became approved and active, with a 10.00-day trial.
4. The LabAdmin then logged in to `/dashboard/pathology`.

## Not done in Stage B (reported, not hidden)

- The SuperAdmin UI has no Suspend, Reactivate or Modules buttons yet; these are API only. UI work belongs to a later stage.
- Expired-trial status is still written lazily (`Lab.pre('save')` / at login). Enforcement does not depend on it, because `hasValidSubscription()` checks the dates on every request.
- The payment-based renewal flow is Stage D (BUG-011, BUG-021).
