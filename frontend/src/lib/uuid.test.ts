import assert from "node:assert/strict";
import { test } from "node:test";
import { newUuid } from "./uuid.ts";

test("makes different version 4 UUIDs without crypto.randomUUID", (t) => {
  t.mock.method(crypto, "randomUUID", () => assert.fail("missing on plain HTTP pages"));
  const ids = Array.from({ length: 1000 }, newUuid);
  for (const id of ids) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
  assert.equal(new Set(ids).size, ids.length);
});
