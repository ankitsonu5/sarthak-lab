# Credential Rotation & Repository Hygiene Checklist (owner actions)

Phase 2 removed hardcoded secrets from the **current code**. It did **not** rotate live credentials, untrack files or rewrite git history, because the brief forbade it. Every value that was ever committed should be treated as **compromised** until rotated. Until items 1–4 are done, the application is **NO-GO**.

> No secret values are reproduced in this document.

## 1. Rotate now (in this order)

| # | Credential | Where it was exposed | Action |
|---|---|---|---|
| 1.1 | **MongoDB Atlas database user(s)** for cluster `cluster0.2k9qsby` (db `LAbBook`) and cluster `cluster0.vbwumpm` (db `hospital_management`) | `.env` (tracked; commits e4468a6, 7b88386, da306ec) and ~16 scripts (see §5) | In Atlas: create a new DB user with a strong random password and least privilege → update the server `.env` → restart → **delete the old users**. Also review Atlas Network Access (IP allow-list) and the Atlas audit/access logs for unknown IPs. |
| 1.2 | **`EMAIL_SECRET` first, then `JWT_SECRET`** | `.env` (tracked) | **Before** changing `JWT_SECRET`, set `EMAIL_SECRET` to the *current* `JWT_SECRET` value. The SMTP passwords stored in the DB are encrypted with a key derived from `EMAIL_SECRET`, falling back to `JWT_SECRET` (`back-end/utils/secure.js`); skipping this makes them undecryptable. Then set a new random `JWT_SECRET` (≥32 chars, e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). Rotating it logs everyone out. |
| 1.3 | **SuperAdmin / Admin / Pathology passwords** | `.env` (`SUPERADMIN_*`, `ADMIN_*`); the defaults `SuperAdmin@123`, `admin123`, `pathology123` were also force-set on every restart by the old `ensureDefaultUsers()` | After deploying Phase 2 (which no longer resets passwords), change every privileged account's password through the UI or the forgot-password flow. Remove `SUPERADMIN_PASSWORD`, `ADMIN_PASSWORD` and `PATHOLOGY_PASSWORD` from `.env`; they are no longer read. |
| 1.4 | **Accounts named in committed test scripts** | `test-lab-name-login.ps1`, `test-lab-setup-access.ps1`, `test-approved-lab-login.ps1`, `test-admin-login.ps1`, `send-test-email.js`, etc. pair real-looking emails (e.g. `adminvns@gmail.com`, `sg@gmail.com`, `superadmin@pathologysaas.com`) with passwords like `admin123` | If these accounts exist in production, reset their passwords. Do **not** run `back-end/scripts/checkAdminUser.js`, `fixSuperAdmin.js`, `resetSuperAdminPassword.js` or `resetLabPassword.js` against production: they set well-known default passwords. Use `back-end/scripts/bootstrap-superadmin.js` (creates the first SuperAdmin only; never modifies existing users). |
| 1.5 | SMTP app passwords stored via the UI | encrypted in DB | Only needed if `JWT_SECRET`/`EMAIL_SECRET` is believed leaked (it was tracked): re-enter the SMTP settings after rotation. |
| 1.6 | Razorpay keys | not found in the repository | Nothing to rotate. Keep `PAYMENT_PROVIDER=mock` until the live integration is approved. |
| 1.7 | Gmail app password | **not exposed** (Phase 1 BUG-002 was a false positive: placeholders only) | None. |

## 2. Stop tracking secrets and data (do in a coordinated window)

`git rm --cached` removes a file from **every** checkout at the next `git pull`. If the production server deploys by `git pull`, untracking `.env` or `mongodb-data/` there would **delete the live config or database directory**.

1. On the server: copy `.env` (and `mongodb-data/`, if a live mongod uses it) **outside** the repository working tree and point the process at the copy, or back them up.
2. On a workstation, on this branch:
   ```bash
   git rm --cached .env
   git rm -r --cached mongodb-data
   git rm --cached tmp_reports.json            # 50 clinical reports with patient identifiers (BUG-049)
   git rm --cached back-end/database/self-registrations.json   # after Stage E migration is approved
   git commit -m "Stop tracking secrets and patient data"
   ```
   `.gitignore` already contains the matching rules (added in Phase 2).
3. Deploy, then confirm the server still has its `.env` and data.

## 3. Purge history (requires your explicit decision; Phase 2 did not do this)

The values remain in git history even after untracking. To purge:
1. Decide first. Rewriting history changes every commit hash. All collaborators must re-clone, and open branches must be rebased.
2. Use `git filter-repo` (or BFG) to remove `.env`, `mongodb-data/`, `tmp_reports.json` and `back-end/database/self-registrations.json` from all commits, and to replace the Atlas URI strings in the scripts listed in §5.
3. Force-push and ask GitHub Support to purge cached views if the repository was ever public.
4. **Rotation (§1) is still mandatory.** Purging history does not un-leak a secret.

## 4. Repository exposure check

- Is `github.com/ankitsonu5/sarthak-lab` **public**? This could not be checked from the audit machine (no `gh` CLI). If it is or ever was public, assume the Atlas credentials and **patient data in `tmp_reports.json` were exposed**. Assess your obligations under the DPDP Act 2023 (personal data breach notification).
- Check the forks and clones that exist.

## 5. Files from which Phase 2 removed hardcoded Atlas URIs (values were in history)

`check-correct-database.js`, `check-specific-test.js`, `check-test-definitions.js`, `check-users.js`, `cleanup-duplicate-reports.js`, `create-pathology-final.js`, `create-pathology-user.js`, `fix-invoice-names.js`, `simple-test.js`, `test-normal-values.js`, `test-unified-reports.js`, `update-pathology-user.js`, `scripts/cancel-receipts.js`, `back-end/scripts/init-patient-counter.js`, `back-end/scripts/overall-total.js`, `back-end/migrations/cleanup-test-definitions.js`.

## 6. Environment separation

- Your shell has `NODE_ENV=production` set **globally** (observed during Phase 2). Local runs therefore behave like production, including live email when SMTP is configured. Unset it globally and set it per process.
- Create separate databases for development and testing. Never put the production URI in a development `.env`.
- Use `.env.example` (added) as the template.

## 7. Sign-off

| Item | Done by | Date |
|---|---|---|
| Atlas users rotated, old users deleted | | |
| EMAIL_SECRET pinned, JWT_SECRET rotated | | |
| Privileged passwords changed | | |
| Server `.env` backed up, files untracked | | |
| History purge decision recorded | | |
| Repository visibility confirmed | | |
