import { isFinal } from "./signInCheck.ts";

/** Supabase's client compares the times again just after this, so allow for the delay. */
const MARGIN_MS = 10_000;

/** Whether a request to Supabase renews the stored sign-in, rather than signing someone in. */
export function isRenewal(url: string): boolean {
  return url.includes("/auth/v1/token?grant_type=refresh_token");
}

/** Whether the stored sign-in can still be used without renewing it. */
function isUsable(stored: string | null, now: number): boolean {
  try {
    return JSON.parse(stored ?? "").expires_at * 1000 - MARGIN_MS > now;
  } catch {
    return false;
  }
}

/** Whether an answer renews the sign-in or says that it is no longer valid. */
async function isDecision(response: Response): Promise<boolean> {
  if (!response.ok && !isFinal(response.status)) return false;
  try {
    const body = await response.clone().json();
    return !response.ok || !!(body.access_token && body.refresh_token && body.expires_in);
  } catch {
    return false;
  }
}

/**
 * The answer to a renewal, as Supabase's client should see it.
 *
 * When renewing an expired sign-in fails, the client deletes it and tells every
 * tab that the user has signed out, unless the status is one that it treats as
 * temporary. 429, for example, isn't. So any answer that neither renews nor
 * rejects the sign-in becomes a 503. The client then tries again for a while,
 * and keeps the sign-in if that fails too.
 *
 * A sign-in that can still be used is never deleted: the client goes on with it
 * at once. The answer then stays the same, because trying again takes time.
 */
export async function renewalAnswer(
  response: Response,
  stored: string | null,
  now: number,
): Promise<Response> {
  if (isUsable(stored, now) || (await isDecision(response))) return response;
  return new Response(null, { status: 503, statusText: `Renewal answered ${response.status}` });
}
