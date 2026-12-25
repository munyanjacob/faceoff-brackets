import assert from "node:assert/strict";
import { test } from "node:test";
import { environmentManager, MutationObserver, QueryClient } from "@tanstack/react-query";
import type { Bracket } from "@/services";
import { queryKeys } from "../../../lib/queryKeys.ts";
import {
  clearFinishedRequests,
  draftRequestOptions,
  draftRequests,
  isDraftBusy,
  refreshAfterFailure,
  shownTiming,
  storePublished,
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
    ...draftRequestOptions(bracketId, kind),
    mutationFn: () => reply,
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

test("a failure after leaving the page is kept until it is cleared", async (t) => {
  // Outside a browser React Query keeps every request, which would hide a missing setting.
  environmentManager.setIsServer(() => false);
  t.after(() => environmentManager.setIsServer(() => typeof window === "undefined"));
  t.mock.timers.enable({ apis: ["setTimeout"] });

  for (const kind of ["save", "publish"] as const) {
    const client = new QueryClient();
    const finish = startAndLeave(client, "a", kind);
    t.mock.timers.tick(6 * 60_000);
    assert.equal(isDraftBusy(client, "a"), true);

    const error = new Error("refused");
    await finish(error);
    t.mock.timers.tick(60 * 60_000);
    assert.deepEqual(draftRequests(client, "a"), [
      { kind, status: "error", form: form("40"), error },
    ]);

    clearFinishedRequests(client, "a");
    assert.equal(draftRequests(client, "a").length, 0);
  }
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

function bracket(status: Bracket["status"]): Bracket {
  return {
    id: "a",
    creatorId: "me",
    title: "Snacks",
    description: null,
    visibility: "PUBLIC",
    votingRequirement: "ANONYMOUS_ALLOWED",
    defaultRoundDurationMinutes: 60,
    roundDurationOverrides: {},
    scheduledStartAt: null,
    status,
    createdAt: "2026-01-01T00:00:00Z",
    publishedAt: null,
  };
}

test("a published bracket stays published when an older load finishes late", async () => {
  const client = new QueryClient();
  const key = queryKeys.bracket("a");
  client.setQueryData(key, { ...bracket("DRAFT"), viewerIsOwner: true });
  client.setQueryData(queryKeys.matchups("a"), "loaded from the draft");

  let finishLoad: (loaded: Bracket) => void = () => {};
  const load = client
    .fetchQuery({ queryKey: key, queryFn: () => new Promise<Bracket>((r) => (finishLoad = r)) })
    .catch(() => {});
  await storePublished(client, bracket("ACTIVE"));
  finishLoad(bracket("DRAFT"));
  await load;

  assert.deepEqual(client.getQueryData(key), { ...bracket("ACTIVE"), viewerIsOwner: true });
  assert.equal(client.getQueryData(queryKeys.matchups("a")), undefined);
  client.clear();
});

test("a failure reloads the bracket unless only the values were refused", async () => {
  const client = new QueryClient();
  const key = queryKeys.bracket("a");
  let loads = 0;
  let status: Bracket["status"] = "DRAFT";
  await client.fetchQuery({
    queryKey: key,
    queryFn: () => {
      loads += 1;
      return Promise.resolve(bracket(status));
    },
  });
  status = "ACTIVE"; // Published in another tab.

  await refreshAfterFailure(client, "a", { status: 400 });
  assert.equal(loads, 1);
  await refreshAfterFailure(client, "a", { status: 409 });
  assert.equal(loads, 2);
  assert.equal(client.getQueryData<Bracket>(key)?.status, "ACTIVE");
  client.clear();
});
