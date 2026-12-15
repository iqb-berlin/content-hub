import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const packageSwitchGuard: CanDeactivateFn<{ hasPendingComments: boolean }> = (
  component,
  _route,
  _current,
  next,
) => !component.hasPendingComments || confirmDiscardPackageComments(next.url);

export function confirmDiscardPackageComments(nextUrl: string): boolean {
  // Even if the session just expired, the editor still holds the unsent text.
  if (nextUrl.split(/[?#]/)[0] !== '/' || !inject(AuthService).hasCredentialSession) return true;
  return window.confirm(
    'Beim Verlassen gehen ungespeicherte Kommentare und Antworten verloren. Trotzdem zur Paketübersicht wechseln?',
  );
}
