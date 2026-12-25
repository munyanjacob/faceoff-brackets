import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { meansNotSignedIn } from "./signInCheck.ts";
import { isRenewal, renewalAnswer } from "./signInRenewal.ts";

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
      fetch: async (input) => {
        if (!isRenewal(String(input))) return Response.json({ id: "u" });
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
