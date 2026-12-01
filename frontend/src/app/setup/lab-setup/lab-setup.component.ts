import { Component, OnInit, ChangeDetectionStrategy, ChangeDetectorRef, ViewEncapsulation } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { LabSettingsService, LabSettings, CustomRole } from './lab-settings.service';
import { escapeHtml } from '../../shared/utils/escape-html';

@Component({
  selector: 'app-lab-setup',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, RouterModule],
  templateUrl: './lab-setup.component.html',
  styleUrls: ['./lab-setup.component.css', './lab-setup.redesign.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None
})
export class LabSetupComponent implements OnInit {
  form!: FormGroup;
  saving = false;
  preview: LabSettings | null = null;
  statusMessage: string | null = null;
  statusError = false;

  // Stepper Configuration
  currentStep: 'basic' | 'branding' | 'numbering' | 'notes' | 'layout' | 'roles' | 'preview' = 'basic';
  steps = ['basic', 'branding', 'numbering', 'notes', 'layout', 'roles', 'preview'];

  // Self-registration link & QR
  appOrigin = typeof window !== 'undefined' && (window as any).location ? (window as any).location.origin : '';
  labCode: string = '';
  selfRegLink: string = '';
  selfRegQrUrl: string = '';
  copyDone = false;

  // Custom Role Management
  customRoles: CustomRole[] = [];
  newRoleName = '';
  newRoleLabel = '';
  newRoleDescription = '';
  roleLoading = false;
  roleError: string | null = null;
  roleSuccess: string | null = null;

  constructor(
    private fb: FormBuilder,
    private api: LabSettingsService,
    private cdr: ChangeDetectorRef,
    private route: ActivatedRoute
  ) { }

  // ===== Redesign: stepper, validation, uploads =====
  readonly stepMeta: Array<{ key: string; label: string; hint: string }> = [
    { key: 'basic', label: 'Basic', hint: 'Lab details' }, { key: 'branding', label: 'Branding', hint: 'Logos & signature' },
    { key: 'numbering', label: 'Numbering', hint: 'Prefixes' }, { key: 'notes', label: 'Notes', hint: 'Report text' },
    { key: 'layout', label: 'Layout', hint: 'Print options' }, { key: 'roles', label: 'Roles', hint: 'Custom roles' },
    { key: 'preview', label: 'Preview', hint: 'Review & save' }];
  visited = new Set<string>(['basic']);
  dragOver: string | null = null;
  uploadError: string | null = null;
  readonly uploadSlots: Array<{ key: 'logoDataUrl' | 'sideLogoDataUrl' | 'signatureDataUrl'; label: string; hint: string }> = [
    { key: 'logoDataUrl', label: 'Main logo', hint: 'Top-left of the report' },
    { key: 'sideLogoDataUrl', label: 'Secondary logo', hint: 'Top-right (accreditation, group logo)' },
    { key: 'signatureDataUrl', label: 'Authorised signature', hint: 'Printed only on verified reports' }];

  isTruthy = (v: any) => !!v;
  stepIndex(key: string): number { return this.steps.indexOf(key); }
  stepState(key: string): 'active' | 'done' | 'pending' {
    if (key === this.currentStep) return 'active';
    return this.visited.has(key) && this.stepValid(key) ? 'done' : 'pending';
  }
  stepValid(key: string): boolean {
    if (!this.form) return true;
    if (key === 'basic') return ['labName', 'email', 'phone', 'altPhone', 'pincode', 'website'].every((c) => this.form.get(c)?.valid !== false);
    return true;
  }
  fieldError(name: string): string | null {
    const c = this.form?.get(name);
    if (!c || !c.errors || !(c.touched || c.dirty)) return null;
    if (c.errors['required']) return 'Required';
    if (c.errors['email']) return 'Enter a valid email';
    if (c.errors['pattern']) return name === 'pincode' ? 'Pincode must be 6 digits' : name === 'website' ? 'Start with http:// or https://' : 'Enter a valid 10-digit number';
    if (c.errors['maxlength']) return 'Too long';
    return 'Invalid';
  }
  private guardBasic(): boolean {
    if (this.currentStep !== 'basic' || this.stepValid('basic')) return true;
    ['labName', 'email', 'phone', 'altPhone', 'pincode', 'website'].forEach((c) => this.form.get(c)?.markAsTouched());
    this.statusMessage = 'Please fix the highlighted fields first.'; this.statusError = true; this.cdr.markForCheck();
    return false;
  }

