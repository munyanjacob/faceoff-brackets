import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inBracketTurn, MAX_WAIT_MS, MAX_WAITING } from "./change-line";

const FULL = "Too many changes to this bracket are waiting.";
const TOO_LONG = "Waited too long to change this bracket.";

/** The entries kept for brackets that are being changed. */
const lines = (
  globalThis as unknown as { bracketChangeLines: Map<string, unknown> }
).bracketChangeLines;

let started: string[];

/** Asks for a turn. The change runs until `finish` or `fail` is called. */
function change(name: string, bracketId = "bracket-1", turn = inBracketTurn) {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const work = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const result = turn(bracketId, async () => {
    started.push(name);
    await work;
    return name;
  }).catch((error: Error) => error.message);
  return { finish, fail, result };
}

/** Lets everything that is ready to run do so. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("inBracketTurn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    started = [];
  });
  afterEach(() => {
    // Every test must leave nothing behind.
    expect(lines.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("runs changes to one bracket one at a time, in order of arrival", async () => {
    const changes = ["a", "b", "c"].map((name) => change(name));
    await settle();
    expect(started).toEqual(["a"]);

    changes[0].finish();
    await expect(changes[0].result).resolves.toBe("a");
    await settle();
    expect(started).toEqual(["a", "b"]);

    changes[1].finish();
    await settle();
    expect(started).toEqual(["a", "b", "c"]);
    changes[2].finish();
    await settle();
  });

  it("lets changes to different brackets run at the same time", async () => {
    const changes = [change("a", "bracket-1"), change("b", "bracket-2")];
    await settle();
    expect(started).toEqual(["a", "b"]);
    changes.forEach(({ finish }) => finish());
    await settle();
  });

  it("makes room for the next change when one fails", async () => {
    const first = change("a");
    const second = change("b");
    first.fail(new Error("The database is down."));
    await expect(first.result).resolves.toBe("The database is down.");
    await settle();
    expect(started).toEqual(["a", "b"]);
    second.finish();
    await settle();
  });

  it("refuses a change at once when the most allowed are waiting", async () => {
    const running = change("running");
    const waiting = Array.from({ length: MAX_WAITING }, (_, i) =>
      change(`waiting ${i}`)
    );
    // No time passes here, so this isn't the limit on waiting time.
    await expect(change("too many").result).resolves.toBe(FULL);
    const other = change("other", "bracket-2");
    await settle();
    expect(started).toEqual(["running", "other"]);

    // One place is free again once the next change has started.
    running.finish();
    await settle();
    const last = change("last");
    await expect(change("too many").result).resolves.toBe(FULL);

    [...waiting, last, other].forEach(({ finish }) => finish());
    await expect(last.result).resolves.toBe("last");
    expect(started).toHaveLength(MAX_WAITING + 3);
    expect(started).not.toContain("too many");
    expect(started.at(-1)).toBe("last");
  });

  it("refuses a change that has waited too long, and never runs it", async () => {
    const running = change("running");
    const tooLate = change("too late");
    let refused = false;
    tooLate.result.then(() => (refused = true));
    await vi.advanceTimersByTimeAsync(1_000);
    const later = change("later");

    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS - 1_001);
    expect(refused).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(refused).toBe(true);
    await expect(tooLate.result).resolves.toBe(TOO_LONG);

    // The others keep their places.
    running.finish();
    await settle();
    expect(started).toEqual(["running", "later"]);
    later.finish();
    await settle();
  });

  it("doesn't limit how long a change runs once it has started", async () => {
    const running = change("running");
    const next = change("next");
    running.finish();
    await settle();
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS * 2);
    next.finish();
    await expect(next.result).resolves.toBe("next");
  });

  it("shares one line between two copies of this file", async () => {
    vi.resetModules();
    const copy = await import("./change-line");
    expect(copy.inBracketTurn).not.toBe(inBracketTurn);

    const first = change("a");
    const second = change("b", "bracket-1", copy.inBracketTurn);
    await settle();
    expect(started).toEqual(["a"]);
    first.finish();
    await settle();
    expect(started).toEqual(["a", "b"]);
    second.finish();
    await settle();
  });
});
