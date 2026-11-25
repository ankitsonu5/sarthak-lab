// Runtime endpoint inventory: loads every router mounted in minimal-server.js and introspects its
// Express route stack (no static regex guessing). Output: audit/phase-2/evidence/endpoint-inventory.json
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/tools/endpoint-inventory.js
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '../../..');
process.chdir(ROOT);
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.MONGODB_URI || '')) {
  console.error('REFUSING: MONGODB_URI must be local'); process.exit(2);
}

// Mount table parsed from minimal-server.js (source of truth for prefixes)
const server = fs.readFileSync(path.join(ROOT, 'minimal-server.js'), 'utf8');
const varToFile = {};
for (const m of server.matchAll(/const (\w+) = require\('\.\/back-end\/routes\/([\w-]+)'\)/g)) varToFile[m[1]] = m[2];
const mounts = [];
for (const m of server.matchAll(/^app\.use\('(\/api\/[\w-]+)',\s*(.*)\);\s*$/gm)) {
  const prefix = m[1];
  const args = m[2];
  const inline = args.match(/require\('\.\/back-end\/routes\/([\w-]+)'\)/);
  let file = inline ? inline[1] : null;
  if (!file) {
    const last = args.split(',').map((s) => s.trim()).pop();
    file = varToFile[last];
  }
  if (file) mounts.push({ prefix, file });
}

function listRoutes(router) {
  const out = [];
  for (const layer of router.stack || []) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods || {}).filter((k) => layer.route.methods[k] && k !== '_all');
      for (const mth of methods) out.push({ method: mth.toUpperCase(), path: layer.route.path });
    }
  }
  return out;
}

const endpoints = [];
const routerFiles = new Set();
for (const { prefix, file } of mounts) {
  routerFiles.add(file);
  const router = require(path.join(ROOT, 'back-end', 'routes', file));
  for (const r of listRoutes(router)) {
    const full = (prefix + (r.path === '/' ? '' : r.path)) || prefix;
    endpoints.push({ method: r.method, path: full, router: file, routePath: r.path });
  }
}
// The health route is defined directly in minimal-server.js
endpoints.unshift({ method: 'GET', path: '/api/health', router: 'minimal-server', routePath: '/api/health' });

const allRouteFiles = fs.readdirSync(path.join(ROOT, 'back-end', 'routes')).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, ''));
const unmounted = allRouteFiles.filter((f) => !routerFiles.has(f));

const outFile = path.join(ROOT, 'audit', 'phase-2', 'evidence', 'endpoint-inventory.json');
fs.writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), mountedRouters: routerFiles.size, unmountedRouters: unmounted, total: endpoints.length, endpoints }, null, 2));
console.log(`mounted routers=${routerFiles.size} endpoints=${endpoints.length} unmounted=${unmounted.join(',')}`);
setTimeout(() => process.exit(0), 300);
