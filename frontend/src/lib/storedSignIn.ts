import type { AuthChangeEvent, Session, SupabaseClient } from "@supabase/supabase-js";
import { ServiceError } from "../services/serviceError.ts";
import { meansNotSignedIn, SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE } from "./signInCheck.ts";
import { isUsable } from "./signInRenewal.ts";

/** Direct access to what Supabase's client stores, for when it is busy or can't renew it. */
export interface SignInStore {
  /** The stored sign-in as JSON, or null. */
  read(): string | null;
  remove(): void;
  /** Tells the listeners in every tab, as the client does itself. */
  announce(event: AuthChangeEvent, session: Session | null): void;
}

type Auth = Pick<SupabaseClient["auth"], "getSession" | "signOut">;

/** How long signing out may wait for a renewal. Without one, only this browser is signed out. */
const RENEWAL_WAIT_MS = 2_000;

/** Counts the user's sign-outs in this tab. */
let signOuts = 0;

/**
 * The session to send with a request; null means that nobody is signed in.
 * Throws a `SIGN_IN_UNCHECKED` error if there is a sign-in that can't be renewed.
 */
export async function currentSession(auth: Auth, store: SignInStore): Promise<Session | null> {
  const signOutsBefore = signOuts;
  const storedBefore = store.read() !== null;

  let { data, error } = await auth.getSession();
  // Another tab may have renewed the sign-in first, or someone has just signed in.
  if (error && isUsable(store.read(), Date.now())) ({ data, error } = await auth.getSession());
  if (data.session) return data.session;

  // The user has signed out while this waited. What they did before that, such
  // as voting, must not be sent as if someone signed out had done it.
  const abandoned = storedBefore && signOuts !== signOutsBefore;
  if (abandoned || (error && !meansNotSignedIn(error))) {
    throw new ServiceError(SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE, 0);
  }
  return null;
}

/**
 * Signs out of this browser, and of the account's other devices if Supabase can
 * be reached.
 *
 * Supabase's client can't do this alone: it renews an expired sign-in first,
 * which can take half a minute, and keeps it if that fails. A renewal that
 * finishes later doesn't bring the sign-in back.
 */
export async function endSession(
  auth: Auth,
  store: SignInStore,
  waitMs = RENEWAL_WAIT_MS,
): Promise<void> {
  signOuts++;
  try {
    // `signOut` isn't called until this has succeeded. It would go on waiting
    // for the renewal, and then sign out whoever has signed in by that time.
    const session = await Promise.race([
      auth.getSession().then(({ data }) => data.session),
      new Promise<null>((resolve) => setTimeout(resolve, waitMs, null)),
    ]);
    if (session) {
      await auth.signOut();
      if (store.read() === null) return;
    }
  } catch {
    // Whatever went wrong, the sign-in must not stay.
  } finally {
    // Again, for requests that started meanwhile.
    signOuts++;
  }
  store.remove();
  store.announce("SIGNED_OUT", null);
}

/**
 * Whether there is a sign-in in this browser after an event from Supabase's
 * client. Without a session, it may only have failed to renew the stored one.
 */
export function hasSignIn(
  event: AuthChangeEvent,
  session: Session | null,
  stored: string | null,
): boolean {
  // Another tab's sign-out can arrive before the change to the storage does.
  if (event === "SIGNED_OUT") return false;
  return session !== null || stored !== null;
}
