import { Component, OnInit, OnDestroy, HostListener, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { enabledModulesOf } from '../guards/module.guard';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, NavigationEnd } from '@angular/router';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';
import { Auth, User } from '../services/auth';
import { DeleteConfirmationModalComponent } from '../../shared/components/delete-confirmation-modal/delete-confirmation-modal.component';
import { DeleteSuccessModalComponent } from '../../shared/components/delete-success-modal/delete-success-modal.component';
import { LabSettingsService, LabSettings } from '../../setup/lab-setup/lab-settings.service';
import { DefaultLabConfigService } from '../services/default-lab-config.service';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    DeleteConfirmationModalComponent,
    DeleteSuccessModalComponent,
    IconComponent
  ],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
  changeDetection: ChangeDetectionStrategy.OnPush // PERFORMANCE FIX: OnPush change detection
})
export class Sidebar implements OnInit, OnDestroy {
  currentUser: User | null = null;
  private subscription = new Subscription();
  // Logout confirmation modal state
  showLogoutConfirm = false;
  // Logout success modal state
  showLogoutSuccess = false;
  // Lab settings for dynamic logo
  labSettings: LabSettings | null = null;
  labLogoUrl: string = '';

  openLogoutConfirm(): void {
    this.showLogoutConfirm = true;
    this.isSettingsOpen = false;
  }

  cancelLogout(): void {
    this.showLogoutConfirm = false;
  }

  confirmLogout(): void {
    // Perform logout immediately
    this.authService.logout();
    // Close confirm and show success toast/modal, then navigate on close
    this.showLogoutConfirm = false;
    this.showLogoutSuccess = true;
  }

  onLogoutSuccessClosed(): void {
    this.showLogoutSuccess = false;
    this.router.navigate(['/auth/login']);
  }

  isSettingsOpen = false;


  // Cached sections to avoid rebuilds during change detection
  sidebarSections: Array<{ icon: string; title: string; superAdminOnly?: boolean; children: Array<{ label: string; route: string; queryParams?: any }> }> = [];

  // trackBy functions to stabilize DOM
  trackSection = (_: number, s: any) => s?.title;
  trackChild = (_: number, c: any) => c?.route;


  expandedSections: { [key: string]: boolean } = {
    'Lab Settings': false,
    'Patients': false,
    'Tests / Lab Reports': false,
    'Appointments / Sample Collection': false,
    'Billing / Payments': false,
    'Inventory': false,
    'Analytics / Reports': false,
    'Setup': false
  };

  constructor(
    private authService: Auth,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private labService: LabSettingsService,
    public defaultLabConfig: DefaultLabConfigService
  ) {}

