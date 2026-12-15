import { afterEach, describe, expect, it, vi } from 'vitest';
import { of, Subject } from 'rxjs';
import { LandingComponent } from './landing.component';

function createComponent(options?: {
  settings?: Record<string, unknown>;
  aps?: Record<string, unknown>[];
  auth?: Partial<{
    credentialApId: string;
    credentialSessionRemainingMs: number | null;
    isAdmin: boolean;
    isLoggedIn: boolean;
    hasApRole: (apId: string, role: string) => boolean;
  }>;
}) {
  const api = {
    getPublicSettings: vi.fn().mockReturnValue(
      of({
        landingPageHtml: '# Willkommen',
        imprintHtml: '## Impressum\n\nAdresse',
        privacyHtml: '**Datenschutz**',
        accessibilityHtml: '<script>alert(1)</script><p>Barrierefrei</p>',
        ...(options?.settings || {}),
      }),
    ),
    getPublicAps: vi.fn().mockReturnValue(of((options?.aps || []) as any)),
    getAps: vi.fn().mockReturnValue(of([])),
  };
  const authService = {
    credentialSessionRemainingMs: null as number | null,
    expireCredentialSession: vi.fn(),
    credentialLogin: vi.fn(),
    isAdmin: false,
    isLoggedIn: false,
    hasApRole: vi.fn(() => false),
    ...(options?.auth || {}),
  };
  const router = {
    url: '/',
    navigate: vi.fn().mockResolvedValue(true),
  };

  return {
    api,
    authService,
    component: new LandingComponent(api as any, authService as any, router as any, {} as any),
  };
}

describe('LandingComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('expires an open overview locally and never clears a newer package login', () => {
    vi.useFakeTimers();
    const { component, authService } = createComponent({
      auth: { isLoggedIn: true, credentialApId: 'a', credentialSessionRemainingMs: 1000 },
    });
    component.ngOnInit();
    authService.credentialApId = 'b';
    authService.credentialSessionRemainingMs = 2000;
    vi.advanceTimersByTime(1000);
    expect(authService.expireCredentialSession).not.toHaveBeenCalled();

    authService.credentialSessionRemainingMs = 0;
    vi.advanceTimersByTime(2000);
    expect(authService.expireCredentialSession).toHaveBeenCalledOnce();
    component.ngOnDestroy();
  });

  it('closes the switch dialog on expiry and keeps the target login available inline', () => {
    vi.useFakeTimers();
    const { component, authService } = createComponent({
      auth: { isLoggedIn: true, credentialApId: 'a', credentialSessionRemainingMs: 1000 },
    });
    const dialog = document.createElement('dialog');
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    component.switchDialog = { nativeElement: dialog };
    component.ngOnInit();
    component.openSwitch({ id: 'b', name: 'B', accessModel: 'CREDENTIALS_LIST' });
    expect(dialog.showModal).toHaveBeenCalledOnce();

    authService.credentialSessionRemainingMs = 0;
    vi.advanceTimersByTime(1000);
    expect(dialog.close).toHaveBeenCalledOnce();
    expect(component.switchTarget).toBeNull();
    expect(component.loginApId).toBe('b');
    component.ngOnDestroy();
  });

  it('cancels a pending switch and clears the form only for session changes in another tab', () => {
    const { component, authService } = createComponent();
    const response = new Subject<void>();
    authService.credentialLogin.mockReturnValue(response);
    const dialog = document.createElement('dialog');
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    component.switchDialog = { nativeElement: dialog };
    component.openSwitch({ id: 'b', name: 'B', accessModel: 'CREDENTIALS_LIST' });
    component.loginUsername = 'reader';
    component.loginPassword = 'password';
    component.onLoginSubmit('b');

    component.onSessionChange(new StorageEvent('storage', { key: 'theme' }));
    expect(response.observed).toBe(true);
    expect(dialog.close).not.toHaveBeenCalled();
    component.onSessionChange(new StorageEvent('storage', { key: 'ch_token' }));
    expect(response.observed).toBe(false);
    expect(dialog.close).toHaveBeenCalledOnce();
    expect(component.switchTarget).toBeNull();
    expect(component.loginApId).toBeNull();
    expect(component.loginLoading).toBe(false);
    expect(component.loginUsername).toBe('');
    expect(component.loginPassword).toBe('');
  });

  it('stops the package expiry timer when leaving the overview', () => {
    vi.useFakeTimers();
    const { component, authService } = createComponent({
      auth: { isLoggedIn: true, credentialApId: 'a', credentialSessionRemainingMs: 1000 },
    });
    component.ngOnInit();
    component.ngOnDestroy();
    authService.credentialSessionRemainingMs = 0;
    vi.advanceTimersByTime(1000);
    expect(authService.expireCredentialSession).not.toHaveBeenCalled();
  });

  it('renders markdown and sanitizes legacy html content from public settings', () => {
    const { component } = createComponent();

    component.ngOnInit();

    expect(component.landingHtml).toContain('<h1>Willkommen</h1>');
    expect(component.imprintHtml).toContain('<h2>Impressum</h2>');
    expect(component.privacyHtml).toContain('<strong>Datenschutz</strong>');
    expect(component.accessibilityHtml).toContain('<p>Barrierefrei</p>');
    expect(component.accessibilityHtml).not.toContain('<script>');
  });

  it('opens the requested legal dialog with rendered content', () => {
    const { component } = createComponent();

    component.ngOnInit();
    component.showLegalDialog('privacy');

    expect(component.activeLegalDialog).toBe(true);
    expect(component.activeLegalTitle).toBe('Datenschutz');
    expect(component.activeLegalContent).toContain('<strong>Datenschutz</strong>');
  });

  it('keeps other package logins available without requesting central account roles', () => {
    const aps = ['a', 'b'].map((id) => ({
      id,
      name: id,
      accessModel: 'CREDENTIALS_LIST',
      requiresLogin: true,
    }));
    const { component, api } = createComponent({
      aps,
      auth: { isLoggedIn: true, credentialApId: 'a' },
    });
    component.ngOnInit();
    expect(api.getAps).not.toHaveBeenCalled();
    expect(component.credentialApId).toBe('a');
    expect(component.aps).toEqual(aps);
  });

  it('loads only public aps for logged-out visitors', () => {
    const { component, api } = createComponent({ aps: [{ id: 'ap-1', name: 'AP' }] });

    component.ngOnInit();

    expect(api.getPublicAps).toHaveBeenCalledTimes(1);
    expect(api.getAps).not.toHaveBeenCalled();
    expect(component.aps).toEqual([{ id: 'ap-1', name: 'AP' }]);
  });
});
