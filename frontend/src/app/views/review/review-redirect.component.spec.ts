import { describe, expect, it, vi } from 'vitest';
import { Observable, of, throwError } from 'rxjs';
import { ReviewRedirectComponent } from './review-redirect.component';

interface ReviewCapabilities {
  canManageReview: boolean;
  canReview: boolean;
  canReadReviewComments?: boolean;
}

function setup(capabilities$: Observable<ReviewCapabilities>) {
  const router = { navigate: vi.fn().mockResolvedValue(true) };
  const api = { getCapabilities: vi.fn().mockReturnValue(capabilities$) };
  const route = {
    snapshot: { paramMap: { get: () => null } },
    parent: { snapshot: { paramMap: { get: () => 'ap-1' } } },
  };
  return {
    component: new ReviewRedirectComponent(route as any, router as any, api as any),
    router,
    api,
  };
}

describe('ReviewRedirectComponent', () => {
  it('keeps capability-only Review managers in the view route tree', () => {
    const { component, router, api } = setup(of({ canManageReview: true, canReview: true }));

    component.ngOnInit();

    expect(api.getCapabilities).toHaveBeenCalledWith('ap-1');
    expect(router.navigate).toHaveBeenCalledWith(['/view', 'ap-1', 'review', 'manage'], {
      replaceUrl: true,
    });
  });

  it.each([true, false])('opens participant comments with Review activation %s', (canReview) => {
    const participant = setup(
      of({ canManageReview: false, canReview, canReadReviewComments: true }),
    );
    participant.component.ngOnInit();
    expect(participant.router.navigate).toHaveBeenCalledWith(
      ['/view', 'ap-1', 'review', 'comments'],
      {
        replaceUrl: true,
      },
    );
  });

  it('returns denied and failed permission checks to the AP start page', () => {
    const denied = setup(of({ canManageReview: false, canReview: false }));
    denied.component.ngOnInit();
    expect(denied.router.navigate).toHaveBeenCalledWith(['/view', 'ap-1'], {
      replaceUrl: true,
    });

    const failed = setup(throwError(() => new Error('offline')));
    failed.component.ngOnInit();
    expect(failed.router.navigate).toHaveBeenCalledWith(['/view', 'ap-1'], {
      replaceUrl: true,
    });
  });
});
