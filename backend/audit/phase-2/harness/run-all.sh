#!/usr/bin/env bash
# Full Phase 2 verification run (Stages A-E + UI) on a FRESH disposable database.
#   1. drops the synthetic test databases (local mongod 127.0.0.1:27018 only)
#   2. bootstraps the synthetic SuperAdmin via the explicit bootstrap script
#   3. starts the backend (offline preload), runs Stage A + all Stage B suites + browser regression
#   4. restart-persistence check (password hashes unchanged across a restart)
# Usage: PLAYWRIGHT_DIR=<dir with node_modules/playwright> bash audit/phase-2/harness/run-stageB.sh
set -uo pipefail
cd "$(dirname "$0")/../../.."
source audit/phase-2/harness/env.sh
EVID=audit/phase-2/evidence
LOG=${P2_BACKEND_LOG:-/tmp/p2-backend.log}

stop_backend() {
  local pid
  pid=$(netstat -ano | grep LISTENING | grep -E "0\.0\.0\.0:${PORT} " | awk '{print $5}' | head -1)
  [ -n "${pid:-}" ] && taskkill //PID "$pid" //F >/dev/null 2>&1
  sleep 1
}
start_backend() {
  node --require ./audit/phase-2/harness/offline-preload.js minimal-server.js > "$LOG" 2>&1 &
  for _ in $(seq 1 60); do curl -s -m 2 "localhost:${PORT}/api/health" >/dev/null && return 0; sleep 1; done
  echo "backend did not start"; tail -30 "$LOG"; exit 1
}

echo "== reset disposable DBs"
mongosh --quiet --port 27018 --eval 'db.getSiblingDB("lab_p2_test").dropDatabase(); db.getSiblingDB("lab_p2_reports").dropDatabase(); print("dropped")'
stop_backend
start_backend
echo "== bootstrap synthetic SuperAdmin"
BOOTSTRAP_SUPERADMIN_EMAIL=super@p2.test BOOTSTRAP_SUPERADMIN_PASSWORD='P2-Super-Admin-Pass!1' BOOTSTRAP_SUPERADMIN_PHONE=9200000099 \
  node --require ./audit/phase-2/harness/offline-preload.js scripts/bootstrap-superadmin.js --confirm 2>&1 | grep -v "Duplicate schema\|trace-warn"

echo "== endpoint inventory"
node --require ./audit/phase-2/harness/offline-preload.js audit/phase-2/tools/endpoint-inventory.js 2>&1 | grep "endpoints="

run() { echo; echo "== $1"; node "audit/phase-2/harness/tests/$1.js" 2>&1 | grep -v "Duplicate schema\|trace-warn" | cut -c1-400; }
run stageA
# rate limiters are in-memory per process: restart between suites that intentionally exhaust them
stop_backend; start_backend
run stageB-plugin
run stageB-gate
run stageB-tenant
run stageB-misc
run stageB-lifecycle
stop_backend; start_backend
run stageB-selfreg
run stageB-migration
stop_backend; start_backend
run stageC-clinical
stop_backend; start_backend
run stageD-payments
run stageE-rehearsal

echo; echo "== restart persistence (password hashes + active flags)"
node -e "
const {MongoClient}=require('mongodb');(async()=>{const c=await MongoClient.connect('mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true');
const u=await c.db('lab_p2_test').collection('users').find({},{projection:{email:1,password:1,isActive:1}}).sort({email:1}).toArray();
require('fs').writeFileSync('$EVID/B-restart-before.json',JSON.stringify(u.map(x=>({email:x.email,hash:require('crypto').createHash('sha256').update(x.password).digest('hex').slice(0,16),isActive:x.isActive})),null,1));await c.close()})()"
stop_backend; start_backend
node -e "
const {MongoClient}=require('mongodb');(async()=>{const c=await MongoClient.connect('mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true');
const u=await c.db('lab_p2_test').collection('users').find({},{projection:{email:1,password:1,isActive:1}}).sort({email:1}).toArray();
const after=u.map(x=>({email:x.email,hash:require('crypto').createHash('sha256').update(x.password).digest('hex').slice(0,16),isActive:x.isActive}));
require('fs').writeFileSync('$EVID/B-restart-after.json',JSON.stringify(after,null,1));
const before=JSON.parse(require('fs').readFileSync('$EVID/B-restart-before.json','utf8'));
const same=JSON.stringify(before)===JSON.stringify(after);
const msg='users='+after.length+' identical hashes+active flags after restart='+same;
require('fs').writeFileSync('$EVID/B-restart-result.txt',msg+'\n');console.log(msg);await c.close()})()"

if [ -n "${PLAYWRIGHT_DIR:-}" ]; then
  echo; echo "== browser regression"
  stop_backend; start_backend
  node audit/phase-2/harness/ui/stageB-ui.js all 2>&1 | cut -c1-260
  echo; echo "== dashboard UI"
  stop_backend; start_backend
  node audit/phase-2/harness/ui/dashboard-ui.js 2>&1 | grep -v "Duplicate schema\|trace-warn" | cut -c1-260
fi
echo; echo "== done (backend left running on :${PORT} for inspection; stop it with the same netstat/taskkill used above)"
