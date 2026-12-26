import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  AuthApiError,
  AuthRefreshDiscardedError,
  AuthRetryableFetchError,
  createClient,
} from "@supabase/supabase-js";
import type { AuthError, Session, User } from "@supabase/supabase-js";
import { SIGN_IN_UNCHECKED } from "./signInCheck.ts";
import { isRenewal, rejectedAccount, renewalAnswer, unneededRenewal } from "./signInRenewal.ts";
import {
  checkedUser,
  currentSession,
  endSession,
  hasSignIn,
  holdAccount,
  maySend,
  noteRejection,
  type SignInStore,
} from "./storedSignIn.ts";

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
    arriving: () => false,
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

test("a sign-in of the same account that replaced the expired one meanwhile is used", async () => {
  const next = { ...session("a", 3600), refresh_token: "new" };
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
        const unneeded = unneededRenewal(init?.body, store.read(), Date.now());
        if (unneeded) return unneeded;
        const response = renew();
        const rejected = await rejectedAccount(response, init?.body, store.read());
        if (rejected !== null) noteRejection(rejected);
        return renewalAnswer(response, store.read(), Date.now());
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

test("a request may only be sent for the account that made it", () => {
  assert.ok(maySend("a", "a", "a", false));
  assert.ok(maySend(null, null, null, false));
  // Supabase has rejected the sign-in: nobody is signed in any more.
  assert.ok(maySend("a", null, null, true));
  // Signed out, also in another tab.
  assert.ok(!maySend("a", null, null, false));
  assert.ok(!maySend("a", null, "a", false));
  // Someone else has signed in.
  assert.ok(!maySend("a", "b", "b", false));
  assert.ok(!maySend("a", "b", "a", false));
  assert.ok(!maySend("a", "b", null, true));
  assert.ok(!maySend(null, "b", "b", false));
  assert.ok(!maySend(null, "b", null, false));
});

/** A request that is still waiting for the sign-in when `meanwhile` happens. */
async function waitingRequest(
  stored: Session | null,
  meanwhile: (tab: ReturnType<typeof setUp>) => Reply,
) {
  let answer = (_reply: Reply) => {};
  const tab = setUp(stored, () => new Promise<Reply>((resolve) => void (answer = resolve)));
  const request = currentSession(tab.auth, tab.store);
  answer(meanwhile(tab));
  return request;
}

test("a waiting request isn't sent once someone else has signed in", async () => {
  const other = session("b", 3600);
  for (const stored of [session("a", -100), null]) {
    const request = waitingRequest(stored, ({ put }) => {
      put(other);
      return found(other);
    });
    await assert.rejects(request, unchecked);
  }
});

test("a waiting request isn't sent without the sign-in after a sign-out in another tab", async () => {
  const request = waitingRequest(session("a", -100), ({ store }) => {
    store.remove();
    return nobody;
  });
  await assert.rejects(request, unchecked);
});

test("a renewal for the same account doesn't cancel a waiting request", async () => {
  const renewed = { ...session("a", 3600), access_token: "new.b.c", refresh_token: "new" };
  const request = waitingRequest(session("a", -100), ({ put }) => {
    put(renewed);
    return found(renewed);
  });
  assert.equal(await request, renewed);
});

test("after a rejected sign-in a request is sent without it", async () => {
  const request = waitingRequest(session("a", -100), ({ store }) => {
    noteRejection("a");
    store.remove();
    return nobody;
  });
  assert.equal(await request, null);
});

test("a request from a confirmation link is for whoever the link signs in", async () => {
  const next = session("b", 3600);
  const { auth, store, put } = setUp(
    session("a", 3600),
    () => (put(next), found(next)),
    () => found(next),
  );
  let arriving = true;
  store.arriving = () => arriving && !(arriving = false);
  assert.equal(await currentSession(auth, store), next);
});

test("the next request of an action isn't sent for another account", () => {
  const { store, put } = setUp(session("a", 3600));
  const check = holdAccount(store);
  put({ ...session("a", 3600), refresh_token: "new" });
  check();
  put(session("b", 3600));
  assert.throws(check, unchecked);
  store.remove();
  assert.throws(check, unchecked);
});

/** A client whose `getUser` answers for the token that it is given. */
function checking(
  stored: Session,
  getUser: (token: string | undefined, tab: ReturnType<typeof setUp>) => User | AuthError,
  ...replies: (() => Reply)[]
) {
  const tab = setUp(stored, ...replies);
  const asked: (string | undefined)[] = [];
  const auth: Parameters<typeof checkedUser>[0] = {
    getSession: tab.auth.getSession,
    getUser: async (token) => {
      asked.push(token);
      const answer = getUser(token, tab);
      return answer instanceof Error
        ? { data: { user: null }, error: answer }
        : { data: { user: answer }, error: null };
    },
  };
  return { ...tab, asked, check: () => checkedUser(auth, tab.store) };
}

const rejection = new AuthApiError("Bad token", 403, "bad_jwt");

test("a rejected sign-in is removed, and every tab is told", async () => {
  const old = session("a", 3600);
  const { check, store, calls } = checking(
    old,
    () => rejection,
    () => found(old),
  );
  assert.equal(await check(), null);
  assert.equal(store.read(), null);
  assert.deepEqual(calls, ["SIGNED_OUT"]);
});

test("a sign-in that replaced the rejected one is kept and checked", async () => {
  const old = session("a", 3600);
  const next = session("b", 3600);
  const { check, store, calls, asked } = checking(
    old,
    (token, { put }) => {
      if (token !== old.access_token) return next.user;
      put(next);
      return rejection;
    },
    () => found(old),
    () => found(next),
  );
  assert.equal(await check(), next.user);
  assert.equal(store.read(), JSON.stringify(next));
  assert.deepEqual(asked, [old.access_token, next.access_token]);
  assert.deepEqual(calls, []);
});

test("signing out during a check means that nobody is signed in", async () => {
  const old = session("a", 3600);
  const { check } = checking(
    old,
    (_token, { store }) => (store.remove(), old.user),
    () => found(old),
  );
  assert.equal(await check(), null);
});

test("a check asks again when another tab renewed the sign-in first", async () => {
  const next = session("a", 3600);
  const { check, put } = checking(
    session("a", -100),
    () => next.user,
    () => (put(next), failed(new AuthRefreshDiscardedError())),
    () => found(next),
  );
  assert.equal(await check(), next.user);
});

test("a check that Supabase doesn't answer keeps the sign-in", async () => {
  const old = session("a", 3600);
  for (const status of [409, 429, 500]) {
    const error = new AuthApiError("Reason", status, undefined);
    const { check, store } = checking(
      old,
      () => error,
      () => found(old),
    );
    await assert.rejects(check(), unchecked);
    assert.notEqual(store.read(), null);
  }
});

test("Supabase's client loading the page: after a rejection a request is sent without", async (t) => {
  const { store } = setUp(session("a", -100));
  const { client } = openTab(t, "sb-y-auth-token", store, () =>
    Response.json({ msg: "no", error_code: "refresh_token_not_found" }, { status: 400 }),
  );
  assert.equal(await currentSession(client.auth, store), null);
  assert.equal(store.read(), null);
});
