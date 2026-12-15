import { afterEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AppComponent } from './app';

describe('AppComponent', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds a single shared lock until the last draft is cleared or the view is left', async () => {
    const request = vi.fn((_name, _options, hold) => hold());
    vi.stubGlobal('navigator', { locks: { request } });
    const auth = { hasCredentialSession: false };
    const component = new AppComponent(auth as any, {} as any, {} as any);
    const view = { hasPendingComments: true, hasPendingPersonalChanges: false };
    const outlet = { isActivated: true, component: view };
    Object.assign(component, { outlet });
    component.ngAfterViewChecked();
    expect(request).not.toHaveBeenCalled();

    auth.hasCredentialSession = true;
    component.ngAfterViewChecked();
    component.ngAfterViewChecked();
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(
      expect.any(String),
      { mode: 'shared' },
      expect.any(Function),
    );
    view.hasPendingComments = false;
    view.hasPendingPersonalChanges = true;
    component.ngAfterViewChecked();
    expect(request).toHaveBeenCalledOnce();
    view.hasPendingPersonalChanges = false;
    component.ngAfterViewChecked();
    await expect(request.mock.results[0].value).resolves.toBeUndefined();

    view.hasPendingPersonalChanges = true;
    component.ngAfterViewChecked();
    expect(request).toHaveBeenCalledTimes(2);
    outlet.isActivated = false;
    component.ngAfterViewChecked();
    await expect(request.mock.results[1].value).resolves.toBeUndefined();
    component.ngOnDestroy();
  });

  it('logs out credential sessions before navigating home', async () => {
    const calls: string[] = [];
    const auth = {
      isOidcUser: false,
      logout: vi.fn(() => calls.push('logout')),
    };
    const router = {
      navigate: vi.fn(async () => {
        calls.push('navigate');
        return true;
      }),
    };
    const component = new AppComponent(auth as any, router as any, {} as any);

    await component.logout();

    expect(calls).toEqual(['logout', 'navigate']);
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('lets Keycloak handle OIDC logout without an application navigation', async () => {
    const auth = { isOidcUser: true, logout: vi.fn() };
    const router = { navigate: vi.fn().mockResolvedValue(true) };
    const component = new AppComponent(auth as any, router as any, {} as any);

    await component.logout();

    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('marks different frontend and backend build times as a version mismatch', () => {
    const auth = {
      initFromStorage: vi.fn(),
      restoreOidcSessionOnResume: vi.fn(),
    };
    const api = {
      getPublicSettings: vi.fn(() => of({ theme: {}, language: 'de' })),
      getBackendVersion: vi.fn(() =>
        of({ version: '0.2.0', commit: 'abc', builtAt: '2026-07-22T10:00:00Z' }),
      ),
      getFrontendVersion: vi.fn(() =>
        of({ version: '0.2.0', commit: 'abc', builtAt: '2026-07-22T10:00:01Z' }),
      ),
    };
    const component = new AppComponent(auth as any, {} as any, api as any);

    component.ngOnInit();

    expect(component.versionMismatch).toBe(true);
    expect(component.versionTitle).toContain('Versionskonflikt');
    component.ngOnDestroy();
  });
});
