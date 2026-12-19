/**
 * When a new version of the app has been downloaded, the page reloads to start using it. That must
 * not happen in the middle of something the person has not saved yet (reviewing an imported
 * statement, a half-filled form), so the reload waits until they are done.
 *
 * Pure bookkeeping plus one DOM check, so it can be tested without a service worker.
 */
let holds = 0;
let pending = false;
let reload: () => void = () => location.reload();

/** For tests: what "reload" does. */
export function setReloader(fn: () => void): void { reload = fn; }

/** Something unsaved is on screen: a review in progress, or an open form sheet. */
export function updatesHeld(): boolean {
  return holds > 0 || (typeof document !== 'undefined' && !!document.querySelector('.sheet-wrap'));
}

/** Keep the app from reloading for an update until the returned function is called. */
export function holdUpdates(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
    reloadIfReady();
  };
}

/** A new version is ready: reload now if nothing unsaved is open, otherwise as soon as it is. */
export function newVersionReady(): void {
  pending = true;
  reloadIfReady();
}

/** Called when the person moves to another screen, and when a hold ends. */
export function reloadIfReady(): void {
  if (!pending || updatesHeld()) return;
  pending = false;
  reload();
}