  avatarUrl(): string | null {
    const raw = this.currentUser?.profilePicture || '';
    if (!raw) return null;
    if (/^https?:\/\//.test(raw)) return raw;
    // If it already begins with /uploads, keep as-is so proxy serves it in dev and same-origin in prod
    if (raw.startsWith('/uploads/')) return raw;
    // Fallback: if some older records stored relative without leading slash
    return raw.startsWith('/') ? raw : '/' + raw;
  }

  ngOnInit(): void {
    // Load lab settings for logo
    this.loadLabSettings();

    // Subscribe to current user changes
    this.subscription.add(
      this.authService.currentUser$.subscribe(user => {
        this.currentUser = user;
        this.setDefaultExpandedSection();
        this.buildSidebarSections();
        this.expandActiveSection();
        this.cdr.markForCheck(); // Trigger change detection for OnPush
      })
    );

    // Keep the active section open/highlighted when navigating
    this.subscription.add(
      this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
        this.expandActiveSection();
        this.cdr.markForCheck();
      })
    );
  }

  private loadLabSettings(): void {
    // Load from cache first
    try {
      const cached = localStorage.getItem('labSettings');
      if (cached) {
        this.labSettings = JSON.parse(cached);
        this.labLogoUrl = this.defaultLabConfig.getLabLogo(this.labSettings?.logoDataUrl || this.labSettings?.sideLogoDataUrl);
        this.cdr.markForCheck();
      }
    } catch {}

    // Then fetch fresh data
    this.labService.getMyLab().subscribe({
      next: (res) => {
        this.labSettings = res.lab || this.labSettings;
        this.labLogoUrl = this.defaultLabConfig.getLabLogo(this.labSettings?.logoDataUrl || this.labSettings?.sideLogoDataUrl);
        this.cdr.markForCheck();
      },
      error: () => {
        // Use default logo if fetch fails
        this.labLogoUrl = this.defaultLabConfig.getLabLogo();
        this.cdr.markForCheck();
      }
    });
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
  }

  getUserInitial(): string {
    if (!this.currentUser) return 'U';
    return this.currentUser.firstName?.charAt(0).toUpperCase() || 'U';
  }

  logout(): void {
    this.openLogoutConfirm();
  }

  toggleSettings(): void {
    this.isSettingsOpen = !this.isSettingsOpen;
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    const target = event.target as HTMLElement;
    const settingsDropdown = target.closest('.settings-dropdown');

    if (!settingsDropdown && this.isSettingsOpen) {
      this.isSettingsOpen = false;
    }
  }

  setDefaultExpandedSection(): void {
    if (!this.currentUser) return;

    // Reset all sections to closed first
    Object.keys(this.expandedSections).forEach(key => {
      this.expandedSections[key] = false;
    });

    // Default: expand Dashboard for all roles
    this.expandedSections['Dashboard (Home)'] = true;
  }



  // Build and cache sidebar sections once per user change
  private buildSidebarSections() {
    // SuperAdmin gets different sidebar - only lab management
    if (this.currentUser?.role === 'SuperAdmin') {
      this.sidebarSections = [
        {
          icon: 'fa-solid fa-building',
          title: 'Lab Management',
          children: [
            { label: 'All Labs', route: '/super-admin/dashboard', queryParams: { filter: 'all' } },
            { label: 'Pending Approvals', route: '/super-admin/dashboard', queryParams: { filter: 'pending' } },
            { label: 'Active Labs', route: '/super-admin/dashboard', queryParams: { filter: 'active' } }
          ]
        },
        {
          icon: 'fa-solid fa-credit-card',
          title: 'Subscriptions',
          children: [
            { label: 'All Subscriptions', route: '/super-admin/subscriptions' },
            { label: 'Expiring Trials', route: '/super-admin/subscriptions', queryParams: { status: 'expiring' } },
            { label: 'Expired Trials', route: '/super-admin/subscriptions', queryParams: { status: 'expired' } }
          ]
        },
        {
          icon: 'fa-solid fa-tags',
          title: 'Pricing & Plans',
          children: [
            { label: 'Manage Plans', route: '/super-admin/plans' }
          ]
        },
        {
          icon: 'fa-solid fa-users',
          title: 'User Management',
          children: [
            { label: 'Create User', route: '/super-admin/users/create' },
	            { label: 'Manage Users', route: '/super-admin/users' },
	            { label: 'Roles & Permissions', route: '/roles/list' }
          ]
        }
      ];
      return;
    }

	    // Lab users (LabAdmin, Technician, etc.) get full pathology sidebar
	    const allSections: any[] = [
      {
        icon: 'fa-solid fa-cog',
        title: 'Lab Settings',
        children: [
          { label: 'Lab Setup', route: '/lab-setup' },
          { label: 'Template Setup', route: '/lab-setup/template-setup' }
        ]
      },
      {
        icon: 'fa-solid fa-gear',
        title: 'Setup',
        children: [

          { label: 'Doctors', route: '/setup/doctors' },
          { label: 'Doctor List', route: '/setup/doctors/doctor-list' },
          { label: 'Category Heads', route: '/setup/category-heads' },
          { label: 'Prefixes', route: '/setup/prefixes' },
          { label: 'Test Master', route: '/setup/pathology/test-master' },
          { label: 'Test Entry', route: '/setup/pathology/test-entry' },
          { label: 'Test Database', route: '/setup/pathology/test-database' },
          { label: 'Test Panels', route: '/setup/pathology/test-panels' },
          { label: 'Reference Ranges', route: '/setup/pathology/reference-ranges' }
        ]
      },
      {
        icon: 'fa-solid fa-user-injured',
        title: 'Patients',
        children: [
          { label: 'All Patients', route: '/reception/search-patient' },
          { label: 'Register Patient', route: '/reception/patient-registration' }
        ]
      },
      {
        icon: 'fa-solid fa-flask-vial',
        title: 'Tests / Lab Reports',
        children: [
          { label: 'Generate Report', route: '/pathology/test-report' },
          { label: 'All Reports', route: '/pathology/all-reports' },
          { label: 'Verification Queue', route: '/pathology-module/report-verification' },
          { label: 'Reports Records', route: '/pathology/reports-records' },
          { label: 'Test Summary', route: '/pathology/test-summary' }
        ]
      },
      {
        icon: 'fa-solid fa-calendar-check',
        title: 'Appointments / Sample Collection',
        children: [
          { label: 'All Appointments', route: '/appointments' },
          { label: 'Scheduled Tests', route: '/pathology/scheduled-tests' },
          { label: 'Register Sample', route: '/pathology/registration' }
        ]
      },
      {
        icon: 'fa-solid fa-credit-card',
        title: 'Billing / Payments',
        children: [
          { label: 'Receive Cash', route: '/cash-receipt/register-opt-ipd' },
          { label: 'Invoices', route: '/cash-receipt/edit-record' },
          { label: 'Receipts Edit History', route: '/cash-receipt/edit-history' }
        ]
      },
      {
        icon: 'fa-solid fa-boxes-stacked',
        title: 'Inventory',
        children: [
          { label: 'Manage Equipment / Reagents', route: '/inventory/manage' },
          { label: 'Track Stock & Expiry', route: '/inventory/stock-expiry' }
        ]
      },
      {
        icon: 'fa-solid fa-chart-line',
        title: 'Analytics / Reports',
        children: [
          { label: 'Daily Cash Report', route: '/reporting/daily-cash-report' },
          { label: 'Daily Cash Summary', route: '/reporting/daily-cash-summary' }
        ]
      },
	      {
	        icon: 'fa-solid fa-credit-card',
	        title: 'Subscription',
	        children: [
	          { label: 'My Subscription', route: '/pathology/my-subscription' }
	        ]
	      }
	    ];

	    // Lab owner roles get their own User Management section
	    if (this.currentUser && (this.currentUser.role === 'LabAdmin' || this.currentUser.role === 'Admin')) {
	      allSections.push({
	        icon: 'fa-solid fa-users-gear',
	        title: 'User Management',
	        children: [
	          { label: 'Roles & Permissions', route: '/roles/list' }
	        ]
	      });
	    }

    const applyAllowedRoutes = (sections: any[]) => {
      const user = this.currentUser as any;
      const allowed: string[] = (user && Array.isArray(user.allowedRoutes)) ? user.allowedRoutes : [];

      // If no user, SuperAdmin, or no explicit allowedRoutes, show full sidebar
      if (!user || user.role === 'SuperAdmin' || !allowed.length) return sections;

	      const allowedSet = new Set(allowed);
	      // Lab owner should never lose access to subscription page even if they
	      // misconfigure permissions for themselves. For all other roles,
	      // Subscription visibility is fully controlled via allowedRoutes.
	      const forceSubscription = user.role === 'LabAdmin';

	      const mapped = sections.map(s => ({
        ...s,
        children: (s.children || []).filter((c: any) => {
          // If /lab-setup is allowed, also allow its child Template Setup route
          if (c.route === '/lab-setup/template-setup' && allowedSet.has('/lab-setup')) return true;

          // "Invoices" moved from the /billing placeholder to the real list; keep existing '/billing' permissions working
          if (c.route === '/cash-receipt/edit-record' && allowedSet.has('/billing')) return true;

	          // Always show subscription page for LabAdmin (lab owner), even if not in allowedRoutes yet
	          if (forceSubscription && c.route === '/pathology/my-subscription') return true;
	  
	          // Built-in verifier roles always see the verification queue (mirrors the API VERIFY rule)
	          if (c.route === '/pathology-module/report-verification' && ['LabAdmin', 'Admin', 'Pathologist'].includes(user.role)) return true;

	          // Lab owner roles can always see Roles & Permissions
	          if (user && (user.role === 'LabAdmin' || user.role === 'Admin') && c.route === '/roles/list') return true;

          return allowedSet.has(c.route);
        })
      }));

      // Remove empty sections so user never sees a heading with no items
      return mapped.filter(s => (s.children || []).length > 0);
    };

    // Hide links the role guard would reject (keep in sync with app-routing-module data.roles)
    const ADMIN_ONLY_PREFIXES = ['/setup', '/lab-setup'];
    const isLabOwner = !!this.currentUser && ['Admin', 'LabAdmin'].includes(this.currentUser.role);
    const roleFiltered = isLabOwner
      ? allSections
      : allSections
          .map(s => ({ ...s, children: s.children.filter((c: any) => !ADMIN_ONLY_PREFIXES.some(p => c.route === p || c.route.startsWith(p + '/'))) }))
          .filter(s => s.children.length > 0);

    // Phase 2 (Stage B): hide routes of modules not enabled for this lab (backend enforces the same rule)
    const mods = enabledModulesOf(this.currentUser);
    const MODULE_ROUTES: Record<string, string> = { '/appointments': 'hospital', '/inventory': 'inventory' };
    const moduleOf = (route: string) => Object.keys(MODULE_ROUTES).find(p => route === p || route.startsWith(p + '/'));
    const moduleFiltered = roleFiltered
      .map(s => ({ ...s, children: s.children.filter((c: any) => { const m = moduleOf(c.route); return !m || mods.includes(MODULE_ROUTES[m]); }) }))
      .filter(s => s.children.length > 0)
      // Pathology-only labs: no hospital terminology in the navigation
      .map(s => (!mods.includes('hospital') && s.title === 'Appointments / Sample Collection') ? { ...s, title: 'Sample Collection' } : s);

    // Unified sidebar for all roles; allowedRoutes will trim items per user
    this.sidebarSections = applyAllowedRoutes(moduleFiltered);
    return;
  }

  // Backward-compat shim for template usage
  getSidebarSections() { return this.sidebarSections; }

  /** Consistent SVG icon per section (see shared/components/icon). */
  private static readonly SECTION_ICONS: Record<string, string> = {
    'Lab Management': 'building',
    'Subscriptions': 'credit-card',
    'Pricing & Plans': 'tag',
    'User Management': 'users',
    'Lab Settings': 'settings',
    'Setup': 'sliders',
    'Patients': 'heart-pulse',
    'Tests / Lab Reports': 'flask',
    'Appointments / Sample Collection': 'calendar-check',
    'Sample Collection': 'calendar-check',
    'Billing / Payments': 'receipt',
    'Inventory': 'boxes',
    'Analytics / Reports': 'chart-line',
    'Subscription': 'credit-card'
  };

  getSectionIcon(title: string): string {
    return Sidebar.SECTION_ICONS[title] || 'layers';
  }

  // Get dashboard route based on role
  getDashboardRoute(): string {
    if (!this.currentUser) return '/auth/login';

    switch (this.currentUser.role) {
      case 'SuperAdmin':
        return '/super-admin/dashboard';
      case 'LabAdmin':
      case 'Technician':
      case 'Receptionist':
      case 'Pathology':
        return '/dashboard/pathology';
      case 'Admin':
        return '/dashboard/admin';
      default:
        return '/dashboard/pathology';
    }
  }

  // Get dashboard label based on role
  getDashboardLabel(): string {
    if (!this.currentUser) return 'Dashboard';

    switch (this.currentUser.role) {
      case 'SuperAdmin':
        return 'Super Admin Dashboard';
      case 'LabAdmin':
      case 'Technician':
      case 'Receptionist':
      case 'Pathology':
        return 'Lab Dashboard';
      case 'Admin':
        return 'Admin Dashboard';
      default:
        return 'Dashboard';
    }
  }

  toggleSection(sectionTitle: string) {
    const willOpen = !this.expandedSections[sectionTitle];

    // Accordion: only one section open at a time
    Object.keys(this.expandedSections).forEach(key => {
      this.expandedSections[key] = false;
    });
    this.expandedSections[sectionTitle] = willOpen;

    // After the expand transition, gently bring the opened group into view
    // (only scrolls if it is actually cut off; never hides the items above)
    if (willOpen) {
      setTimeout(() => this.revealSection(sectionTitle), 260);
    }
  }

  private revealSection(sectionTitle: string) {
    try {
      const el = document.querySelector(`.sidebar-section[data-section="${CSS.escape(sectionTitle)}"]`);
      (el as HTMLElement | null)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch {}
  }

  /** True when the current URL belongs to one of the section's links */
  sectionHasActiveRoute(section: { children: Array<{ route: string }> }): boolean {
    const url = (this.router.url || '').split('?')[0];
    return (section.children || []).some(c => url === c.route || url.startsWith(c.route + '/'));
  }

  /** Open the section that contains the current page (on load / navigation) */
  private expandActiveSection(): void {
    const active = this.sidebarSections.find(s => this.sectionHasActiveRoute(s));
    if (!active) return;
    Object.keys(this.expandedSections).forEach(key => (this.expandedSections[key] = false));
    this.expandedSections[active.title] = true;
  }

  isSectionExpanded(sectionTitle: string): boolean {
    return this.expandedSections[sectionTitle] || false;
  }
}
