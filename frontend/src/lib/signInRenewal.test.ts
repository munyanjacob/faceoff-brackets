import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { meansNotSignedIn } from "./signInCheck.ts";
import {
  checkAnswer,
  isCheck,
  isRenewal,
  rejectedAccount,
  renewalAnswer,
  requestLimit,
  storedAccount,
  unneededRenewal,
} from "./signInRenewal.ts";

const NOW = Date.UTC(2026, 0, 1);
const json = (status: number) => Response.json({ msg: "reason" }, { status });
const html = (status: number) => new Response("<h1>x</h1>", { status });
const session = (secondsLeft: number, now = NOW) =>
  JSON.stringify({
    access_token: "a.b.c",
    refresh_token: "old",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(now / 1000) + secondsLeft,
    user: { id: "u" },
  });
const EXPIRED = session(-100);

test("only a renewal is one", () => {
  const url = "https://x.supabase.co/auth/v1/";
  assert.equal(isRenewal(url + "token?grant_type=refresh_token"), true);
  assert.equal(isRenewal(url + "token?grant_type=password"), false);
  assert.equal(isRenewal(url + "signup"), false);
  assert.equal(isRenewal(url + "user"), false);
});

const UNDECIDED: [string, () => Response][] = [
  ["429", () => json(429)],
  ["408", () => json(408)],
  ["409", () => json(409)],
  ["409 that isn't JSON", () => html(409)],
  ["507", () => json(507)],
  ["500", () => json(500)],
  ["403 that isn't JSON", () => html(403)],
  ["429 that isn't JSON", () => html(429)],
  ["400 without content", () => new Response(null, { status: 400 })],
  ["200 without a sign-in", () => json(200)],
  ["200 that isn't JSON", () => html(200)],
];

for (const [name, answer] of UNDECIDED) {
  test(`${name}: a temporary error if the sign-in has expired`, async () => {
    assert.equal((await renewalAnswer(answer(), EXPIRED, NOW)).status, 503);
  });

  test(`${name}: unchanged if the sign-in can still be used`, async () => {
    const response = answer();
    assert.equal(await renewalAnswer(response, session(60), NOW), response);
  });
}

test("a sign-in that is about to expire, or can't be read, counts as expired", async () => {
  for (const stored of [session(5), null, "", "null", "{}"]) {
    assert.equal((await renewalAnswer(json(429), stored, NOW)).status, 503);
  }
});

for (const status of [400, 401, 403, 404, 422]) {
  test(`${status}: unchanged and still readable`, async () => {
    const response = json(status);
    assert.equal(await renewalAnswer(response, EXPIRED, NOW), response);
    assert.deepEqual(await response.json(), { msg: "reason" });
  });
}

test("a renewed sign-in: unchanged and still readable", async () => {
  const response = new Response(session(3600));
  assert.equal(await renewalAnswer(response, EXPIRED, NOW), response);
  assert.equal(await response.text(), session(3600));
});

/** Supabase's real client with an expired sign-in, whose renewals get these answers in turn. */
function clientWith(...answers: (() => Response)[]) {
  const store = new Map([["key", session(-100, Date.now())]]);
  const client = createClient("https://x.supabase.co", "stub", {
    auth: {
      storageKey: "key",
      autoRefreshToken: false,
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: (key) => void store.delete(key),
      },
    },
    global: {
      fetch: async (input, init) => {
        if (!isRenewal(String(input))) return Response.json({ id: "u" });
        const unneeded = unneededRenewal(init?.body, store.get("key") ?? null, Date.now());
        if (unneeded) return unneeded;
        const answer = answers.shift();
        assert.ok(answer);
        return renewalAnswer(answer(), store.get("key") ?? null, Date.now());
      },
    },
  });
  const events: string[] = [];
  client.auth.onAuthStateChange((event) => void events.push(event));
  return { client, store, events };
}

for (const [name, answer] of UNDECIDED) {
  test(`${name}: Supabase's client keeps the sign-in and renews it later`, async () => {
    const renewed = () => new Response(session(3600, Date.now()).replace("old", "new"));
    const { client, store, events } = clientWith(answer, renewed);
    const { data } = await client.auth.getUser();
    assert.equal(data.user?.id, "u");
    assert.match(store.get("key") ?? "", /"new"/);
    assert.ok(events.includes("TOKEN_REFRESHED"));
    assert.ok(!events.includes("SIGNED_OUT"));
  });
}

test("a rejected renewal: Supabase's client deletes the sign-in", async () => {
  const { client, store, events } = clientWith(() => json(400));
  const { error } = await client.auth.getUser();
  assert.equal(meansNotSignedIn(error), true);
  assert.equal(store.has("key"), false);
  assert.ok(events.includes("SIGNED_OUT"));
});

