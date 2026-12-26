import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import type { NewContender } from "./contenderInput.ts";
import { ContenderQueue, withSaved } from "./contenderQueue.ts";

/** A queue against a fake server whose requests finish only when told to. */
function setup() {
  const requests: { title: string; id: string; finish: (error?: Error) => Promise<void> }[] = [];
  const saved: string[] = [];
  const counts = { settled: 0 };
  const queue = new ContenderQueue<string>({
    save: (contender, id) =>
      new Promise((resolve, reject) => {
        requests.push({
          title: contender.title,
          id,
          finish: async (error) => {
            if (error) reject(error);
            else resolve(contender.title);
            await tick();
          },
        });
      }),
    onSaved: (title) => saved.push(title),
    onSettled: () => counts.settled++,
    describeError: (error) => (error as Error).message,
  });
  const state = () => queue.getSnapshot().map((e) => `${e.contender.title}:${e.status}`);
  return { queue, requests, saved, counts, state };
}

const named = (...titles: string[]): NewContender[] => titles.map((title) => ({ title }));

test("sends one request at a time, in the order added", async () => {
  const { queue, requests, saved, counts, state } = setup();
  queue.add(named("A", "B"));
  queue.add(named("C"));
  assert.deepEqual(state(), ["A:saving", "B:waiting", "C:waiting"]);

  for (const [index, title] of ["A", "B", "C"].entries()) {
    assert.equal(requests.length, index + 1);
    assert.equal(requests[index]?.title, title);
    await requests[index]?.finish();
  }
  assert.equal(requests.length, 3);
  assert.deepEqual(saved, ["A", "B", "C"]);
  assert.deepEqual(state(), []);
  assert.equal(counts.settled, 1);
});

test("keeps contenders with the same name", async () => {
  const { queue, requests, saved } = setup();
  queue.add(named("A", "A"));
  await requests[0]?.finish();
  await requests[1]?.finish();
  assert.deepEqual(saved, ["A", "A"]);
});

test("a failure keeps its reason and does not stop the rest", async () => {
  const { queue, requests, saved, state } = setup();
  queue.add(named("A", "B", "C"));
  await requests[0]?.finish();
  await requests[1]?.finish(new Error("Too slow."));
  await requests[2]?.finish();
  assert.deepEqual(saved, ["A", "C"]);
  assert.deepEqual(state(), ["B:failed"]);
  assert.equal(queue.getSnapshot()[0]?.reason, "Too slow.");
});

test("retry sends only the failed contender, after anything already waiting", async () => {
  const { queue, requests, saved, state } = setup();
  queue.add(named("A", "B", "C"));
  await requests[0]?.finish(new Error("no"));
  queue.retry(queue.getSnapshot()[0]?.id);
  assert.deepEqual(state(), ["B:saving", "C:waiting", "A:waiting"]);
  for (const index of [1, 2, 3]) await requests[index]?.finish();
  assert.deepEqual(saved, ["B", "C", "A"]);
  assert.equal(requests.length, 4);
  assert.deepEqual(state(), []);
});

test("every attempt for one contender uses the same id, and no other contender does", async () => {
  const { queue, requests } = setup();
  queue.add(named("A", "A"));
  await requests[0]?.finish(new Error("no"));
  await requests[1]?.finish();
  queue.retry(queue.getSnapshot()[0]?.id);
  await requests[2]?.finish(new Error("no"));
  queue.retry();
  await requests[3]?.finish();

  const [first, second, ...retries] = requests.map((request) => request.id);
  assert.notEqual(first, second);
  assert.deepEqual(retries, [first, first]);
  assert.deepEqual(queue.getSnapshot(), []);
});

test("a saved contender is listed in bracket order, once", () => {
  const item = (id: string, second: number) => {
    return { id, createdAt: `2026-01-01T00:00:0${second}.000Z` };
  };
  const [a, b, c] = [item("a", 1), item("b", 2), item("c", 3)];
  assert.deepEqual(withSaved([a, b], c), [a, b, c]);
  assert.deepEqual(withSaved([b, c], a), [a, b, c]);
  assert.deepEqual(withSaved([a, c], b), [a, b, c]);
  assert.deepEqual(withSaved([a, b], { ...a, createdAt: c.createdAt }), [a, b]);
});

test("retry and dismiss without an id cover every failed contender and nothing else", async () => {
  const { queue, requests, state } = setup();
  queue.add(named("A", "B", "C"));
  await requests[0]?.finish(new Error("no"));
  await requests[1]?.finish(new Error("no"));
  queue.retry();
  assert.deepEqual(state(), ["C:saving", "A:waiting", "B:waiting"]);
  await requests[2]?.finish(new Error("no"));
  queue.dismiss();
  assert.deepEqual(state(), ["A:saving", "B:waiting"]);
});

