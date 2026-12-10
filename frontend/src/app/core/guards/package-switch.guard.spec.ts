import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../services/auth.service';
import { packageSwitchGuard } from './package-switch.guard';

describe('packageSwitchGuard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function leave(hasPendingComments: boolean, url: string, credentialApId: string | null = 'a') {
    const injector = Injector.create({
      providers: [{ provide: AuthService, useValue: { credentialApId } }],
    });
    return runInInjectionContext(injector, () =>
      packageSwitchGuard(
        { hasPendingComments },
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
        { url } as RouterStateSnapshot,
      ),
    );
  }

  it('lets reviewers stay with drafts or explicitly discard them via either route home', () => {
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    expect(leave(true, '/#pakete')).toBe(false);
    expect(leave(true, '/')).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('does not prompt for clean reviews, other destinations or after logout', () => {
    const confirm = vi.spyOn(window, 'confirm');
    expect(leave(false, '/')).toBe(true);
    expect(leave(true, '/view/a')).toBe(true);
    expect(leave(true, '/', null)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});
