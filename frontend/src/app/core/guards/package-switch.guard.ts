import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const packageSwitchGuard: CanDeactivateFn<{ hasPendingComments: boolean }> = (
  component,
  _route,
  _current,
  next,
) => {
  // The logo also leads to the package overview. Warn before destroying the review.
  if (next.url.split(/[?#]/)[0] !== '/' || !inject(AuthService).credentialApId) return true;
  return (
    !component.hasPendingComments ||
    window.confirm(
      'Beim Verlassen gehen ungespeicherte Kommentare und Antworten verloren. Trotzdem zur Paketübersicht wechseln?',
    )
  );
};
