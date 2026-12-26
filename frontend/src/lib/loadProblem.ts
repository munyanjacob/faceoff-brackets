import { toServiceError } from "../services/serviceError.ts";
import { SIGN_IN_UNCHECKED } from "./signInCheck.ts";

const AUTOMATIC_RETRIES = 3;

const OFFLINE_MESSAGE = "You're offline. This page will load once you're connected again.";

/**
 * React Query's `retry` rule for the whole app: failed requests are retried,
 * unless the server has answered that what was asked for doesn't exist, or the
 * sign-in couldn't be checked. Supabase's client has then already tried for a
 * while, and gives the same answer for up to a minute.
 */
export function shouldRetryRequest(failureCount: number, error: unknown): boolean {
  const { code, status } = toServiceError(error);
  return status !== 404 && code !== SIGN_IN_UNCHECKED && failureCount < AUTOMATIC_RETRIES;
}

/** The parts of a `useQuery` result that decide what a page shows without its data. */
export interface PageRequest {
  data: unknown;
  error: unknown;
  fetchStatus: "fetching" | "paused" | "idle";
  refetch: () => unknown;
}

export type LoadProblem =
  /** What the page shows doesn't exist, so trying again is no use. */
  | { kind: "missing"; message: string }
  /** The request is waiting for a connection, and is then sent by itself. */
  | { kind: "offline"; message: string }
  | { kind: "failed"; message: string; retry: () => void };

/**
 * The one problem to show on a page that needs all of these requests, or null
 * while it is loading or has its data. A request that has data is never a
 * problem, because the data stays when refreshing it fails.
 */
export function loadProblem(requests: PageRequest[]): LoadProblem | null {
  const unanswered = requests.filter((request) => !request.data);
  const settled = unanswered.filter((request) => request.fetchStatus === "idle");

  const missing = settled
    .map((request) => toServiceError(request.error))
    .find((error) => error.status === 404);
  if (missing) return { kind: "missing", message: missing.message };

  // The others may still turn out to be missing, or be retried successfully.
  if (unanswered.some((request) => request.fetchStatus === "fetching")) return null;

  if (unanswered.some((request) => request.fetchStatus === "paused")) {
    return { kind: "offline", message: OFFLINE_MESSAGE };
  }

  const [first] = settled;
  if (!first) return null;
  return {
    kind: "failed",
    message: toServiceError(first.error).message,
    retry: () => settled.forEach((request) => void request.refetch()),
  };
}
