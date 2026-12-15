import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { AuthService } from '../services/auth.service';
import { itemExplorerPendingChangesGuard } from './item-explorer-pending-changes.guard';

describe('itemExplorerPendingChangesGuard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('only starts the pending explorer save after confirming comment discard', async () => {
    const injector = Injector.create({
      providers: [{ provide: AuthService, useValue: { hasCredentialSession: true } }],
    });
    const canDeactivate = vi.fn().mockResolvedValue(false);
    const leave = () =>
      runInInjectionContext(injector, () =>
        itemExplorerPendingChangesGuard(
          { hasPendingComments: true, canDeactivate },
          {} as ActivatedRouteSnapshot,
          {} as RouterStateSnapshot,
          { url: '/#pakete' } as RouterStateSnapshot,
        ),
      );
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(leave()).toBe(false);
    expect(canDeactivate).not.toHaveBeenCalled();
    await expect(leave()).resolves.toBe(false);
    expect(canDeactivate).toHaveBeenCalledOnce();
  });

  it('returns true when component does not expose canDeactivate', async () => {
    const result = itemExplorerPendingChangesGuard({} as any, {} as any, {} as any, {} as any);
    await expect(Promise.resolve(result)).resolves.toBe(true);
  });

  it('delegates to component canDeactivate and returns its value', async () => {
    const canDeactivate = vi.fn().mockResolvedValue(false);
    const component = { canDeactivate };
    const result = itemExplorerPendingChangesGuard(
      component as any,
      {} as any,
      {} as any,
      {} as any,
    );
    await expect(Promise.resolve(result)).resolves.toBe(false);
    expect(canDeactivate).toHaveBeenCalledTimes(1);
  });
});
