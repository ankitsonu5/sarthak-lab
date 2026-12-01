import { clearHttpResponseCache } from '../interceptors/cache.interceptor';

/**
 * Browser-storage keys that are NOT tied to a signed-in user's data and may survive a logout
 * (login-form conveniences and public, non-tenant data). Everything else is user/lab data.
 */
const LOCAL_KEEP = new Set<string>(['rememberedEmail', 'prefillLoginEmail']);
const SESSION_KEEP = new Set<string>(['subscription_plans_public']);

function clearStorage(storage: Storage | undefined, keep: Set<string>): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k !== null && !keep.has(k)) keys.push(k);
    }
    keys.forEach(k => { try { storage.removeItem(k); } catch { /* ignore */ } });
  } catch { /* storage unavailable */ }
}

/**
 * BUG-037: wipe all client-side caches holding the previous user's data (HTTP GET response cache,
 * cached labSettings, draft/receipt caches, per-lab counters, etc.) so nothing leaks to the next
 * user in the same tab. Auth keys (token/user/authRemember) are included; callers that set a new
 * session must do so after calling this.
 */
export function clearUserSessionData(): void {
  clearHttpResponseCache();
  let ls: Storage | undefined;
  let ss: Storage | undefined;
  try { ls = localStorage; } catch { ls = undefined; }
  try { ss = sessionStorage; } catch { ss = undefined; }
  clearStorage(ls, LOCAL_KEEP);
  clearStorage(ss, SESSION_KEEP);
}
