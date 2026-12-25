"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Server Action backing the "Log out" control in `src/app/dashboard/layout.tsx`.
 * Uses the server-side Supabase client (`src/lib/supabase/server.ts`) so the
 * session cookie is cleared on the response, matching the Server Action
 * pattern used by `src/app/login/actions.ts` and `src/app/signup/actions.ts`.
 */
export async function logout(): Promise<void> {
  const supabase = await createClient();

  // signOut() succeeds (no thrown error) even when there's no session to
  // clear - e.g. a stale tab, a double submit, or an already-expired
  // session - so there's nothing to branch on here. Either way the visitor
  // ends up signed out and redirected to /login.
  const { error } = await supabase.auth.signOut();

  // An expired sign-in is renewed before it is signed out. If Supabase can't
  // renew it, the client keeps the cookies (see `createSessionClient`), but
  // someone who logs out must not stay signed in.
  if (error) {
    const cookieStore = await cookies();
    for (const { name } of cookieStore.getAll()) {
      if (/^sb-.+-auth-token(\.\d+)?$/.test(name)) cookieStore.delete(name);
    }
  }

  // Deliberately outside any try/catch: redirect() works by throwing, and a
  // surrounding catch would swallow the navigation.
  redirect("/login");
}
