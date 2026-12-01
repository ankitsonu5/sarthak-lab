import { Component, HostListener, inject } from '@angular/core';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';
import { filter } from 'rxjs/operators';
import { Sidebar } from './sidebar/sidebar';
import { Footer } from './footer/footer';
import { CoreModule } from './core-module';
import { LayoutService } from './services/layout.service';

@Component({
  selector: 'app-protected-layout',
  standalone: true,
  imports: [CommonModule, RouterModule, Sidebar, Footer, CoreModule],
  templateUrl: './protected-layout.component.html',
  styleUrls: ['./protected-layout.component.css']
  // NOTE: Removed OnPush to allow child components (Dashboard, etc.) to update automatically
  // when async data arrives. OnPush was blocking change detection propagation.
})
export class ProtectedLayoutComponent {
  readonly layout = inject(LayoutService);

  constructor(router: Router) {
    // Close the mobile drawer after navigating
    router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => this.layout.closeSidebar());
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.layout.closeSidebar();
  }
}