const body = (token: string) => JSON.stringify({ refresh_token: token });

test("a renewal is sent if the sign-in to renew is still stored", () => {
  assert.equal(unneededRenewal(body("old"), EXPIRED, NOW), null);
  assert.equal(unneededRenewal(body("old"), session(60), NOW), null);
});

test("a renewal is not sent once the sign-in is gone or replaced", () => {
  assert.equal(unneededRenewal(body("old"), null, NOW)?.status, 400);
  assert.equal(unneededRenewal(body("other"), session(3600), NOW)?.status, 400);
  // After a 400, Supabase's client would delete this one, which can still be renewed.
  assert.equal(unneededRenewal(body("other"), EXPIRED, NOW)?.status, 503);
});

test("signing out during a renewal: Supabase's client stops, and it isn't a rejection", async () => {
  const { client, store } = clientWith(() => {
    store.delete("key");
    return json(500);
  });
  const { error } = await client.auth.getSession();
  assert.ok(error);
  assert.equal(meansNotSignedIn(error), false);
});

test("signing in during a renewal: Supabase's client keeps the new sign-in", async () => {
  const next = session(3600, Date.now()).replace("old", "new");
  const { client, store, events } = clientWith(() => {
    store.set("key", next);
    return json(500);
  });
  await client.auth.getSession();
  assert.equal(store.get("key"), next);
  assert.equal((await client.auth.getSession()).data.session?.refresh_token, "new");
  assert.ok(!events.includes("SIGNED_OUT"));
});

test("only renewing and signing out have a time limit", () => {
  const url = "https://x.supabase.co/auth/v1/";
  assert.ok(requestLimit(url + "token?grant_type=refresh_token"));
  assert.ok(requestLimit(url + "logout?scope=global"));
  assert.equal(requestLimit(url + "token?grant_type=password"), undefined);
  assert.equal(requestLimit(url + "user"), undefined);
});

test("the stored account is that of the sign-in's user", () => {
  assert.equal(storedAccount(EXPIRED), "u");
  for (const stored of [null, "", "x", "null", "{}"]) assert.equal(storedAccount(stored), null);
});

test("a rejection counts against the account whose sign-in was sent", async () => {
  assert.equal(await rejectedAccount(json(400), body("old"), EXPIRED), "u");
  // It says nothing about a sign-in that has replaced the one sent, or that is gone.
  assert.equal(await rejectedAccount(json(400), body("other"), EXPIRED), null);
  assert.equal(await rejectedAccount(json(400), body("old"), null), null);
});

test("an answer that neither renews nor rejects the sign-in isn't a rejection", async () => {
  for (const [, answer] of UNDECIDED) {
    assert.equal(await rejectedAccount(answer(), body("old"), EXPIRED), null);
  }
  const renewed = new Response(session(3600));
  assert.equal(await rejectedAccount(renewed, body("old"), EXPIRED), null);
});

test("a rejection of a sign-in that has been replaced isn't passed on", () => {
  assert.equal(checkAnswer(json(403), "Bearer other.b.c", EXPIRED).status, 503);
  const response = json(403);
  assert.equal(checkAnswer(response, "Bearer a.b.c", EXPIRED), response);
  assert.equal(checkAnswer(response, "Bearer a.b.c", null), response);
  const unanswered = json(429);
  assert.equal(checkAnswer(unanswered, "Bearer other.b.c", EXPIRED), unanswered);
});

test("only asking about the signed-in user is a check", () => {
  const url = "https://x.supabase.co/auth/v1/";
  assert.equal(isCheck(url + "user"), true);
  assert.equal(isCheck(url + "token?grant_type=refresh_token"), false);
  assert.equal(isCheck(url + "logout?scope=global"), false);
});

test("a sign-in made during a check stays when Supabase's client is told it is gone", async () => {
  const next = session(3600, Date.now()).replace("a.b.c", "new.b.c");
  const store = new Map([["key", session(3600, Date.now())]]);
  const client = createClient("https://x.supabase.co", "stub", {
    auth: {
      storageKey: "key",
      autoRefreshToken: false,
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: (key) => void store.delete(key),
      },
    },
    global: {
      fetch: async () => {
        store.set("key", next);
        const gone = Response.json({ error_code: "session_not_found" }, { status: 403 });
        return checkAnswer(gone, "Bearer a.b.c", store.get("key") ?? null);
      },
    },
  });
  const { error } = await client.auth.getUser("a.b.c");
  assert.ok(error);
  assert.equal(store.get("key"), next);
});
