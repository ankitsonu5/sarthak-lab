import { Injectable } from '@angular/core';
import { CanActivate, ActivatedRouteSnapshot, UrlTree, Router } from '@angular/router';

/**
 * Phase 2 (Stage B): hides laboratory modules that are not enabled for the user's lab.
 * The backend enforces the same rule (back-end/security/policy.js MODULE_RULES); this guard only
 * keeps users from opening screens whose API calls would be refused.
 *
 * Route usage:  canActivate: [ModuleGuard], data: { module: 'hospital' }
 * Effective modules come from the login response (user.lab.enabledModules). If absent (session created
 * before this change), the backend default applies: pathology, inventory, reporting (no hospital).
 */
export const DEFAULT_MODULES = ['pathology', 'inventory', 'reporting'];

export function enabledModulesOf(user: any): string[] {
  const mods = user && user.lab && Array.isArray(user.lab.enabledModules) && user.lab.enabledModules.length
    ? user.lab.enabledModules : DEFAULT_MODULES;
  return Array.from(new Set(['pathology', ...mods]));
}

@Injectable({ providedIn: 'root' })
export class ModuleGuard implements CanActivate {
  constructor(private router: Router) {}

  canActivate(route: ActivatedRouteSnapshot): boolean | UrlTree {
    const required = route.data && route.data['module'];
    if (!required) return true;
    let user: any = null;
    try { user = JSON.parse(localStorage.getItem('user') || 'null'); } catch { user = null; }
    if (!user) return this.router.createUrlTree(['/auth/login']);
    if (user.role === 'SuperAdmin') return this.router.createUrlTree(['/unauthorized']);
    return enabledModulesOf(user).includes(required) ? true : this.router.createUrlTree(['/unauthorized']);
  }
}
