import { CanDeactivateFn } from '@angular/router';
import { confirmDiscardPackageComments } from './package-switch.guard';

interface PendingChangesAwareComponent {
  readonly hasPendingComments?: boolean;
  canDeactivate?: () => boolean | Promise<boolean>;
}

export const itemExplorerPendingChangesGuard: CanDeactivateFn<PendingChangesAwareComponent> = (
  component,
  _route,
  _current,
  next,
) => {
  // Ask before starting the Explorer's asynchronous save or discard flow.
  if (component?.hasPendingComments && !confirmDiscardPackageComments(next.url)) return false;
  if (!component?.canDeactivate) {
    return true;
  }
  return component.canDeactivate();
};
