import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { Login } from './login/login';
import { ForgotPassword } from './forgot-password/forgot-password';
import { ResetPasswordComponent } from './reset-password/reset-password';
import { LabRegisterComponent } from './lab-register/lab-register.component';
import { CreatePasswordComponent } from './create-password/create-password';

const routes: Routes = [
  { path: '', redirectTo: '/auth/login', pathMatch: 'full' },
  { path: 'login', component: Login },
  // Public lab registration
  { path: 'lab-register', component: LabRegisterComponent },
  // User creation now renders inside the app layout; keep the old URL working
  { path: 'register', redirectTo: '/super-admin/users/create', pathMatch: 'full' },
  { path: 'forgot-password', component: ForgotPassword },
	  { path: 'reset-password', component: ResetPasswordComponent },
	  { path: 'create-password', component: CreatePasswordComponent }
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule]
})
export class AuthRoutingModule { }
