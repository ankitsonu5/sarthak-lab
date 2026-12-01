# Lab Management System

Pathology lab SaaS: an Angular frontend and an Express + MongoDB backend.

## Repository layout

```
backend/                Express API (entry point: backend/minimal-server.js)
  config/ middleware/ middlewares/ models/ routes/ security/ services/ utils/
  scripts/              maintenance and migration scripts
  scripts/legacy/       old one-off check/fix/test scripts
  docs/                 backend / API / multi-tenancy documentation
  audit/                Phase 1 / Phase 2 audit records and test harness
  .env                  runtime configuration (template: backend/.env.example)
  dist/                 frontend production build, served by the backend (git-ignored)
  uploads/              uploaded images (git-ignored)
  mongodb-data/         local development MongoDB data
  *.bat                 local MongoDB setup/start helpers
frontend/               Angular 20 app (src/, public/, angular.json, proxy.conf.json)
  docs/                 UI / report / PDF documentation
  legacy/               old standalone HTML test pages
start-hospital-system.* starts backend and frontend together (Windows)
```

`backend/` and `frontend/` each have their own `package.json` and `node_modules`.

## Setup

```bash
cd backend  && npm install --include=dev
cd frontend && npm install --include=dev
cp backend/.env.example backend/.env    # then fill in real values
```

`--include=dev` is needed when `NODE_ENV=production` is set in your shell.

## Development

```bash
cd backend  && npm run dev      # API on PORT (default 3000), auto-restart with nodemon
cd frontend && npm start        # http://localhost:4201, proxies /api and /uploads to :3000
```

Or run `start-hospital-system.bat` / `start-hospital-system.ps1` to open both.

## Production

```bash
cd frontend && npm run build:prod   # writes the build to backend/dist/
cd backend  && npm start            # serves the API and backend/dist/browser
```

## Scripts

Run backend scripts from inside `backend/` so they pick up `backend/.env`, for example:

```bash
cd backend && node scripts/bootstrap-superadmin.js --confirm
```

Phase 2 test harness (disposable local MongoDB only): `bash backend/audit/phase-2/harness/run-stageB.sh`.
