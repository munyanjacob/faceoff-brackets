import assert from "node:assert/strict";
import { test } from "node:test";
import { neighbours } from "./focusOrder.ts";

test("focus goes to the next entry, or to the previous one from the last", () => {
  const entries = ["a", "b", "c", "d"];
  assert.deepEqual(neighbours(entries, 0), ["b", "c", "d"]);
  assert.deepEqual(neighbours(entries, 1), ["c", "d", "a"]);
  assert.deepEqual(neighbours(entries, 3), ["c", "b", "a"]);
  assert.deepEqual(neighbours(["a"], 0), []);
});
