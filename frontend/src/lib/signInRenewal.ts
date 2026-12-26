import { isFinal } from "./signInCheck.ts";

/** Supabase's client compares the times again just after this, so allow for the delay. */
const MARGIN_MS = 10_000;

/**
 * How long Supabase may take to answer a renewal. Its client starts no new try
 * after about 30 seconds, but would wait for a single answer without a limit.
 */
const RENEWAL_LIMIT_MS = 15_000;

/** Signing out must be quick. This browser is signed out without an answer too. */
const SIGN_OUT_LIMIT_MS = 2_000;

/** Whether a request to Supabase renews the stored sign-in, rather than signing someone in. */
export function isRenewal(url: string): boolean {
  return url.includes("/auth/v1/token?grant_type=refresh_token");
}

/** After how long a request to Supabase is given up, if there is a limit. */
export function requestLimit(url: string): number | undefined {
  if (isRenewal(url)) return RENEWAL_LIMIT_MS;
  return url.includes("/auth/v1/logout") ? SIGN_OUT_LIMIT_MS : undefined;
}

/** Whether the stored sign-in can still be used without renewing it. */
export function isUsable(stored: string | null, now: number): boolean {
  try {
    return JSON.parse(stored ?? "").expires_at * 1000 - MARGIN_MS > now;
  } catch {
    return false;
  }
}

function refreshToken(json: unknown): unknown {
  try {
    return typeof json === "string" ? JSON.parse(json).refresh_token : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The answer to a renewal that is no longer needed, or null if it has to be sent.
 *
 * While Supabase's client keeps trying to renew a sign-in, the person can sign
 * out or in again. Everything else that asks the client would wait until it
 * gives up. This answer makes it stop, and isn't JSON so that nothing takes it
 * for a rejection by Supabase.
 */
export function unneededRenewal(
  body: unknown,
  stored: string | null,
  now: number,
): Response | null {
  if (stored !== null && refreshToken(stored) === refreshToken(body)) return null;
  // The client would delete a newer sign-in that has expired as well, but not after a 503.
  const status = stored === null || isUsable(stored, now) ? 400 : 503;
  return new Response("The sign-in to renew is no longer stored", { status });
}

/** The account whose sign-in is stored, or null. */
export function storedAccount(stored: string | null): string | null {
  try {
    return JSON.parse(stored ?? "").user?.id ?? null;
  } catch {
    return null;
  }
}

/** The account whose stored sign-in an answer to a renewal rejects, or null. */
export async function rejectedAccount(
  response: Response,
  body: unknown,
  stored: string | null,
): Promise<string | null> {
  if (response.ok || stored === null || refreshToken(stored) !== refreshToken(body)) return null;
  return (await isDecision(response)) ? storedAccount(stored) : null;
}

/**
 * The answer to a check of a sign-in, as Supabase's client should see it.
 *
 * When Supabase says that the session no longer exists, the client deletes
 * whatever is stored, also a sign-in that has replaced the checked one in the
 * meantime. A rejection of a replaced sign-in therefore becomes a 503.
 */
export function checkAnswer(
  response: Response,
  authorization: string | null,
  stored: string | null,
): Response {
  if (!isFinal(response.status) || stored === null) return response;
  try {
    if (authorization === `Bearer ${JSON.parse(stored).access_token}`) return response;
  } catch {
    return response;
  }
  return new Response(null, { status: 503, statusText: "The checked sign-in was replaced" });
}

/** Whether a request to Supabase checks a sign-in. */
export function isCheck(url: string): boolean {
  return url.endsWith("/auth/v1/user");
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
