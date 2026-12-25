import assert from "node:assert/strict";
import { test } from "node:test";
import type { PageRequest } from "../../../lib/loadProblem.ts";
import { ServiceError } from "../../../services/serviceError.ts";
import { isCreatorOnly } from "./creatorOnly.ts";

const request = (over: Partial<PageRequest>): PageRequest => ({
  data: undefined,
  error: null,
  fetchStatus: "idle",
  refetch: () => assert.fail("refetched"),
  ...over,
});
const refused = new ServiceError("ANY_CODE", "Any message.", 404);
const broken = new ServiceError("INTERNAL", "The server is having trouble.", 500);

test("only a 404 for the contenders means that someone else created the bracket", () => {
  assert.equal(isCreatorOnly(request({ error: refused }), false), true);
  for (const error of [broken, new ServiceError("UNAUTHORIZED", "Sign in.", 401), new Error()]) {
    assert.equal(isCreatorOnly(request({ error }), false), false);
  }
  assert.equal(isCreatorOnly(request({ fetchStatus: "fetching" }), false), false);
  assert.equal(isCreatorOnly(request({ fetchStatus: "paused" }), false), false);
});

test("it stays so until the contenders load", () => {
  for (const later of [
    request({ fetchStatus: "fetching" }),
    request({ fetchStatus: "paused" }),
    request({ error: broken }),
  ]) {
    assert.equal(isCreatorOnly(later, true), true);
  }
  assert.equal(isCreatorOnly(request({ data: [] }), true), false);
});

test("a creator whose list is on screen keeps the editor, even after a 404", () => {
  assert.equal(isCreatorOnly(request({ data: [], error: refused }), false), false);
});