  onDrop(ev: DragEvent, controlName: 'logoDataUrl' | 'sideLogoDataUrl' | 'signatureDataUrl') {
    ev.preventDefault(); this.dragOver = null;
    const file = ev.dataTransfer?.files?.[0];
    if (file) this.readImage(file, controlName);
  }
  removeImage(controlName: 'logoDataUrl' | 'sideLogoDataUrl' | 'signatureDataUrl') {
    this.form.get(controlName)?.setValue(''); this.form.markAsDirty(); this.updatePreview();
  }
  private readImage(file: File, controlName: 'logoDataUrl' | 'sideLogoDataUrl' | 'signatureDataUrl') {
    this.uploadError = null;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { this.uploadError = 'Use a PNG, JPG, WEBP or GIF image.'; this.cdr.markForCheck(); return; }
    if (file.size > 1024 * 1024) { this.uploadError = 'Image is larger than 1 MB. Please use a smaller file.'; this.cdr.markForCheck(); return; }
    const reader = new FileReader();
    reader.onload = () => { this.form.get(controlName)?.setValue(reader.result as string); this.form.markAsDirty(); this.updatePreview(); this.cdr.markForCheck(); };
    reader.readAsDataURL(file);
  }

  setStep(step: any) {
    if (step !== this.currentStep && !this.guardBasic()) return;
    this.visited.add(this.currentStep); this.visited.add(step);
    this.statusMessage = null;
    this.currentStep = step;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    this.cdr.markForCheck();
  }

  nextStep() {
    if (!this.guardBasic()) return;
    this.visited.add(this.currentStep);
    const idx = this.steps.indexOf(this.currentStep);
    if (idx < this.steps.length - 1) {
      this.currentStep = this.steps[idx + 1] as any;
      this.visited.add(this.currentStep);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      this.cdr.markForCheck();
    }
  }

  prevStep() {
    const idx = this.steps.indexOf(this.currentStep);
    if (idx > 0) {
      this.currentStep = this.steps[idx - 1] as any;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      this.cdr.markForCheck();
    }
  }

  ngOnInit(): void {
    this.form = this.fb.group({
      labName: ['', [Validators.required, Validators.maxLength(120)]], shortName: ['', Validators.maxLength(40)],
      addressLine1: [''], addressLine2: [''], city: [''], state: [''], pincode: ['', Validators.pattern(/^\d{6}$/)],
      phone: ['', Validators.pattern(/^(\+91[\s-]?)?[6-9]\d{9}$/)], altPhone: ['', Validators.pattern(/^(\+91[\s-]?)?[6-9]\d{9}$/)], email: ['', Validators.email],
      website: ['', Validators.pattern(/^https?:\/\/\S+$/)],
      logoDataUrl: [''], sideLogoDataUrl: [''], signatureDataUrl: [''],
      headerNote: [''], footerNote: [''], reportDisclaimer: [''],
      prefixes: this.fb.group({ receipt: [''], report: [''], labYearlyPrefix: [''], labDailyPrefix: [''] }),
      numbering: this.fb.group({ receiptStart: [1], reportStart: [1], resetRule: ['yearly'] }),
      printLayout: this.fb.group({ template: ['classic'], showHeader: [true], showFooter: [true], showQr: [false], showRefDoctor: [true], showAmount: [true] })
    });

    this.api.getMyLab().subscribe({
      next: (res) => {
        if (res.lab) {
          this.form.patchValue(res.lab);
          this.updatePreview();
        }
        // Try to pick labCode from current user
        try {
          const userStr = localStorage.getItem('user');
          if (userStr) {
            const u = JSON.parse(userStr);
            this.labCode = (u?.lab?.labCode || u?.labCode || '').toString();
          }
        } catch { }
        this.recomputeSelfReg();
        this.cdr.markForCheck();
      },
      error: () => { this.cdr.markForCheck(); }
    });

    // Load custom roles
    this.loadRoles();
  }

  onFileChange(ev: Event, controlName: 'logoDataUrl' | 'sideLogoDataUrl' | 'signatureDataUrl') {
    const input = ev.target as HTMLInputElement;
    const file = input.files && input.files[0];
    if (!file) return;
    this.readImage(file, controlName);
    input.value = '';
  }

  updatePreview() {
    this.preview = this.form.value as LabSettings;
    this.cdr.markForCheck();
  }

