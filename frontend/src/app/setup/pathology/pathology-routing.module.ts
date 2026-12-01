import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';

const routes: Routes = [
  {
    path: 'test-master',
    loadComponent: () => import('./test-master/test-master.component').then(m => m.TestMasterComponent)
  },

  {
    path: 'reference-ranges',
    loadComponent: () => import('./reference-ranges/reference-ranges.component').then(m => m.ReferenceRangesComponent)
  },
  {
    path: 'test-database',
    loadComponent: () => import('./test-database/test-database.component').then(m => m.TestDatabaseComponent)
  },
  {
    path: 'test-entry',
    loadComponent: () => import('./test-entry/test-entry.component').then(m => m.TestEntryComponent)
  },
  {
    path: 'test-detail/:id',
    loadComponent: () => import('./test-detail/test-detail.component').then(m => m.TestDetailComponent)
  },
  {
    path: 'test-panels',
    loadComponent: () => import('./test-panels/test-panels.component').then(m => m.TestPanelsComponent)
  },
  {
    path: 'test-panels/new',
    loadComponent: () => import('./test-panels/test-panel-form/test-panel-form.component').then(m => m.TestPanelFormComponent)
  },
  {
    path: 'test-panels/:id/view',
    loadComponent: () => import('./test-panels/test-panel-view/test-panel-view.component').then(m => m.TestPanelViewComponent)
  },
  {
    path: 'test-panels/:id/edit',
    loadComponent: () => import('./test-panels/test-panel-form/test-panel-form.component').then(m => m.TestPanelFormComponent)
  },

  // BUG-044: removed dead commented-out routes (report-templates, patient-test-entry, report-generation,
  // report-history) - their components do not exist and no menu links point to them.
  {
    path: '',
    redirectTo: 'test-database',
    pathMatch: 'full'
  }
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule]
})
export class PathologyRoutingModule { }
