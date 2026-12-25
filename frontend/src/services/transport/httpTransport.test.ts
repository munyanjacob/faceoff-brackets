import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createHttpTransport } from "./httpTransport.ts";

const ID = "3f2b8c1e-5d4a-4b6f-9c7d-0a1b2c3d4e5f";
const transport = createHttpTransport("http://api.test", async () => null);
let sent: FormData;

function reply(body: string | null, status: number) {
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    sent = init.body as FormData;
    return new Response(body, { status });
  });
}

beforeEach(() => mock.restoreAll());

test("a success reply that was cut off is a failed request", async () => {
  for (const body of ['{"id":"3f2b', ""]) {
    reply(body, 201);
    await assert.rejects(transport.addItem("b", { title: "A" }), {
      name: "ServiceError",
      code: "NETWORK",
    });
  }
});

test("a reply that has no content is not a failure", async () => {
  reply(null, 204);
  assert.equal(await transport.removeItem("b", "i"), undefined);
});

test("two errors with the same status keep their own code", async () => {
  for (const code of ["NOT_DRAFT", "ITEM_ID_CONFLICT"]) {
    reply(JSON.stringify({ code, message: "No." }), 409);
    await assert.rejects(transport.addItem("b", { title: "A", id: ID }), { code, status: 409 });
  }
});

test("only adding sends the id, and only when there is one", async () => {
  reply("{}", 200);
  await transport.addItem("b", { title: "A", id: ID });
  assert.deepEqual(
    [...sent],
    [
      ["title", "A"],
      ["id", ID],
    ],
  );
  await transport.addItem("b", { title: "A" });
  assert.deepEqual([...sent], [["title", "A"]]);
  const input = { title: "A", id: ID };
  await transport.updateItem("b", "i", input);
  assert.deepEqual([...sent], [["title", "A"]]);
});
