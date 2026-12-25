import {
  isAuthApiError,
  isAuthSessionMissingError,
  type AuthError,
  type UserResponse,
} from "@supabase/supabase-js";
import { createSupabaseAnonClient } from "@/lib/supabase/env";

// Bearer-token auth verification for the new REST API surface (issue #50,
// docs/openapi.yaml, docs/frontend-rework-specification.md §6).
//
// Creator-only Route Handlers (built per-endpoint in #51-#58) receive the
// frontend's Supabase access token as a plain `Authorization: Bearer
// <token>` header - not as a request cookie - because the frontend talks
// to Supabase Auth directly and only forwards the resulting access token
// to this backend (spec §6: "the frontend talks to Supabase Auth
// directly... the backend only ever verifies a bearer token"). That means
// `@/lib/supabase/server`'s cookie-bound client (which reads a session via
// `next/headers`) isn't the right tool here: there's no cookie session to
// read, just a caller-supplied token to check. Instead this builds its own
// minimal `@supabase/supabase-js` client via `@/lib/supabase/env`'s
// `createSupabaseAnonClient()` - the same factory
// `src/app/dashboard/brackets/[id]/edit/image-upload.ts` uses (with the
// service-role variant) for Storage uploads - except with the **anon**
// key, never `SUPABASE_SERVICE_ROLE_KEY`. `supabase.auth.getUser(token)`
// verifies the caller-supplied token directly against Supabase's API; the
// anon key is sufficient for that and doesn't grant this client any
// elevated access.

const BEARER_PREFIX = /^Bearer\s+(.+)$/i;

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;

  const match = header.match(BEARER_PREFIX);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/**
 * Thrown when Supabase couldn't say whether a sign-in is valid (issue #125).
 * It must never be treated as "signed out".
 *
 * It is written to the server log, so it carries only the kind of failure:
 * never the original error or its message, which could contain the token.
 */
export class SignInCheckError extends Error {
  constructor(failure: unknown) {
    const { name, status, code } = (failure ?? {}) as Partial<AuthError>;
    const details = [
      name ?? "no user in the answer",
      status !== undefined && `status ${status}`,
      code,
    ].filter(Boolean);
    super(`Couldn't check the sign-in with Supabase (${details.join(", ")})`);
    this.name = "SignInCheckError";
  }
}

/** Whether Supabase answered that nobody is signed in, or rejected the sign-in. */
function meansSignedOut(error: AuthError): boolean {
  if (isAuthSessionMissingError(error)) return true;
  // 408 (timeout) and 429 (too many requests) say nothing about the sign-in.
  return (
    isAuthApiError(error) &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}

/**
 * Runs a Supabase `getUser` call and returns the user's id, or `null` if
 * they are signed out. Throws `SignInCheckError` if Supabase can't be
 * reached, has an error, or gives an answer that can't be read.
 */
export async function checkSignIn(
  getUser: () => Promise<UserResponse>
): Promise<string | null> {
  let result: UserResponse;
  try {
    result = await getUser();
  } catch (error) {
    throw new SignInCheckError(error);
  }

  if (result.error) {
    if (meansSignedOut(result.error)) return null;
    throw new SignInCheckError(result.error);
  }
  // supabase-js passes on any JSON it gets with a 200, so the id can be missing.
  const userId = result.data.user?.id;
  if (!userId) throw new SignInCheckError(null);
  return userId;
}

/**
 * Resolves the authenticated caller's Supabase user id from `request`'s
 * `Authorization` header.
 *
 * Returns `null` when the header is missing, doesn't use the `Bearer`
 * scheme, or Supabase rejects the token (expired, revoked, malformed,
 * issued by a different Supabase project, etc.). Throws `SignInCheckError`
 * when Supabase couldn't check the token; `withErrorHandling` turns that
 * into the documented `500 UNEXPECTED`. Callers that
 * require a signed-in caller should treat `null` as "respond 401" -
 * `unauthorizedResponse()` below returns the exact body/status to use.
 */
export async function getAuthenticatedUserId(
  request: Request
): Promise<string | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const supabase = createSupabaseAnonClient();
  return checkSignIn(() => supabase.auth.getUser(token));
}

/**
 * The 401 response for a creator-only endpoint called with no/invalid
 * bearer token. Body/status match docs/openapi.yaml's `Unauthorized`
 * response schema exactly - see its `components.responses.Unauthorized`
 * example.
 */
export function unauthorizedResponse(): Response {
  return Response.json(
    { code: "UNAUTHORIZED", message: "Sign in to continue." },
    { status: 401 }
  );
}
