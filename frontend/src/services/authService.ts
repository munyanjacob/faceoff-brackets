import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { accountChangeListener } from "@/lib/accountChange";
import { confirmationAddress } from "@/lib/returnPage";
import { ServiceError } from "./serviceError";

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
    if (error || !data.session) {
      throw new ServiceError("INVALID_CREDENTIALS", "Incorrect email or password.", 401);
    }
    return { session: data.session };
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
