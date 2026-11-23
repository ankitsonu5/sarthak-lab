import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { InvoiceDetail } from './invoice-detail/invoice-detail';
import { RoleGuard } from '../core/guards/role.guard';

const routes: Routes = [
  {
    // InvoiceList was an unfinished placeholder ("invoice-list works!").
    // The real invoice list lives at /cash-receipt/edit-record (Invoice Records Management).
    path: '',
    pathMatch: 'full',
    redirectTo: '/cash-receipt/edit-record'
  },
  {
    path: ':id',
    component: InvoiceDetail,
    canActivate: [RoleGuard],
    data: { permissions: ['manage_appointments', 'manage_system'] }
  }
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule]
})
export class BillingRoutingModule { }
