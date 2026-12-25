import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AuthApiError, AuthRetryableFetchError, createClient } from "@supabase/supabase-js";
import type { AuthError, Session } from "@supabase/supabase-js";
import { SIGN_IN_UNCHECKED } from "./signInCheck.ts";
import { isRenewal, renewalAnswer, unneededRenewal } from "./signInRenewal.ts";
import { currentSession, endSession, hasSignIn, type SignInStore } from "./storedSignIn.ts";

const unchecked = { name: "ServiceError", code: SIGN_IN_UNCHECKED, status: 0 };

const session = (name: string, secondsLeft: number) =>
  ({
    access_token: `${name}.b.c`,
    refresh_token: name,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + secondsLeft,
    user: { id: name },
  }) as Session;

type Reply = Awaited<ReturnType<Parameters<typeof currentSession>[0]["getSession"]>>;
const found = (value: Session): Reply => ({ data: { session: value }, error: null });
const nobody: Reply = { data: { session: null }, error: null };
const failed = (error: AuthError = new AuthRetryableFetchError("Failed to fetch", 0)): Reply => ({
  data: { session: null },
  error,
});

/** A stand-in for the client that gives these replies in turn, and for its storage. */
function setUp(stored: Session | null, ...replies: (() => Reply | Promise<Reply>)[]) {
  const calls: string[] = [];
  let value = stored && JSON.stringify(stored);
  const store: SignInStore = {
    read: () => value,
    remove: () => void (value = null),
    announce: (event) => void calls.push(event),
  };
  const auth = {
    getSession: async () => {
      const reply = replies.shift();
      assert.ok(reply);
      return reply();
    },
    signOut: async () => {
      calls.push("signOut");
      value = null;
      return { error: null };
    },
  };
  return { auth, store, calls, put: (next: Session) => void (value = JSON.stringify(next)) };
}

test("a request gets the session, or none if nobody is signed in", async () => {
  const valid = session("a", 3600);
  const signedIn = setUp(valid, () => found(valid));
  assert.equal(await currentSession(signedIn.auth, signedIn.store), valid);
  const signedOut = setUp(null, () => nobody);
  assert.equal(await currentSession(signedOut.auth, signedOut.store), null);
});

test("a request isn't sent if the sign-in can't be renewed", async () => {
  for (const error of [
    new AuthRetryableFetchError("Failed to fetch", 0),
    new AuthRetryableFetchError("HTTP 500", 500),
    new AuthApiError("Slow down", 429, undefined),
  ]) {
    const { auth, store } = setUp(session("a", -100), () => failed(error));
    await assert.rejects(currentSession(auth, store), unchecked);
  }
});

test("a sign-in that Supabase rejects means that nobody is signed in", async () => {
  const { auth, store } = setUp(session("a", -100), () => {
    store.remove();
    return failed(new AuthApiError("Not found", 400, "refresh_token_not_found"));
  });
  assert.equal(await currentSession(auth, store), null);
});

test("a sign-in that replaced the expired one meanwhile is used", async () => {
  const next = session("b", 3600);
  const { auth, store, put } = setUp(
    session("a", -100),
    () => {
      put(next);
      return failed(new AuthApiError("Not found", 400, "refresh_token_not_found"));
    },
    () => found(next),
  );
  assert.equal(await currentSession(auth, store), next);
});

test("a request that waits while the user signs out isn't sent", async () => {
  let answer = (_reply: Reply) => {};
  const slow = () => new Promise<Reply>((resolve) => void (answer = resolve));
  const { auth, store } = setUp(session("a", -100), slow, () => failed());
  const request = currentSession(auth, store);
  await endSession(auth, store);
  answer(nobody);
  await assert.rejects(request, unchecked);
});

test("signing out leaves it to the client while the session is valid", async () => {
  const valid = session("a", 3600);
  const { auth, store, calls } = setUp(valid, () => found(valid));
  await endSession(auth, store);
  assert.deepEqual(calls, ["signOut"]);
});

const FAILURES: [string, () => Reply | Promise<Reply>][] = [
  ["can't be renewed", () => failed()],
  ["isn't renewed in time", () => new Promise<Reply>(() => {})],
  ["fails unexpectedly", () => Promise.reject(new Error("unexpected"))],
];
for (const [name, reply] of FAILURES) {
  test(`signing out removes a sign-in that ${name}, without the client`, async () => {
    const { auth, store, calls } = setUp(session("a", -100), reply);
    await endSession(auth, store, 10);
    assert.equal(store.read(), null);
    assert.deepEqual(calls, ["SIGNED_OUT"]);
  });
}

test("a failed renewal still counts as signed in, a sign-out in any tab doesn't", () => {
  const stored = JSON.stringify(session("a", -100));
  assert.equal(hasSignIn("INITIAL_SESSION", null, stored), true);
  assert.equal(hasSignIn("INITIAL_SESSION", null, null), false);
  assert.equal(hasSignIn("SIGNED_IN", session("a", 3600), null), true);
  assert.equal(hasSignIn("SIGNED_OUT", null, stored), false);
});

/** Supabase's real client as in a browser tab, with a sign-in that has expired. */
function openTab(t: TestContext, key: string, store: SignInStore, renew: () => Response) {
  const target = { addEventListener() {}, removeEventListener() {} };
  Object.assign(globalThis, {
    window: { ...target, location: { href: "https://app.test/" } },
    document: { ...target, visibilityState: "visible" },
  });
  const client = createClient("https://x.supabase.co", "stub", {
    auth: {
      storageKey: key,
      autoRefreshToken: true,
      storage: {
        getItem: (name) => (name === key ? store.read() : null),
        setItem: () => assert.fail("stored a sign-in"),
        removeItem: (name) => void (name === key && store.remove()),
      },
    },
    global: {
      fetch: async (input, init) => {
        assert.ok(isRenewal(String(input)));
        return (
          unneededRenewal(init?.body, store.read(), Date.now()) ??
          renewalAnswer(renew(), store.read(), Date.now())
        );
      },
    },
  });
  t.after(async () => {
    await client.auth.dispose();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const events: string[] = [];
  client.auth.onAuthStateChange((event) => void events.push(event));
  return { client, events };
}

test("Supabase's client reports a sign-out while it is still renewing, then stops", async (t) => {
  const key = "sb-x-auth-token";
  const { store: memory } = setUp(session("a", -100));
  const store: SignInStore = {
    ...memory,
    announce(event, value) {
      const channel = new BroadcastChannel(key);
      channel.postMessage({ event, session: value });
      channel.close();
    },
  };
  let renewals = 0;
  const { client, events } = openTab(t, key, store, () => {
    renewals++;
    return new Response(null, { status: 500 });
  });

  // Renewals follow after 0, 200, 600 and 1400 ms, so the client is still busy at 700 ms.
  const waiting = currentSession(client.auth, store);
  await endSession(client.auth, store, 650);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(events, ["SIGNED_OUT"]);
  assert.equal(store.read(), null);
  await assert.rejects(waiting, unchecked);
  assert.equal(renewals, 3);
});
