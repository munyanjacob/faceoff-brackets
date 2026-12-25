import type { QueryClient } from "@tanstack/react-query";
import type { TimingForm } from "./timing.ts";

/**
 * "Save timing" and "Publish bracket" keep running when the creator leaves the
 * edit page. Their progress is therefore read from React Query's mutation
 * cache, which outlives the page, and never kept in the page's own state.
 */
export type DraftRequestKind = "save" | "publish";

export interface DraftRequest {
  kind: DraftRequestKind;
  status: "idle" | "pending" | "success" | "error";
  /** The timing being saved or published. */
  form: TimingForm | undefined;
  error: unknown;
}

export function draftRequestKey(bracketId: string, kind?: DraftRequestKind) {
  return kind ? ["draft-request", bracketId, kind] : ["draft-request", bracketId];
}

/** The bracket's requests, oldest first. At most one is under way. */
export function draftRequests(queryClient: QueryClient, bracketId: string): DraftRequest[] {
  return queryClient
    .getMutationCache()
    .findAll({ mutationKey: draftRequestKey(bracketId) })
    .map(({ options, state }) => ({
      kind: options.mutationKey?.[2] as DraftRequestKind,
      status: state.status,
      form: state.variables as TimingForm | undefined,
      error: state.error,
    }));
}

/** Read from the cache directly, so it is right even before the page re-renders. */
export function isDraftBusy(queryClient: QueryClient, bracketId: string): boolean {
  return draftRequests(queryClient, bracketId).some(({ status }) => status === "pending");
}

/** Forgets the outcome of finished requests. One still under way is kept. */
export function clearFinishedRequests(
  queryClient: QueryClient,
  bracketId: string,
  kind?: DraftRequestKind,
): void {
  const cache = queryClient.getMutationCache();
  for (const mutation of cache.findAll({ mutationKey: draftRequestKey(bracketId, kind) })) {
    if (mutation.state.status !== "pending") cache.remove(mutation);
  }
}

/**
 * The timing to show. While a request runs that is always what it is sending,
 * and after a failure it is what was sent until something is edited, also for
 * a creator who left the page meanwhile.
 */
export function shownTiming(
  request: DraftRequest | undefined,
  edited: TimingForm | null,
  stored: TimingForm,
): TimingForm {
  if (request?.status === "pending" && request.form) return request.form;
  if (edited) return edited;
  return (request?.status === "error" && request.form) || stored;
}
