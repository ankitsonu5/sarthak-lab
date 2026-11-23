import { Component, OnInit, ChangeDetectorRef, OnDestroy } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { Subject } from 'rxjs';
import { takeUntil, timeout } from 'rxjs/operators';

interface AdminUser {
  _id: string;
  firstName: string;
  lastName: string;
  email: string;
  profilePicture?: string;
}

interface Lab {
  _id: string;
  labCode: string;
  labName: string;
  email: string;
  phone: string;
  city: string;
  state: string;
  subscriptionPlan: string;
  subscriptionStatus: string;
  approvalStatus: string;
  trialEndsAt?: string;
  totalUsers: number;
  totalPatients: number;
  totalReports: number;
  createdAt: string;
  adminUser?: AdminUser; // Lab admin user details
}

interface DashboardStats {
  totalLabs: number;
  pendingApprovals: number;
  activeLabs: number;
  trialLabs: number;
  basicLabs: number;
  premiumLabs: number;
}

@Component({
  selector: 'app-super-admin-dashboard',
  standalone: false,
  templateUrl: './super-admin-dashboard.component.html',
  styleUrls: ['./super-admin-dashboard.component.css']
})
export class SuperAdminDashboardComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  dataLoaded = false;

  stats: DashboardStats = {
    totalLabs: 0,
    pendingApprovals: 0,
    activeLabs: 0,
    trialLabs: 0,
    basicLabs: 0,
    premiumLabs: 0
  };

  labs: Lab[] = [];
  filteredLabs: Lab[] = [];
  loading = false;
  error = '';
  lastUpdated: Date | null = null;

  // Filters
  filterStatus: string = 'all'; // all, pending, approved, rejected
  filterPlan: string = 'all'; // all, trial, basic, premium
  searchQuery: string = '';

  // View mode
  viewMode: 'table' | 'cards' = 'cards'; // Default to cards view

  // Client-side pagination
  readonly pageSize = 12;
  currentPage = 1;

  // Lab id currently being approved/rejected (prevents double submits)
  busyLabId: string | null = null;

  // Total reported by the API (to detect a truncated list)
  serverTotal = 0;

  constructor(
    private http: HttpClient,
    private router: Router,
    private route: ActivatedRoute,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnDestroy(): void {
    clearTimeout(this.noticeTimer);
    this.destroy$.next();
    this.destroy$.complete();
  }

  ngOnInit(): void {
    this.buildKpis();
    // Try to load from cache first for instant display
    const cached = sessionStorage.getItem('superadmin_labs');
    if (cached) {
      try {
        this.labs = JSON.parse(cached);
        this.calculateStats();
        this.applyFilters();
        this.dataLoaded = true;
      } catch (e) { }
    }

    // Subscribe to query params
    this.route.queryParams.pipe(takeUntil(this.destroy$)).subscribe(params => {
      const filter = params['filter'];
      if (filter === 'all') {
        this.filterStatus = 'all';
        this.filterPlan = 'all';
      } else if (filter === 'pending') {
        this.filterStatus = 'pending';
        this.filterPlan = 'all';
      } else if (filter === 'active') {
        this.filterStatus = 'approved';
        this.filterPlan = 'all';
      }

      // Global header search (?q=term)
      if (typeof params['q'] === 'string') {
        this.searchQuery = params['q'];
      }
      this.currentPage = 1;

      // If we have cached data, just apply filters
      if (this.dataLoaded && this.labs.length > 0) {
        this.applyFilters();
      }

      // Load fresh data in background (or immediately if no cache)
      if (!this.loading) {
        this.loadDashboardData(!this.dataLoaded);
      }
    });
  }

  loadDashboardData(showLoading = true): void {
    if (showLoading) {
      this.loading = true;
    }
    this.error = '';

    const apiUrl = `${environment.apiUrl || 'http://localhost:3000/api'}/lab-management/labs`;
    const token = localStorage.getItem('token');

    this.http.get<any>(apiUrl, {
      // no-cache: bypass the global CacheInterceptor so Refresh and post-approve/reject reloads get live data
      headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-cache' },
      // API defaults to 100 per page; stats are computed from this list, so load all labs
      params: { limit: '1000' }
    }).pipe(
      timeout(10000), // 10 second timeout
      takeUntil(this.destroy$)
    ).subscribe({
      next: (response) => {
        this.labs = response.labs || [];
        this.serverTotal = response.pagination?.total ?? this.labs.length;
        // Cache for instant load next time
        sessionStorage.setItem('superadmin_labs', JSON.stringify(this.labs));
        this.dataLoaded = true;
        this.lastUpdated = new Date();
        this.calculateStats();
        this.applyFilters();
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (error) => {
        if (error.name === 'TimeoutError') {
          this.error = 'Request timed out. Please try again.';
        } else {
          this.error = error.error?.message || error.message || 'Failed to load labs';
        }
        this.loading = false;
        this.cdr.markForCheck();
      }
    });
  }

  refreshData(): void {
    sessionStorage.removeItem('superadmin_labs');
    this.loadDashboardData(true);
  }

  calculateStats(): void {
    this.stats.totalLabs = this.labs.length;
    this.stats.pendingApprovals = this.labs.filter(l => l.approvalStatus === 'pending').length;
    this.stats.activeLabs = this.labs.filter(l => l.approvalStatus === 'approved').length;
    this.stats.trialLabs = this.labs.filter(l => l.subscriptionPlan === 'trial').length;
    this.stats.basicLabs = this.labs.filter(l => l.subscriptionPlan === 'basic').length;
    this.stats.premiumLabs = this.labs.filter(l => l.subscriptionPlan === 'premium').length;
    this.buildKpis();
  }

  kpis: Array<{
    key: string; label: string; icon: string; tone: string; value: number;
    status: string; plan: string; hint: string;
  }> = [];

  private buildKpis(): void {
    const s = this.stats;
    const pct = (n: number) => `${this.share(n)}% of all labs`;
    this.kpis = [
      { key: 'total', label: 'Total Labs', icon: 'building', tone: 'blue', value: s.totalLabs, status: 'all', plan: 'all', hint: 'All registered labs' },
      { key: 'pending', label: 'Pending Approvals', icon: 'clock', tone: 'amber', value: s.pendingApprovals, status: 'pending', plan: 'all', hint: s.pendingApprovals ? 'Needs your review' : 'Nothing to review' },
      { key: 'active', label: 'Active Labs', icon: 'circle-check', tone: 'green', value: s.activeLabs, status: 'approved', plan: 'all', hint: pct(s.activeLabs) },
      { key: 'trial', label: 'Trial Plans', icon: 'gift', tone: 'cyan', value: s.trialLabs, status: 'all', plan: 'trial', hint: pct(s.trialLabs) },
      { key: 'basic', label: 'Basic Plans', icon: 'package', tone: 'indigo', value: s.basicLabs, status: 'all', plan: 'basic', hint: pct(s.basicLabs) },
      { key: 'premium', label: 'Premium Plans', icon: 'crown', tone: 'gold', value: s.premiumLabs, status: 'all', plan: 'premium', hint: pct(s.premiumLabs) }
    ];
  }

  trackKpi = (_: number, k: { key: string }) => k.key;

  formatLocation(lab: Lab): string {
    return [lab.city, lab.state].filter(Boolean).join(', ');
  }

  isKpiSelected(k: { status: string; plan: string }): boolean {
    return this.filterStatus === k.status && this.filterPlan === k.plan;
  }

  applyFilters(): void {
    let filtered = [...this.labs];

    // Filter by approval status
    if (this.filterStatus !== 'all') {
      filtered = filtered.filter(l => l.approvalStatus === this.filterStatus);
    }

    // Filter by subscription plan
    if (this.filterPlan !== 'all') {
      filtered = filtered.filter(l => l.subscriptionPlan === this.filterPlan);
    }

    // Search filter
    if (this.searchQuery.trim()) {
      const query = this.searchQuery.toLowerCase();
      filtered = filtered.filter(l =>
        l.labName.toLowerCase().includes(query) ||
        l.labCode.toLowerCase().includes(query) ||
        l.email.toLowerCase().includes(query) ||
        l.city.toLowerCase().includes(query)
      );
    }

    this.filteredLabs = filtered;
    if (this.currentPage > this.totalPages) {
      this.currentPage = this.totalPages;
    }
  }

  onFilterChange(): void {
    this.currentPage = 1;
    this.applyFilters();
  }

  quickFilter(status: string, plan: string): void {
    this.filterStatus = status;
    this.filterPlan = plan;
    this.currentPage = 1;
    this.applyFilters();
  }

  // ---------- Pagination ----------
  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredLabs.length / this.pageSize));
  }

  get pagedLabs(): Lab[] {
    const start = (this.currentPage - 1) * this.pageSize;
    return this.filteredLabs.slice(start, start + this.pageSize);
  }

  get pageStart(): number {
    return this.filteredLabs.length ? (this.currentPage - 1) * this.pageSize + 1 : 0;
  }

  get pageEnd(): number {
    return Math.min(this.currentPage * this.pageSize, this.filteredLabs.length);
  }

  goToPage(page: number): void {
    this.currentPage = Math.min(Math.max(1, page), this.totalPages);
  }

  // ---------- Filters ----------
  get hasActiveFilters(): boolean {
    return this.filterStatus !== 'all' || this.filterPlan !== 'all' || !!this.searchQuery.trim();
  }

  clearFilters(): void {
    this.filterStatus = 'all';
    this.filterPlan = 'all';
    this.searchQuery = '';
    this.currentPage = 1;
    this.applyFilters();
  }

  /** Share of all labs in percent (real data only; 0 when there are no labs). */
  share(count: number): number {
    return this.stats.totalLabs ? Math.round((count / this.stats.totalLabs) * 100) : 0;
  }

  getSubscriptionDotClass(lab: Lab): string {
    switch (lab.subscriptionStatus) {
      case 'active': return 'dot-success';
      case 'pending': return 'dot-warning';
      case 'expired':
      case 'cancelled': return 'dot-danger';
      default: return 'dot-muted';
    }
  }

  trackLab = (_: number, lab: Lab) => lab._id;

  // Inline success/error feedback (replaces blocking alert())
  notice: { type: 'success' | 'error'; text: string } | null = null;
  private noticeTimer: any;

  private showNotice(type: 'success' | 'error', text: string): void {
    this.notice = { type, text };
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { this.notice = null; this.cdr.markForCheck(); }, 4000);
    this.cdr.markForCheck();
  }

  approveLab(labId: string, event?: Event): void {
    event?.stopPropagation();
    if (this.busyLabId || !confirm('Are you sure you want to approve this lab?')) {
      return;
    }

    const apiUrl = `${environment.apiUrl || 'http://localhost:3000/api'}/lab-management/labs/${labId}/approve`;
    const token = localStorage.getItem('token');
    this.busyLabId = labId;

    this.http.put<any>(apiUrl, {}, {
      headers: { Authorization: `Bearer ${token}` }
    }).subscribe({
      next: () => {
        this.busyLabId = null;
        this.showNotice('success', 'Lab approved successfully.');
        this.refreshData();
      },
      error: (error) => {
        this.busyLabId = null;
        this.showNotice('error', error.error?.message || 'Failed to approve lab');
      }
    });
  }

  rejectLab(labId: string, event?: Event): void {
    event?.stopPropagation();
    if (this.busyLabId) {
      return;
    }
    const reason = prompt('Enter rejection reason:');
    if (!reason) {
      return;
    }

    const apiUrl = `${environment.apiUrl || 'http://localhost:3000/api'}/lab-management/labs/${labId}/reject`;
    const token = localStorage.getItem('token');
    this.busyLabId = labId;

    this.http.put<any>(apiUrl, { reason }, {
      headers: { Authorization: `Bearer ${token}` }
    }).subscribe({
      next: () => {
        this.busyLabId = null;
        this.showNotice('success', 'Lab rejected.');
        this.refreshData();
      },
      error: (error) => {
        this.busyLabId = null;
        this.showNotice('error', error.error?.message || 'Failed to reject lab');
      }
    });
  }

  getStatusBadgeClass(status: string): string {
    switch (status) {
      case 'pending': return 'badge-warning';
      case 'approved': return 'badge-success';
      case 'rejected': return 'badge-danger';
      default: return 'badge-secondary';
    }
  }

  getPlanBadgeClass(plan: string): string {
    switch (plan) {
      case 'trial': return 'badge-info';
      case 'basic': return 'badge-primary';
      case 'premium': return 'badge-gold';
      default: return 'badge-secondary';
    }
  }

  formatDate(dateString: string): string {
    if (!dateString) return '-';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  toggleViewMode(): void {
    this.viewMode = this.viewMode === 'table' ? 'cards' : 'table';
  }

  getAdminInitials(lab: Lab): string {
    if (!lab.adminUser) {
      // No lab admin yet: use the lab name's initials (e.g. "QA Test Lab" -> "QT")
      const words = (lab.labName || '').trim().split(/\s+/).filter(Boolean);
      return ((words[0]?.[0] || 'L') + (words[1]?.[0] || '')).toUpperCase();
    }
    const firstName = lab.adminUser.firstName || '';
    const lastName = lab.adminUser.lastName || '';
    return (firstName.charAt(0) + lastName.charAt(0)).toUpperCase() || 'LA';
  }

  getAdminProfilePicture(lab: Lab): string | null {
    if (!lab.adminUser?.profilePicture) return null;
    const pic = lab.adminUser.profilePicture;
    // If it's already a full URL, return as-is
    if (pic.startsWith('http://') || pic.startsWith('https://')) return pic;
    // If it starts with /uploads, proxy will handle it
    if (pic.startsWith('/uploads/')) return pic;
    // Otherwise prepend /
    return pic.startsWith('/') ? pic : '/' + pic;
  }

  isTrialExpiring(lab: Lab): boolean {
    if (lab.subscriptionPlan !== 'trial' || !lab.trialEndsAt) {
      return false;
    }
    const daysLeft = this.getDaysLeft(lab.trialEndsAt);
    return daysLeft <= 3 && daysLeft >= 0;
  }

  getDaysLeft(dateString: string): number {
    if (!dateString) return -1;
    const endDate = new Date(dateString);
    const today = new Date();
    const diffTime = endDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays;
  }

  viewLabProfile(labId: string): void {
    this.router.navigate(['/super-admin/lab', labId]);
  }
}

