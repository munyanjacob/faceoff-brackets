import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { accountChangeListener } from "@/lib/accountChange";
import { confirmationAddress } from "@/lib/returnPage";
import {
  hasSignupReason,
  meansNotSignedIn,
  meansWrongCredentials,
  SIGN_IN_UNCHECKED,
  SIGN_IN_UNCHECKED_MESSAGE,
} from "@/lib/signInCheck";
import { ServiceError, toServiceError } from "./serviceError";

/** An answer that the next check returns without asking again. */
let knownAnswer: { user: User | null } | null = null;

/**
 * Auth talks to the auth provider directly (specification §6) — the bracket
 * API only ever verifies the bearer token it issues.
 */
export const authService = {
  /**
   * Creates an account. The link in the confirmation email opens `returnTo`.
   * Without a message, the account needs no confirmation and is signed in.
   */
  async signup(
    email: string,
    password: string,
    returnTo?: string,
  ): Promise<{ message: string | null }> {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: confirmationAddress(window.location.origin, returnTo) },
    });
    if (error) {
      if (!hasSignupReason(error)) throw toServiceError(error);
      // The one path that isn't genericized — surface the provider's reason.
      throw new ServiceError("SIGNUP_REJECTED", error.message, 400);
    }
    if (data.user && data.user.identities && data.user.identities.length === 0) {
      throw new ServiceError(
        "EMAIL_ALREADY_REGISTERED",
        "This email is already registered. Try logging in instead.",
        409,
      );
    }
    if (data.session) return { message: null };
    return { message: "Check your email to confirm your account before logging in." };
  },

  async login(email: string, password: string): Promise<{ session: Session }> {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error && !meansWrongCredentials(error)) throw toServiceError(error);
    if (error || !data.session) {
      throw new ServiceError("INVALID_CREDENTIALS", "Incorrect email or password.", 401);
    }
    return { session: data.session };
  },

  /**
   * Asks the auth provider who is signed in; null means nobody. Throws a
   * `SIGN_IN_UNCHECKED` error if the provider can't be reached or doesn't say.
   */
  async checkSignIn(): Promise<User | null> {
    if (knownAnswer) {
      const { user } = knownAnswer;
      knownAnswer = null;
      return user;
    }
    const { data, error } = await supabase.auth
      .getUser()
      .catch((thrown: unknown) => ({ data: { user: null }, error: thrown }));
    if (data.user) return data.user;
    if (!meansNotSignedIn(error)) {
      throw new ServiceError(SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE, 0);
    }
    // The client can keep a rejected sign-in stored. The sign-in page waits for
    // one to appear, so it has to be gone from this browser first.
    if (await authService.getSession()) await supabase.auth.signOut({ scope: "local" });
    return null;
  },

  /** Makes the next check, right after this one, return the same answer. */
  reuseAnswer(user: User | null): void {
    knownAnswer = { user };
  },

  async logout(): Promise<void> {
    await supabase.auth.signOut();
  },

  async getSession(): Promise<Session | null> {
    const { data } = await supabase.auth.getSession();
    return data.session;
  },

  onAuthStateChange(cb: (session: Session | null) => void): () => void {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => cb(session));
    return () => data.subscription.unsubscribe();
  },

  /** Calls back when someone signs out or in, in any tab of this browser. */
  onAccountChange(cb: () => void): () => void {
    const { data } = supabase.auth.onAuthStateChange(accountChangeListener(cb));
    return () => data.subscription.unsubscribe();
  },
};
