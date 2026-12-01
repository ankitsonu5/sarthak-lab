#!/usr/bin/env bash
# Start the backend against the disposable local DB with all outbound integrations blocked.
set -euo pipefail
cd "$(dirname "$0")/../../.."
source audit/phase-2/harness/env.sh
exec node --require ./audit/phase-2/harness/offline-preload.js minimal-server.js
