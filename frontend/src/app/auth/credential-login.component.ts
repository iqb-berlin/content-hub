import { Component, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../core/services/auth.service';
import { credentialLoginError, focusPasswordAfterLoginError } from './credential-login-error';

@Component({
  selector: 'app-credential-login',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="login-wrapper">
      <div class="card login-card">
        <h1>AP-Zugang</h1>
        <p class="subtitle">Anmeldung mit Zugangsdaten</p>
        <div
          id="credential-login-error"
          role="alert"
          [class.alert]="error"
          [class.alert-error]="error"
        >
          {{ error }}
        </div>
        <form (ngSubmit)="onSubmit(passwordInput)">
          <div class="form-group">
            <label for="username">Benutzername</label>
            <input
              id="username"
              autocomplete="username"
              [(ngModel)]="username"
              name="username"
              [attr.aria-describedby]="error ? 'credential-login-error' : null"
              required
              autofocus
            />
          </div>
          <div class="form-group">
            <label for="password">Kennwort</label>
            <input
              #passwordInput
              id="password"
              autocomplete="current-password"
              type="password"
              [(ngModel)]="password"
              name="password"
              [attr.aria-describedby]="error ? 'credential-login-error' : null"
              required
            />
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%" [disabled]="loading">
            {{ loading ? 'Anmelden...' : 'Zugang öffnen' }}
          </button>
        </form>
      </div>
    </div>
  `,
  styles: [
    `
      .login-wrapper {
        display: flex;
        justify-content: center;
        align-items: center;
        min-height: 60vh;
      }
      .login-card {
        width: 100%;
        max-width: 400px;
      }
      .subtitle {
        color: var(--color-text-secondary);
        margin-bottom: 24px;
      }
    `,
  ],
})
export class CredentialLoginComponent implements OnInit {
  apId = '';
  username = '';
  password = '';
  loading = false;
  error = '';

  constructor(
    private auth: AuthService,
    private route: ActivatedRoute,
    private router: Router,
  ) {}

  ngOnInit() {
    this.apId = this.route.snapshot.paramMap.get('apId') || '';
  }

  onSubmit(passwordInput: HTMLInputElement) {
    this.loading = true;
    this.error = '';
    this.auth.credentialLogin(this.apId, this.username, this.password).subscribe({
      next: () => {
        this.router.navigate(['/view', this.apId]);
        this.loading = false;
      },
      error: (err) => {
        this.error = credentialLoginError(err);
        this.loading = false;
        focusPasswordAfterLoginError(passwordInput);
      },
    });
  }
}
