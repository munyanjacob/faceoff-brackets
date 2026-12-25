/**
 * Lets a page with unsaved work ask before the user signs out. Signing out
 * starts in the site header and clears the cache and the session before it
 * navigates, so the router's own `useBlocker` would ask too late.
 */
export type LeaveGuard = () => boolean;

const guards = new Set<LeaveGuard>();

/** Adds a guard, which returns false if the user chose to stay. Returns its removal. */
export function addLeaveGuard(guard: LeaveGuard): () => void {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

/** Whether signing out may go ahead. */
export function mayLeave(): boolean {
  return [...guards].every((guard) => guard());
}
