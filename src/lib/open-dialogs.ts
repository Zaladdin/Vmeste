/**
 * Dialogs open right now. A form keeps the plan it started from, so automatic
 * updates wait until the last dialog closes.
 */
let open = 0;
const listeners = new Set<() => void>();

export const dialogOpen = (): boolean => open > 0;

/** Call when a dialog opens; the result is called when it closes. */
export function registerDialog(): () => void {
  open++;
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    open--;
    if (!open) listeners.forEach((listener) => listener());
  };
}

/** Run `listener` each time the last dialog closes; returns the unsubscribe. */
export function onDialogsClosed(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
