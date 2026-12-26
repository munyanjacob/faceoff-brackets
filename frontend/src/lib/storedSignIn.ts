import type { AuthChangeEvent, Session, SupabaseClient, User } from "@supabase/supabase-js";
import { ServiceError } from "../services/serviceError.ts";
import { meansNotSignedIn, SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE } from "./signInCheck.ts";
import { isUsable, storedAccount } from "./signInRenewal.ts";

/** Direct access to what Supabase's client stores, for when it is busy or can't renew it. */
export interface SignInStore {
  /** The stored sign-in as JSON, or null. */
  read(): string | null;
  remove(): void;
  /** Whether the page's address carries a sign-in that the client may still be reading. */
  arriving(): boolean;
  /** Tells the listeners in every tab, as the client does itself. */
  announce(event: AuthChangeEvent, session: Session | null): void;
}

type Auth = Pick<SupabaseClient["auth"], "getSession" | "signOut">;

/** How long signing out may wait for a renewal. Without one, only this browser is signed out. */
const RENEWAL_WAIT_MS = 2_000;

/** Counts the user's sign-outs in this tab. */
let signOuts = 0;

/** The accounts whose stored sign-in Supabase has rejected, as this tab has seen. */
const rejections: string[] = [];

export function noteRejection(account: string): void {
  rejections.push(account);
}

function unchecked(): ServiceError {
  return new ServiceError(SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE, 0);
}

/** What the client has stored, asked again if another tab got there first. */
async function readSession(auth: Pick<Auth, "getSession">, store: SignInStore) {
  const reply = await auth.getSession();
  // Another tab may have renewed the sign-in first, or someone has just signed in.
  if (reply.error && isUsable(store.read(), Date.now())) return auth.getSession();
  return reply;
}

/**
 * Whether a request may be sent for `sender`. `startedBy` is the account that
 * was signed in when the request was made, and `stored` the one that is now.
 * Null means nobody. After Supabase has rejected a sign-in, requests are sent
 * without it.
 */
export function maySend(
  startedBy: string | null,
  stored: string | null,
  sender: string | null,
  rejected: boolean,
): boolean {
  // Someone has signed out or in since the sign-in was read.
  if (stored !== sender) return false;
  return sender === startedBy || (sender === null && rejected);
}

/**
 * The session to send with a request; null means that nobody is signed in.
 * Throws a `SIGN_IN_UNCHECKED` error if the request must not be sent: there is
 * a sign-in that can't be renewed, or the account has changed since the call.
 */
export async function currentSession(auth: Auth, store: SignInStore): Promise<Session | null> {
  // From a confirmation link. Who is signed in is known once the client has read it.
  if (store.arriving()) await auth.getSession();
  const startedBy = storedAccount(store.read());
  const signOutsBefore = signOuts;
  const rejectionsBefore = rejections.length;

  const { data, error } = await readSession(auth, store);
  const session = data.session;

  // What was done before signing out, such as voting, is dropped, also if the
  // same account has signed in again.
  const abandoned = startedBy !== null && signOuts !== signOutsBefore;
  const rejected =
    startedBy !== null &&
    (meansNotSignedIn(error) || rejections.slice(rejectionsBefore).includes(startedBy));
  const sender = session?.user.id ?? null;
  if (abandoned || !maySend(startedBy, storedAccount(store.read()), sender, rejected)) {
    throw unchecked();
  }
  if (!session && error && !meansNotSignedIn(error)) throw unchecked();
  return session;
}

/**
 * For an action that sends one request after another. Returns a check to run
 * before each further one, which throws if the account has changed meanwhile.
 */
export function holdAccount(store: SignInStore): () => void {
  const account = storedAccount(store.read());
  const signOutsBefore = signOuts;
  return () => {
    if (signOuts !== signOutsBefore || storedAccount(store.read()) !== account) throw unchecked();
  };
}

/** How often a check starts again because the sign-in was replaced during it. */
const CHECKS = 3;

function accessToken(stored: string): unknown {
  try {
    return JSON.parse(stored).access_token;
  } catch {
    return undefined;
  }
}

/**
 * Asks Supabase whether the stored sign-in is valid; null means that nobody is
 * signed in. A rejected sign-in is removed, but never one that has replaced it
 * meanwhile. Throws a `SIGN_IN_UNCHECKED` error if Supabase doesn't say.
 */
export async function checkedUser(
  auth: Pick<SupabaseClient["auth"], "getSession" | "getUser">,
  store: SignInStore,
): Promise<User | null> {
  for (let check = 0; check < CHECKS; check++) {
    const { data, error } = await readSession(auth, store).catch((thrown: unknown) => ({
      data: { session: null },
      error: thrown,
    }));
    const session = data.session;
    if (!session) {
      // Without an error, or anything stored, nobody is signed in.
      if (!error || store.read() === null || meansNotSignedIn(error)) return null;
      throw unchecked();
    }

    // The token is named, so that it can be told apart from one that replaces it.
    const reply = await auth
      .getUser(session.access_token)
      .catch((thrown: unknown) => ({ data: { user: null }, error: thrown }));
    const stored = store.read();
    if (stored === null) return null;
    if (reply.data.user) {
      if (storedAccount(stored) === reply.data.user.id) return reply.data.user;
    } else if (accessToken(stored) === session.access_token) {
      // A failure for a sign-in that has been replaced says nothing: the new one is checked.
      if (!meansNotSignedIn(reply.error)) throw unchecked();
      // Removed without the client, which would take whatever is stored by the time it is done.
      store.remove();
      store.announce("SIGNED_OUT", null);
      return null;
    }
  }
  throw unchecked();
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
      readSession(auth, store).then(({ data }) => data.session),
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
