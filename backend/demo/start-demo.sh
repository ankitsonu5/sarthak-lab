#!/usr/bin/env bash
# Isolated DEMO environment: local MongoDB only, outbound email + payments disabled, separate demo DBs.
#   bash backend/demo/start-demo.sh          -> start demo backend on :3200 (seeds once if the demo lab is missing)
#   DEMO_RESET=1 bash backend/demo/start-demo.sh   -> drop demo DBs and reseed
# Needs a local mongod replica set; default 127.0.0.1:27018 (see audit/phase-2/harness/start-mongo.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
export MONGODB_URI="${DEMO_MONGODB_URI:-mongodb://127.0.0.1:27018/lab_demo?replicaSet=rs0&directConnection=true}"
export REPORTS_DB_NAME=lab_demo_reports
export PORT=3200 NODE_ENV=development
export JWT_SECRET="${DEMO_JWT_SECRET:-demo-only-secret-$(hostname)-not-for-production-0123456789}"
export JWT_EXPIRES_IN=12h OUTBOUND_EMAIL_MODE=disabled PAYMENT_PROVIDER= RAZORPAY_KEY_ID= RAZORPAY_KEY_SECRET= RAZORPAY_WEBHOOK_SECRET=
export PUBLIC_URL=http://localhost:3200 FRONTEND_URL=http://localhost:3200 CORS_ORIGIN=http://localhost:3200
case "$MONGODB_URI" in mongodb://127.0.0.1:*|mongodb://localhost:*) ;; *) echo "REFUSING: demo must use a local MongoDB"; exit 1;; esac
P=$(netstat -ano | grep LISTENING | grep -E "0\.0\.0\.0:3200 " | awk '{print $5}' | head -1 || true); [ -n "${P:-}" ] && taskkill //PID "$P" //F >/dev/null 2>&1 || true
if [ "${DEMO_RESET:-}" = "1" ]; then mongosh --quiet "$MONGODB_URI" --eval 'db.dropDatabase(); db.getSiblingDB("lab_demo_reports").dropDatabase()'; fi
nohup node --require ./audit/phase-2/harness/offline-preload.js minimal-server.js > "${DEMO_LOG:-/tmp/demo-backend.log}" 2>&1 &
for _ in $(seq 1 60); do curl -s -m 2 localhost:3200/api/health >/dev/null && break; sleep 1; done
BOOTSTRAP_SUPERADMIN_EMAIL=superadmin@demo-lab.test BOOTSTRAP_SUPERADMIN_PASSWORD='Demo-Super-Admin!2026' BOOTSTRAP_SUPERADMIN_PHONE=9900000099 \
  node --require ./audit/phase-2/harness/offline-preload.js scripts/bootstrap-superadmin.js --confirm 2>&1 | grep -v "Duplicate schema\|trace-warn" | tail -2 || true
node demo/seed-demo.js
echo "DEMO running: http://localhost:3200  (see demo/DEMO_LOGINS.md)"
