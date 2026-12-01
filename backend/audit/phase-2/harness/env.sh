# Phase 2 isolated test environment. Synthetic values only — no real credentials.
# Usage: source audit/phase-2/harness/env.sh
export MONGODB_URI="mongodb://127.0.0.1:27018/lab_p2_test?replicaSet=rs0"
export REPORTS_DB_NAME="lab_p2_reports"
export PORT=3100
export NODE_ENV=test
export JWT_SECRET="p2-isolated-test-secret-0123456789abcdef0123456789"
export JWT_EXPIRES_IN=24h
export OUTBOUND_EMAIL_MODE=disabled
export PAYMENT_PROVIDER=mock
export RAZORPAY_KEY_ID=
export RAZORPAY_KEY_SECRET=
export MOCK_PAYMENT_SECRET="p2-mock-gateway-secret-not-real"
export RAZORPAY_WEBHOOK_SECRET="p2-webhook-secret-not-real"
export PUBLIC_URL="http://localhost:4201"
export FRONTEND_URL="http://localhost:4201"
export CORS_ORIGIN="http://localhost:4201"
export SUPERADMIN_EMAIL=
export ADMIN_EMAIL=
export ADMIN_PASSWORD=
export SUPERADMIN_PASSWORD=
export PATHOLOGY_PASSWORD=
export AUDIT_CAPTURE_DIR="${AUDIT_CAPTURE_DIR:-$(pwd)/audit/phase-2/evidence}"

case "$MONGODB_URI" in
  mongodb://127.0.0.1:*|mongodb://localhost:*) ;;
  *) echo "REFUSING: MONGODB_URI is not local" >&2; return 1 2>/dev/null || exit 1 ;;
esac

# After the backend/ + frontend/ restructure, run the harness from backend/ (scripts cd there); packages come from backend/node_modules.
# Harness scripts under audit/ resolve them from there.
_P2_NM="$(pwd)/node_modules"
command -v cygpath >/dev/null 2>&1 && _P2_NM="$(cygpath -w "$_P2_NM")"
export NODE_PATH="$_P2_NM"
