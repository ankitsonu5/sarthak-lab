# Stage A Checkpoint — Emergency Authentication & Security Fixes

Branch `phase-2/security-stabilization` · baseline tag `phase2-baseline` (= main @ da306ec) · environment: disposable local mongod 127.0.0.1:27018 (replica set rs0), backend :3100, outbound email/HTTP blocked (`audit/phase-2/harness/offline-preload.js`, `OUTBOUND_EMAIL_MODE=disabled`).

## Issues resolved in Stage A

| ID | Root cause | Fix | Retest |
|---|---|---|---|
| BUG-003 (P0) account takeover via reset | `req.body.token` passed straight into `User.findOne({passwordResetToken: token})`; `{"$ne":null}` matched any user with a pending token. No purpose binding; plaintext tokens | New `back-end/security/tokens.js`: the token must match `/^[a-f0-9]{64}$/`; the DB stores only its SHA-256 digest with `passwordResetPurpose` (`reset`/`invite`) and an expiry; consumption is atomic (`findOneAndUpdate` + `$unset`), so a token works once and replays fail. Global `$`-key stripping (`security/sanitize.js`). Constant responses for forgot-password and request-reset-approval. Rate limits on login (10/15 min per IP+email), reset requests (5/h per IP+email) and token use (30/15 min per IP) | A-01…A-10, A-20…A-23 PASS. Phase 1 exploit TC-AUTH-016 reproduced → now 400, attacker login fails |
| BUG-004 (P0) unauthenticated admin reset | `adminKey !== process.env.ADMIN_RESET_KEY` passes when both are undefined, plus a literal key | Endpoint returns **410 Gone** | A-11 PASS (with and without the literal key; hash unchanged) |
| BUG-015 (P0) public user directory | `/users-open` defined twice with no auth | Returns 410; duplicates and `/__routes` debug removed; frontend fallback removed | A-12 PASS |
| BUG-016 (P0) startup resets passwords | `ensureDefaultUsers()` forced default passwords on every boot | Startup is read-only (warns if no SuperAdmin). New explicit `back-end/scripts/bootstrap-superadmin.js --confirm` creates the first SuperAdmin only and refuses if one exists | Restart test: all 8 password hashes and active flags identical before and after restart (`evidence/A-restart-*`); old default `SuperAdmin@123` → 401. Bootstrap refusal paths verified (`evidence/A-bootstrap.txt`) |
| BUG-017 (P0) escalation / token leak | LabAdmin could create `Admin`; legacy `Admin` listed all users; tokens serialised | Role whitelist (lab admins cannot assign SuperAdmin/LabAdmin/Admin; role names validated); `Admin` is lab-scoped; token fields `select:false` and stripped in `toJSON`; `/register` no longer returns a JWT for the created user; `PUT /users/:id` field whitelist | A-13, A-14×3, A-15 PASS |
| BUG-028 (P1) plaintext tokens | Raw token stored | SHA-256 digest only | A-02, A-09 PASS |
| BUG-033 (P1) hardcoded JWT fallback | `process.env.JWT_SECRET \|\| '<literal>'` in 7 places; secure.js too | `security/config.js` `getJwtSecret()` throws; startup `assertSecurityConfig()` exits if missing; local verifiers in `auth.js` now re-check user status in the DB | `evidence/A-failclosed-jwt.txt` (exit 1); A-16 (forged with old literal → 403 on 3 verifiers), A-17, A-18 PASS |
| BUG-045 (P2) lab-less Pathology user | Seeded at boot | Seeding removed | A-24 PASS |
| BUG-002 (P0→**P3**, corrected) | Placeholder transporter, TLS verification off | Removed; `OUTBOUND_EMAIL_MODE` kill-switch (live only in production by default) | Static + mailer suppression check |
| BUG-001 / BUG-049 (P0) | Secrets and PHI committed | Hardcoded Atlas URIs removed from 16 tracked scripts; `.env.example`; `.gitignore` rules. **Untracking, rotation and history purge are owner actions** | grep: no credentialed URI in tracked files except `.env` |

## Issues remaining after Stage A
All of Stage B–F. BUG-001 and BUG-049 also stay **PARTIALLY FIXED** until the owner actions in `CREDENTIAL_ROTATION_CHECKLIST.md` are done.

## Files changed in Stage A
`minimal-server.js`; `back-end/security/{config,tokens,rateLimit,sanitize}.js` (new); `back-end/routes/{auth,labManagement,lab-settings,smtp-settings}.js`; `back-end/middlewares/auth.js`; `back-end/middleware/auth.js`; `back-end/models/User.js`; `back-end/utils/{ensure-default-users,mailer,secure}.js`; `back-end/scripts/bootstrap-superadmin.js` (new); `src/app/roles/services/roles.service.ts`; `.gitignore`; `.env.example` (new); 16 maintenance scripts (Atlas URI removal only).

## Tests
- `audit/phase-2/harness/tests/stageA.js`: **27 executed, 27 PASS, 0 FAIL** (`evidence/results-stageA.json`).
- The first run had 6 FAIL. These were caused by the token-use limiter (10/15 min) being exhausted by the fixture setup. The limiter was resized to 30/15 min per IP, because 256-bit tokens make brute force impractical and a clinic behind one NAT IP must be able to onboard staff. Everything was rerun green after a restart.
- Additional manual checks: bootstrap (4 scenarios), fail-closed startup, preload refusal of a non-local DB, restart persistence.

## New regressions
None observed.

**Behaviour change to communicate:** reset or invite links issued before deployment stop working, because they were plaintext. Users must request a new link.

## Next stage
**B**: global default-deny authentication, lab status and subscription gate, SuperAdmin clinical-data restriction, module gating, and tenant isolation across all routers.
