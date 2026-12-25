import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { getSupabaseAnonKey, getSupabaseUrl } from "@/lib/supabase/env";

/**
 * Whether an error status from Supabase is about the sign-in itself. 408
 * (timeout), 409 (renewals of the same sign-in collided, issue #135) and 429
 * (too many requests) say nothing about it, and neither does a server error.
 */
export function isRejectionStatus(status: number): boolean {
  return status >= 400 && status < 500 && ![408, 409, 429].includes(status);
}

const RENEWAL = "/auth/v1/token?grant_type=refresh_token";
const USER_CHECK = "/auth/v1/user";

/** The JSON in a response, or `undefined` if there is none. */
async function readJson(response: Response) {
  try {
    return await response.clone().json();
  } catch {
    return undefined;
  }
}

/** Whether an answer renews the sign-in or says that it is no longer valid. */
async function decidesRenewal(response: Response): Promise<boolean> {
  if (!response.ok && !isRejectionStatus(response.status)) return false;
  const body = await readJson(response);
  if (!response.ok) return body !== undefined;
  return !!(body?.access_token && body.refresh_token && body.expires_in);
}

/**
 * Stands in for a successful answer without the expected content. Supabase's
 * client takes some of these for "signed out", tries again for 25 seconds
 * after others, and throws a `TypeError` for `null`. After a 429 it returns an
 * error at once.
 */
function unreadableAnswer(): Response {
  return Response.json(
    { error_code: "unreadable_answer", msg: "Unreadable answer" },
    { status: 429 }
  );
}

/**
 * Creates a Supabase client for the visitor's session in the request's
 * cookies. Create one per request.
 *
 * When renewing an expired sign-in fails, Supabase's client deletes it, unless
 * it treats the failure as temporary (no connection, or most server errors).
 * A 429, for example, deletes it, although the sign-in may still be valid. A
 * signed-in person's vote would then be stored as an anonymous one (issue
 * #125). So the cookies are only deleted if Supabase really rejects the
 * renewal.
 *
 * After any other failure, `getUser()` returns an error that doesn't mean
 * "signed out". Call it only once, right after creating the client: the client
 * itself has forgotten the sign-in once the renewal has failed, and would then
 * answer "signed out".
 */
export function createSessionClient(
  cookies: Required<Pick<CookieMethodsServer, "getAll" | "setAll">>
) {
  // Whether Supabase's latest answer was to a renewal and didn't decide it.
  let renewalUndecided = false;

  const fetchFromSupabase: typeof fetch = async (input, init) => {
    renewalUndecided = false;
    const response = await fetch(input, init);
    const url = input instanceof Request ? input.url : String(input);

    if (url.includes(RENEWAL)) {
      renewalUndecided = !(await decidesRenewal(response));
      return renewalUndecided && response.ok ? unreadableAnswer() : response;
    }
    if (url.includes(USER_CHECK) && response.ok) {
      return (await readJson(response)) === null ? unreadableAnswer() : response;
    }
    return response;
  };

  return createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    global: { fetch: fetchFromSupabase },
    cookies: {
      getAll: cookies.getAll,
      setAll(cookiesToSet, headers) {
        const onlyDeletes = cookiesToSet.every(({ value }) => value === "");
        if (renewalUndecided && onlyDeletes) return;
        return cookies.setAll(cookiesToSet, headers);
      },
    },
  });
}
