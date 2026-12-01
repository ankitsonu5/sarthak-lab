import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { Auth, RegisterRequest } from '../../core/services/auth';

@Component({
  selector: 'app-register',
  // Standalone so it can render inside the protected app layout (/super-admin/users/create)
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule, IconComponent],
  templateUrl: './register.html',
  styleUrl: './register.css'
})
export class Register implements OnInit {
  registerForm!: FormGroup;
  loading = false;
  error = '';
  success = '';

  roles = ['SuperAdmin', 'LabAdmin', 'Admin', 'Pathology', 'Technician', 'Doctor', 'Receptionist'];

  constructor(
    private fb: FormBuilder,
    private auth: Auth,
    private router: Router,
    private location: Location,
    // App is zoneless: async results must request a view update explicitly
    private cdr: ChangeDetectorRef
  ) {}

  /** Where "Back" goes when there is no in-app history (e.g. page opened directly). */
  get homeRoute(): string {
    return this.auth.getCurrentUser()?.role === 'SuperAdmin' ? '/super-admin/dashboard' : '/dashboard';
  }

  goBack(): void {
    if (window.history.length > 1) {
      this.location.back();
    } else {
      this.router.navigate([this.homeRoute]);
    }
  }

  goToManageUsers(): void {
    this.router.navigate([this.auth.getCurrentUser()?.role === 'SuperAdmin' ? '/super-admin/users' : '/roles/list']);
  }

  ngOnInit(): void {
    this.registerForm = this.fb.group({
      firstName: ['', Validators.required],
      lastName: [''],
      username: ['', Validators.required],
      email: ['', [Validators.required, Validators.email]],
      // Required + unique in the backend User model (missing phone caused a 500 on submit)
      phone: ['', [Validators.required, Validators.pattern(/^[0-9+\-\s]{7,15}$/)]],
      role: ['Admin', Validators.required],
      password: ['', [Validators.required, Validators.minLength(6)]]
    });
  }

  onSubmit(): void {
    if (this.registerForm.invalid) {
      this.error = 'Please fill all required fields correctly.';
      return;
    }

    this.loading = true;
    this.error = '';
    this.success = '';

    const payload: RegisterRequest = this.registerForm.value;

    this.auth.adminCreateUser(payload).subscribe({
      next: (res) => {
        this.loading = false;
        this.success = `User "${res.user.firstName} ${res.user.lastName}" created successfully!`;
        this.cdr.markForCheck();

        // Reset form after 2 seconds
        setTimeout(() => {
          this.resetForm();
          this.success = '';
          this.cdr.markForCheck();
        }, 2000);
      },
      error: (err) => {
        this.loading = false;
        this.error = err?.error?.message || 'Failed to create user. Please try again.';
        this.cdr.markForCheck();
      }
    });
  }

  resetForm(): void {
    this.registerForm.reset({
      firstName: '',
      lastName: '',
      username: '',
      email: '',
      phone: '',
      role: 'Admin',
      password: ''
    });
    this.error = '';
    this.success = '';
  }

  get firstName() { return this.registerForm.get('firstName'); }
  get username() { return this.registerForm.get('username'); }
  get email() { return this.registerForm.get('email'); }
  get role() { return this.registerForm.get('role'); }
  get password() { return this.registerForm.get('password'); }
}
