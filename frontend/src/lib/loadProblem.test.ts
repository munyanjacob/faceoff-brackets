import assert from "node:assert/strict";
import { test } from "node:test";
import { GENERIC_ERROR_MESSAGE, ServiceError } from "../services/serviceError.ts";
import { loadProblem, shouldRetryRequest, type PageRequest } from "./loadProblem.ts";
import { SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE } from "./signInCheck.ts";

const missing = new ServiceError("NOT_FOUND", "This bracket no longer exists.", 404);
const broken = new ServiceError("INTERNAL", "The server is having trouble.", 500);
const unreachable = new ServiceError("NETWORK", GENERIC_ERROR_MESSAGE, 0);

const request = (over: Partial<PageRequest> = {}): PageRequest => ({
  data: undefined,
  error: null,
  fetchStatus: "idle",
  refetch: () => assert.fail("refetched"),
  ...over,
});
const loaded = request({ data: {} });
const loading = request({ fetchStatus: "fetching" });
const paused = request({ fetchStatus: "paused" });

test("only a 404 is not retried, whatever its code", () => {
  for (const error of [missing, new ServiceError("MATCHUP_NOT_FOUND", "Gone", 404)]) {
    assert.equal(shouldRetryRequest(0, error), false);
  }
  for (const error of [broken, unreachable, new Error("unexpected")]) {
    assert.deepEqual(
      [0, 1, 2, 3].map((failures) => shouldRetryRequest(failures, error)),
      [true, true, true, false],
    );
  }
});

test("a sign-in that couldn't be checked is not retried by itself", () => {
  const unchecked = new ServiceError(SIGN_IN_UNCHECKED, SIGN_IN_UNCHECKED_MESSAGE, 0);
  assert.equal(shouldRetryRequest(0, unchecked), false);
  const problem = loadProblem([request({ error: unchecked })]);
  assert.equal(problem?.kind, "failed");
  assert.equal(problem?.message, SIGN_IN_UNCHECKED_MESSAGE);
});

test("a page that is loading or has its data has no problem", () => {
  assert.equal(loadProblem([loaded]), null);
  assert.equal(loadProblem([loading]), null);
  assert.equal(loadProblem([loaded, loading]), null);
});

test("data on screen stays when refreshing it fails or waits", () => {
  for (const error of [missing, broken, unreachable]) {
    assert.equal(loadProblem([request({ data: {}, error })]), null);
  }
  assert.equal(loadProblem([request({ data: {}, fetchStatus: "paused" })]), null);
});

test("a missing bracket is reported at once, even if another request is unfinished or failed", () => {
  const expected = { kind: "missing", message: "This bracket no longer exists." };
  const gone = request({ error: missing });
  for (const other of [loaded, loading, paused, request({ error: broken })]) {
    assert.deepEqual(loadProblem([gone, other]), expected);
    assert.deepEqual(loadProblem([other, gone]), expected);
  }
});

test("a failure is shown once nothing is loading any more", () => {
  const failed = request({ error: broken });
  assert.equal(loadProblem([failed, loading]), null);
  assert.equal(loadProblem([failed, loaded])?.message, "The server is having trouble.");
});

test("an error from before the current attempt is not shown", () => {
  for (const error of [missing, broken]) {
    assert.equal(loadProblem([request({ error, fetchStatus: "fetching" })]), null);
  }
});

test("a request that waits for a connection is reported as offline", () => {
  assert.equal(loadProblem([paused])?.kind, "offline");
  assert.equal(loadProblem([loaded, paused])?.kind, "offline");
  assert.equal(loadProblem([request({ error: broken }), paused])?.kind, "offline");
});

test("trying again sends only the requests that failed", () => {
  const sent: string[] = [];
  const failing = (name: string) => request({ error: unreachable, refetch: () => sent.push(name) });

  const both = loadProblem([failing("bracket"), failing("matchups")]);
  assert(both?.kind === "failed");
  assert.deepEqual(sent, []);
  both.retry();
  assert.deepEqual(sent, ["bracket", "matchups"]);

  const one = loadProblem([loaded, failing("matchups")]);
  assert(one?.kind === "failed");
  one.retry();
  assert.deepEqual(sent, ["bracket", "matchups", "matchups"]);
});

test("without a message from the server, the usual one is shown", () => {
  for (const error of [unreachable, new Error("internal detail"), null]) {
    assert.equal(loadProblem([request({ error })])?.message, GENERIC_ERROR_MESSAGE);
  }
});
