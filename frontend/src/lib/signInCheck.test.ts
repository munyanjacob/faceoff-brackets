import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AuthApiError,
  AuthInvalidTokenResponseError,
  AuthRefreshDiscardedError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
  AuthWeakPasswordError,
} from "@supabase/supabase-js";
import { hasSignupReason, meansNotSignedIn, meansWrongCredentials } from "./signInCheck.ts";

const api = (status: number) => new AuthApiError("reason", status, undefined);

/** Supabase can't be reached, has a server error, or its answer says nothing. */
const FAILURES: [string, unknown][] = [
  ["unreachable", new AuthRetryableFetchError("Failed to fetch", 0)],
  ["500", new AuthRetryableFetchError("HTTP 500", 500)],
  ["503", new AuthRetryableFetchError("HTTP 503", 503)],
  ["507, which the client reports like a rejection", api(507)],
  ["an answer that isn't JSON", new AuthUnknownError("Unexpected token <", null)],
  ["an answer without a session", new AuthInvalidTokenResponseError()],
  ["a renewal that another tab has overtaken", new AuthRefreshDiscardedError()],
  ["an error of another type", new TypeError("x is undefined")],
  ["an error of another type with a status", { name: "Other", status: 403 }],
  ["a text", "AuthSessionMissingError"],
  ["null", null],
  ["undefined", undefined],
];

for (const [name, error] of FAILURES) {
  test(`${name}: couldn't check`, () => {
    assert.equal(meansNotSignedIn(error), false);
    assert.equal(meansWrongCredentials(error), false);
    assert.equal(hasSignupReason(error), false);
  });
}

test("no stored sign-in means not signed in", () => {
  assert.equal(meansNotSignedIn(new AuthSessionMissingError()), true);
});

for (const status of [400, 401, 403, 404, 422, 499]) {
  test(`${status} means not signed in, or wrong credentials`, () => {
    assert.equal(meansNotSignedIn(api(status)), true);
    assert.equal(meansWrongCredentials(api(status)), true);
    assert.equal(hasSignupReason(api(status)), true);
  });
}

for (const status of [408, 409, 429]) {
  test(`${status}: couldn't check, but signing up shows the reason`, () => {
    assert.equal(meansNotSignedIn(api(status)), false);
    assert.equal(meansWrongCredentials(api(status)), false);
    assert.equal(hasSignupReason(api(status)), true);
  });
}

test("a weak password is a rejection with a reason", () => {
  const error = new AuthWeakPasswordError("Too short.", 422, ["length"]);
  assert.equal(meansWrongCredentials(error), true);
  assert.equal(hasSignupReason(error), true);
  assert.equal(meansNotSignedIn(error), false);
});