test("dismiss removes one failed contender and ignores one that is not failed", async () => {
  const { queue, requests, state } = setup();
  queue.add(named("A", "B", "C"));
  await requests[0]?.finish(new Error("no"));
  await requests[1]?.finish(new Error("no"));
  const [a, , c] = queue.getSnapshot();
  queue.dismiss(a?.id);
  queue.dismiss(c?.id);
  assert.deepEqual(state(), ["B:failed", "C:saving"]);
});

test("clearing saved contenders drops only failed ones whose id is saved", async () => {
  const { queue, requests, counts, state } = setup();
  queue.add(named("Twin", "Twin", "B", "C", "D"));
  for (const index of [0, 1, 2]) await requests[index]?.finish(new Error("no"));
  const [saved, unsaved, b, c, d] = queue.getSnapshot().map((entry) => entry.id);

  // C is being sent and D is waiting: their own replies settle them.
  queue.clearSaved(new Set([saved, b, c, d, "another contender"] as string[]));
  assert.deepEqual(state(), ["Twin:failed", "C:saving", "D:waiting"]);
  assert.equal(queue.getSnapshot()[0]?.id, unsaved);
  assert.equal(queue.getSnapshot()[0]?.reason, "no");

  await requests[3]?.finish();
  await requests[4]?.finish();
  assert.equal(counts.settled, 1);
  queue.retry();
  assert.equal(requests.length, 6);
  assert.equal(requests[5]?.id, unsaved);
});

test("clearing saved contenders changes nothing when none match", async () => {
  const { queue, requests, state } = setup();
  queue.add(named("A"));
  await requests[0]?.finish(new Error("no"));
  let calls = 0;
  queue.subscribe(() => calls++);
  queue.clearSaved(new Set());
  assert.deepEqual(state(), ["A:failed"]);
  assert.equal(calls, 0);
});

test("dismissing refreshes the list, once the queue is idle", async () => {
  const { queue, requests, counts } = setup();
  queue.add(named("A", "B", "C"));
  const [a, b] = queue.getSnapshot();
  await requests[0]?.finish(new Error("no"));
  await requests[1]?.finish(new Error("no"));
  queue.dismiss(a?.id);
  assert.equal(counts.settled, 0);
  await requests[2]?.finish();
  assert.equal(counts.settled, 1);
  queue.dismiss(b?.id);
  assert.equal(counts.settled, 2);
  queue.dismiss();
  assert.equal(counts.settled, 2);
});

test("stop lets the current request finish and sends no more until started again", async () => {
  const { queue, requests, saved, counts, state } = setup();
  queue.add(named("A", "B"));
  queue.stop();
  await requests[0]?.finish();
  assert.deepEqual(saved, ["A"]);
  assert.equal(requests.length, 1);
  assert.equal(counts.settled, 1);
  queue.start();
  assert.deepEqual(state(), ["B:saving"]);
});

test("stop followed at once by start does not send anything twice", async () => {
  const { queue, requests, saved } = setup();
  queue.add(named("A", "B"));
  queue.stop();
  queue.start();
  await requests[0]?.finish();
  await requests[1]?.finish();
  assert.deepEqual(saved, ["A", "B"]);
  assert.equal(requests.length, 2);
});

test("subscribers hear about changes until they unsubscribe", async () => {
  const { queue, requests } = setup();
  let calls = 0;
  const unsubscribe = queue.subscribe(() => calls++);
  queue.add(named("A"));
  assert.ok(calls > 0);
  unsubscribe();
  const before = calls;
  await requests[0]?.finish();
  assert.equal(calls, before);
});

test("a contender that may no longer be sent fails without a request", async () => {
  let account = "a";
  const sent: string[] = [];
  const queue = new ContenderQueue<string>({
    save: async (contender) => {
      sent.push(contender.title);
      // Someone else signs in while the first one is being sent.
      account = "b";
      return contender.title;
    },
    onSaved: () => {},
    onSettled: () => {},
    describeError: (error) => (error as Error).message,
    claim: () => {
      const claimed = account;
      return () => {
        if (account !== claimed) throw new Error("Another account.");
      };
    },
  });
  queue.add(named("A", "B"));
  await tick();
  assert.deepEqual(sent, ["A"]);
  assert.deepEqual(
    queue.getSnapshot().map((entry) => [entry.contender.title, entry.status, entry.reason]),
    [["B", "failed", "Another account."]],
  );

  // Retrying is done by whoever is signed in by then.
  queue.retry();
  await tick();
  assert.deepEqual(sent, ["A", "B"]);
});
