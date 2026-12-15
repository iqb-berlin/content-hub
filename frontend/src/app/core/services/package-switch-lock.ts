import { Observable, of, throwError } from 'rxjs';

const draftLock = 'ch-package-comment-drafts';

export class PackageSwitchError extends Error {}

// Each tab with drafts holds a shared lock. The browser also releases it on tab close.
export function holdPackageDraftLock(): () => void {
  let release!: () => void;
  const untilClean = new Promise<void>((resolve) => (release = resolve));
  void navigator.locks.request(draftLock, { mode: 'shared' }, () => untilClean);
  return release;
}

export function allowPackageSwitch<T>(response: T): Observable<T> {
  if (!navigator.locks) {
    // Outside a secure context the browser cannot check other tabs for drafts.
    return window.confirm(
      'Beim Paketwechsel können in anderen Tabs ungespeicherte Kommentare, persönliche Änderungen und gemeinsame Änderungen im Item-Explorer verloren gehen. Trotzdem wechseln?',
    )
      ? of(response)
      : throwError(() => new PackageSwitchError('Paketwechsel abgebrochen.'));
  }

  return new Observable<T>((subscriber) => {
    // Commit the new session synchronously under the exclusive lock. Never queue a
    // delayed login that would switch packages when the last draft is cleared.
    void navigator.locks
      .request(draftLock, { ifAvailable: true }, (lock) => {
        if (!lock) {
          throw new PackageSwitchError(
            'In einem anderen Tab sind noch Kommentare, persönliche Änderungen oder gemeinsame Änderungen im Item-Explorer offen. Speichern oder verwerfen Sie diese dort und versuchen Sie es erneut.',
          );
        }
        subscriber.next(response);
        subscriber.complete();
      })
      .catch((error) => subscriber.error(error));
  });
}