  private recomputeSelfReg() {
    if (!this.labCode) {
      this.selfRegLink = '';
      this.selfRegQrUrl = '';
      return;
    }
    this.selfRegLink = `${this.appOrigin}/public/self-register/${encodeURIComponent(this.labCode)}`;
    this.selfRegQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(this.selfRegLink)}`;
  }

  copySelfRegLink() {
    if (!this.selfRegLink) return;
    try {
      navigator.clipboard.writeText(this.selfRegLink).then(() => {
        this.copyDone = true;
        setTimeout(() => { this.copyDone = false; this.cdr.markForCheck(); }, 1500);
        this.cdr.markForCheck();
      });
    } catch { }
  }

  printSelfRegQR() {
    if (!this.selfRegLink) return;
    const w = window.open('', '_blank', 'width=420,height=600');
    if (!w) return;
    const html = `<!doctype html><html><head><title>Print QR</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 16px; text-align: center; }
        .link { margin-top: 12px; word-break: break-all; font-size: 13px; }
        img { margin-top: 8px; }
        .lab { font-weight: 600; margin-bottom: 8px; font-size: 16px; }
      </style>
    </head><body>
      <div class="lab">Self-Registration QR</div>
      <img src="${escapeHtml(this.selfRegQrUrl)}" width="220" height="220" alt="Self-Register QR"/>
      <div class="link">${escapeHtml(this.selfRegLink)}</div>
      <script>window.onload = function(){ setTimeout(()=>window.print(), 200); };</script>
    </body></html>`;
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  saveAndPreview() {
    if (this.form.invalid) {
      Object.values(this.form.controls).forEach((c) => c.markAsTouched());
      this.statusMessage = 'Some details are invalid. Check the Basic step.'; this.statusError = true; this.cdr.markForCheck();
      return;
    }
    this.saving = true;
    this.statusMessage = null;
    this.statusError = false;
    this.cdr.markForCheck();
    const payload = this.form.value as LabSettings;
    this.api.saveMyLab(payload).subscribe({
      next: (res) => {
        this.saving = false;
        if (res?.lab) {
          this.form.patchValue(res.lab);
          this.preview = res.lab;
        }
        this.statusMessage = `Changes saved at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        this.form.markAsPristine();
        this.statusError = false;
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.saving = false;
        this.statusMessage = err?.error?.message || 'Save failed';
        this.statusError = true;
        this.cdr.markForCheck();
      }
    });
  }

  // =====================================================
  // CUSTOM ROLE MANAGEMENT
  // =====================================================

  loadRoles() {
    this.roleLoading = true;
    this.roleError = null;
    this.api.getRoles().subscribe({
      next: (res) => {
        this.customRoles = res.roles || [];
        this.roleLoading = false;
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.roleError = err?.error?.message || 'Failed to load roles';
        this.roleLoading = false;
        this.cdr.markForCheck();
      }
    });
  }

  addRole() {
    if (!this.newRoleName.trim()) {
      this.roleError = 'Role name is required';
      this.cdr.markForCheck();
      return;
    }

    this.roleLoading = true;
    this.roleError = null;
    this.roleSuccess = null;

    this.api.createRole({
      name: this.newRoleName.trim(),
      label: this.newRoleLabel.trim() || this.newRoleName.trim(),
      description: this.newRoleDescription.trim()
    }).subscribe({
      next: (res) => {
        this.roleSuccess = `Role '${res.role.name}' created successfully!`;
        this.newRoleName = '';
        this.newRoleLabel = '';
        this.newRoleDescription = '';
        this.loadRoles();
        setTimeout(() => { this.roleSuccess = null; this.cdr.markForCheck(); }, 3000);
      },
      error: (err) => {
        this.roleError = err?.error?.message || 'Failed to create role';
        this.roleLoading = false;
        this.cdr.markForCheck();
      }
    });
  }

  deleteRole(roleName: string) {
    if (!confirm(`Are you sure you want to delete role '${roleName}'?`)) return;

    this.roleLoading = true;
    this.roleError = null;

    this.api.deleteRole(roleName).subscribe({
      next: () => {
        this.roleSuccess = `Role '${roleName}' deleted successfully!`;
        this.loadRoles();
        setTimeout(() => { this.roleSuccess = null; this.cdr.markForCheck(); }, 3000);
      },
      error: (err) => {
        this.roleError = err?.error?.message || 'Failed to delete role';
        this.roleLoading = false;
        this.cdr.markForCheck();
      }
    });
  }
}

