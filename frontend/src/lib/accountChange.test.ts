import assert from "node:assert/strict";
import { test } from "node:test";
import { accountChangeListener } from "./accountChange.ts";

const session = (id: string) => ({ user: { id } });

function listen() {
  let changes = 0;
  const report = accountChangeListener(() => (changes += 1));
  return (...event: Parameters<typeof report>) => {
    changes = 0;
    report(...event);
    return changes > 0;
  };
}

test("signing out and signing in again both count as a change", () => {
  const changes = listen();
  assert.equal(changes("INITIAL_SESSION", session("a")), false);
  assert.equal(changes("SIGNED_OUT", null), true);
  // Also for the same user: something may have been started while signed out.
  assert.equal(changes("SIGNED_IN", session("a")), true);
});

test("another user counts as a change, also without a sign-out in between", () => {
  const changes = listen();
  changes("INITIAL_SESSION", session("a"));
  assert.equal(changes("SIGNED_IN", session("b")), true);
});

test("the same user reported again is not a change", () => {
  const changes = listen();
  assert.equal(changes("SIGNED_IN", session("a")), false);
  assert.equal(changes("INITIAL_SESSION", session("a")), false);
  assert.equal(changes("SIGNED_IN", session("a")), false);
  assert.equal(changes("TOKEN_REFRESHED", session("a")), false);
});

test("a session that could not be loaded at first is not a sign-out", () => {
  const changes = listen();
  assert.equal(changes("INITIAL_SESSION", null), false);
  assert.equal(changes("TOKEN_REFRESHED", session("a")), false);
  assert.equal(changes("SIGNED_OUT", null), true);
});
