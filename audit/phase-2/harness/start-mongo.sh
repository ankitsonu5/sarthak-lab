#!/usr/bin/env bash
# Start a disposable local mongod (replica set rs0) on 127.0.0.1:27018. Data dir is OUTSIDE the repo.
# Usage: P2_DBPATH=/some/tmp/dir bash audit/phase-2/harness/start-mongo.sh
set -euo pipefail
DBPATH="${P2_DBPATH:?set P2_DBPATH to a temp directory outside the repository}"
mkdir -p "$DBPATH"
MONGOD="${MONGOD:-/c/Program Files/MongoDB/Server/8.0/bin/mongod.exe}"
exec "$MONGOD" --dbpath "$DBPATH" --port 27018 --bind_ip 127.0.0.1 --replSet rs0 --quiet
