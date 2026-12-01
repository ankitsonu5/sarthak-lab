import { Injectable } from '@angular/core';
import { CanActivate, ActivatedRouteSnapshot, RouterStateSnapshot, Router } from '@angular/router';
import { Auth } from '../services/auth';

@Injectable({
  providedIn: 'root'
})
export class RoleGuard implements CanActivate {

  constructor(
    private authService: Auth,
    private router: Router
  ) {}

  /**
   * Page grants (User.allowedRoutes, set by the LabAdmin in "User permissions") authorise custom roles exactly as
   * the server does (backend/security/policy.js grantRoutes). /pathology and /pathology-module are the same pages.
   * Never applies to SuperAdmin-only areas.
   */
  private hasPageGrant(user: any, url: string): boolean {
    const routes: string[] = Array.isArray(user?.allowedRoutes) ? user.allowedRoutes : [];
    if (!routes.length || user?.role === 'SuperAdmin') return false;
    const norm = (u: string) => (u || '').split('?')[0].replace(/^\/pathology-module\//, '/pathology/').replace(/\/+$/, '');
    const target = norm(url);
    if (target.startsWith('/super-admin')) return false;
    return routes.some((r) => { const g = norm(String(r)); return !!g && (target === g || target.startsWith(g + '/')); });
  }

  canActivate(
    route: ActivatedRouteSnapshot,
    state: RouterStateSnapshot
  ): boolean {
    const user = this.authService.getCurrentUser();

    if (!user) {
      this.router.navigate(['/auth/login']);
      return false;
    }

    // Check for required roles
    const requiredRoles = route.data['roles'] as string[];
    if (requiredRoles && requiredRoles.length > 0) {
      if (!requiredRoles.includes(user.role) && !this.hasPageGrant(user, state.url)) {
        this.router.navigate(['/unauthorized']);
        return false;
      }
    }

    // Check for required permissions
    const requiredPermissions = route.data['permissions'] as string[];
    if (requiredPermissions && requiredPermissions.length > 0) {
      if (!this.authService.hasAnyPermission(requiredPermissions)) {
        this.router.navigate(['/unauthorized']);
        return false;
      }
    }

    return true;
  }
}
