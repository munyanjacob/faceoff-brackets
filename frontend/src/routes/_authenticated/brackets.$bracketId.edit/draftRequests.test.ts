import assert from "node:assert/strict";
import { test } from "node:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import {
  clearFinishedRequests,
  draftRequestKey,
  draftRequests,
  isDraftBusy,
  shownTiming,
  type DraftRequest,
  type DraftRequestKind,
} from "./draftRequests.ts";
import type { TimingForm } from "./timing.ts";

function form(defaultMinutes: string): TimingForm {
  return {
    defaultMinutes,
    overrides: {},
    startMode: "immediate",
    startAt: "",
    storedStartAt: null,
  };
}

/** Starts a request and leaves the page: nothing observes it any more. */
function startAndLeave(client: QueryClient, bracketId: string, kind: DraftRequestKind) {
  let finish: (error?: Error) => void = () => {};
  const reply = new Promise<void>((resolve, reject) => {
    finish = (error) => (error ? reject(error) : resolve());
  });
  const observer = new MutationObserver<void, Error, TimingForm>(client, {
    mutationKey: draftRequestKey(bracketId, kind),
    mutationFn: () => reply,
    networkMode: "always",
  });
  const unsubscribe = observer.subscribe(() => {});
  const finished = observer.mutate(form("40")).catch(() => {});
  unsubscribe();
  return async (error?: Error) => {
    finish(error);
    await finished;
  };
}

test("a request is still known, with its timing, after leaving the page", async () => {
  const client = new QueryClient();
  const finishPublish = startAndLeave(client, "a", "publish");
  // Straight away, so a second press in the same moment is refused.
  assert.equal(isDraftBusy(client, "a"), true);
  assert.equal(isDraftBusy(client, "b"), false);
  clearFinishedRequests(client, "a");
  assert.deepEqual(draftRequests(client, "a"), [
    { kind: "publish", status: "pending", form: form("40"), error: null },
  ]);

  const error = new Error("refused");
  await finishPublish(error);
  assert.equal(isDraftBusy(client, "a"), false);
  assert.deepEqual(draftRequests(client, "a"), [
    { kind: "publish", status: "error", form: form("40"), error },
  ]);
  client.clear();
});

test("clearing forgets finished requests of that bracket and kind only", async () => {
  const client = new QueryClient();
  await startAndLeave(client, "a", "save")();
  await startAndLeave(client, "a", "publish")(new Error("refused"));
  await startAndLeave(client, "b", "save")();

  clearFinishedRequests(client, "a", "save");
  assert.deepEqual(
    draftRequests(client, "a").map(({ kind }) => kind),
    ["publish"],
  );
  clearFinishedRequests(client, "a");
  assert.equal(draftRequests(client, "a").length, 0);
  assert.equal(draftRequests(client, "b").length, 1);
  client.clear();
});

test("the timing shown is what is being sent, then what was edited, then what is stored", () => {
  const request = (status: DraftRequest["status"]): DraftRequest => {
    return { kind: "publish", status, form: form("sent"), error: null };
  };
  const shown = (current: DraftRequest | undefined, edited: TimingForm | null) =>
    shownTiming(current, edited, form("stored")).defaultMinutes;

  assert.equal(shown(undefined, null), "stored");
  assert.equal(shown(undefined, form("edited")), "edited");
  assert.equal(shown(request("pending"), null), "sent");
  assert.equal(shown(request("pending"), form("edited")), "sent");
  assert.equal(shown(request("error"), null), "sent");
  assert.equal(shown(request("error"), form("edited")), "edited");
  assert.equal(shown(request("success"), null), "stored");
});
