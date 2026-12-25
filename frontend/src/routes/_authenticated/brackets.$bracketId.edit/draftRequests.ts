import type { QueryClient } from "@tanstack/react-query";
import type { Bracket } from "@/services";
import { queryKeys } from "../../../lib/queryKeys.ts";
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

/** The settings both requests need to outlive the page. */
export function draftRequestOptions(bracketId: string, kind: DraftRequestKind) {
  return {
    mutationKey: draftRequestKey(bracketId, kind),
    // A failure may be the only copy of the entered timing, so it has no time
    // limit. By default it is deleted 5 minutes after the creator leaves.
    // `clearFinishedRequests` and signing out or in remove it instead.
    gcTime: Infinity,
    // Offline, fail with a message instead of sending it once reconnected.
    networkMode: "always",
  } as const;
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

/**
 * Makes every page treat the bracket as published from now on. Also runs when
 * the creator has left the edit page.
 */
export async function storePublished(queryClient: QueryClient, published: Bracket): Promise<void> {
  const { id } = published;
  // A load that started before publishing must not bring the draft back.
  await queryClient.cancelQueries({ queryKey: queryKeys.bracket(id) });
  queryClient.setQueryData<Bracket>(
    queryKeys.bracket(id),
    (current) => current && { ...current, ...published },
  );

  // What was loaded from the draft is dropped, so that it doesn't flash up on
  // the next visit. A page that is showing it now reloads it instead.
  for (const queryKey of [queryKeys.matchups(id), queryKeys.tree(id)]) {
    queryClient.removeQueries({ queryKey, type: "inactive" });
    void queryClient.invalidateQueries({ queryKey });
  }
  void queryClient.invalidateQueries({ queryKey: queryKeys.bracket(id) });
  void queryClient.invalidateQueries({ queryKey: queryKeys.myBrackets() });
  void queryClient.invalidateQueries({ queryKey: queryKeys.discover() });
}

/**
 * After a failed save or publish, finds out whether the bracket is still a
 * draft. It may have been published in another tab, or by a request whose
 * reply was lost. If so, the page becomes read-only.
 */
export async function refreshAfterFailure(
  queryClient: QueryClient,
  bracketId: string,
  error: { status: number },
): Promise<void> {
  if (error.status === 400) return; // Only the entered values were refused.
  const refreshed = queryClient.invalidateQueries({
    queryKey: queryKeys.bracket(bracketId),
    // Also if the creator has left the page: they may come back to it.
    refetchType: "all",
  });
  // On a conflict, stay locked until the new status is known. After any other
  // failure the server may be down, so show the reason without waiting.
  if (error.status === 409) await refreshed;
}
