import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { authService } from "@/services";

/**
 * Who is signed in. `session` is null until the stored sign-in has been checked,
 * and while it can't be. `signedIn` only tells whether there is a sign-in in this
 * browser, so it is true meanwhile.
 */
export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSignedIn(authService.hasStoredSignIn());
    return authService.onAuthStateChange((next, hasSignIn) => {
      setSession(next);
      setSignedIn(hasSignIn);
    });
  }, []);

  return { session, signedIn };
}
