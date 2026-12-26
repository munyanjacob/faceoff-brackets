import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { ServiceError } from "../serviceError.ts";
import { createHttpTransport } from "./httpTransport.ts";
import type { CallerResolver } from "./types.ts";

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

const UNCHECKED = new ServiceError("SIGN_IN_UNCHECKED", "Try again.", 0);
/** What everyone may see, and so is requested without the sign-in. */
const PUBLIC = [
  "getBracket",
  "getVotableMatchups",
  "getMatchupResult",
  "getBracketTree",
  "listPublic",
];

/** Tries every operation. Returns the `Authorization` header of those that sent a request. */
async function sentWith(getCaller: CallerResolver) {
  const api = createHttpTransport("http://api.test", getCaller);
  const operations: Record<string, () => Promise<unknown>> = {
    listMyBrackets: () => api.listMyBrackets(),
    createBracket: () =>
      api.createBracket({
        title: "T",
        visibility: "PUBLIC",
        votingRequirement: "ACCOUNT_REQUIRED",
      }),
    getBracket: () => api.getBracket("b"),
    getBracketAsCaller: () => api.getBracket("b", { asCaller: true }),
    listItems: () => api.listItems("b"),
    addItem: () => api.addItem("b", { title: "A" }),
    updateItem: () => api.updateItem("b", "i", { title: "A" }),
    removeItem: () => api.removeItem("b", "i"),
    updateRoundDuration: () =>
      api.updateRoundDuration("b", { defaultRoundDurationMinutes: 1, overrides: {} }),
    updateSchedule: () => api.updateSchedule("b", { startMode: "immediate" }),
    publish: () => api.publish("b"),
    removeComment: () => api.removeComment("b", "m", "c"),
    getVotableMatchups: () => api.getVotableMatchups("b"),
    getMatchup: () => api.getMatchup("b", "m"),
    castVote: () => api.castVote("m", { itemId: "i" }),
    getMatchupResult: () => api.getMatchupResult("b", "m"),
    getBracketTree: () => api.getBracketTree("b"),
    listPublic: () => api.listPublic(),
  };
  const sent = new Map<string, string | undefined>();
  for (const [name, call] of Object.entries(operations)) {
    mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
      sent.set(name, (init.headers as Record<string, string>)["Authorization"]);
      return new Response("{}");
    });
    try {
      await call();
    } catch (error) {
      assert.equal(error, UNCHECKED);
    }
  }
  return { sent, all: Object.keys(operations) };
}

test("while the sign-in can't be checked, only what everyone may see is requested", async () => {
  const { sent } = await sentWith(() => Promise.reject(UNCHECKED));
  assert.deepEqual([...sent.keys()], PUBLIC);
});

test("everything else is sent with the sign-in", async () => {
  const caller = { userId: "u", email: "", displayName: null, accessToken: "token" };
  const { sent, all } = await sentWith(async () => caller);
  assert.deepEqual([...sent.keys()], all);
  for (const [name, header] of sent) {
    assert.equal(header, PUBLIC.includes(name) ? undefined : "Bearer token", name);
  }
});
