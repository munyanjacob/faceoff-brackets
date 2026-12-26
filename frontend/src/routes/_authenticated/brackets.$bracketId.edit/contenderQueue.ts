import { newUuid } from "../../../lib/uuid.ts";
import type { NewContender } from "./contenderInput.ts";

export interface QueueEntry {
  /**
   * Also the ID the contender is saved under. It stays the same on every
   * attempt, so the server can tell a retry from a second contender.
   */
  id: string;
  contender: NewContender;
  status: "waiting" | "saving" | "failed";
  /** Why it failed; null unless `status` is "failed". */
  reason: string | null;
}

interface QueueOptions<Saved> {
  save: (contender: NewContender, id: string) => Promise<Saved>;
  onSaved: (saved: Saved) => void;
  /**
   * Called when the contender list may be out of date: each time the queue runs
   * out of work or is stopped mid-run, and after a dismissal while it is idle.
   */
  onSettled: () => void;
  describeError: (error: unknown) => string;
  /**
   * Called when contenders are added or retried. The check it returns runs before
   * each of them is sent, and throws if it must not be.
   */
  claim?: () => () => void;
}

/**
 * Adds a saved contender to the list, in bracket order. A retried one may have
 * been saved before others that are already listed.
 */
export function withSaved<T extends { id: string; createdAt: string }>(items: T[], saved: T): T[] {
  if (items.some((item) => item.id === saved.id)) return items;
  const isLater = (item: T) => item.createdAt > saved.createdAt;
  return [...items.filter((item) => !isLater(item)), saved, ...items.filter(isLater)];
}

/**
 * Saves contenders strictly one at a time, in the order they were added.
 *
 * Bracket order is the server's `createdAt`, which decides pairings and byes,
 * so requests must not overlap. A failure doesn't hold up the rest: the entry
 * stays in the list as "failed" until it is retried (which moves it to the
 * end, where it lands in the bracket unless an earlier attempt had saved it
 * and only the reply was lost), dismissed, or found to be saved after all.
 *
 * `subscribe` and `getSnapshot` fit React's `useSyncExternalStore`.
 */
export class ContenderQueue<Saved> {
  private entries: readonly QueueEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly options: QueueOptions<Saved>;
  /** The check for each entry, by its ID. */
  private readonly checks = new Map<string, () => void>();
  private running = false;
  private stopped = false;

  constructor(options: QueueOptions<Saved>) {
    this.options = options;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): readonly QueueEntry[] => this.entries;

  add(contenders: NewContender[]): void {
    const added = contenders.map((contender): QueueEntry => {
      return { id: newUuid(), contender, status: "waiting", reason: null };
    });
    this.claim(added);
    this.update([...this.entries, ...added]);
    void this.run();
  }

  /** Retries one failed entry, or every failed entry when no id is given. */
  retry(id?: string): void {
    const retrying = this.entries.filter(
      (entry) => entry.status === "failed" && (id === undefined || entry.id === id),
    );
    this.claim(retrying);
    this.update([
      ...this.entries.filter((entry) => !retrying.includes(entry)),
      ...retrying.map((entry): QueueEntry => ({ ...entry, status: "waiting", reason: null })),
    ]);
    void this.run();
  }

  /**
   * Drops one failed entry, or every failed entry when no id is given. It may
   * have been saved without the list showing it yet, so the list is refreshed:
   * now, or after the current run.
   */
  dismiss(id?: string): void {
    const dropped = this.dropFailed((entry) => id === undefined || entry.id === id);
    if (dropped && !this.running) this.options.onSettled();
  }

  /**
   * Drops the failed entries whose contender is in the bracket: it was saved,
   * and only the reply was lost. An entry waiting or being sent is left to its
   * own reply.
   */
  clearSaved(savedIds: ReadonlySet<string>): void {
    this.dropFailed((entry) => savedIds.has(entry.id));
  }

  /** Resumes after `stop`. A new queue is already started. */
  start(): void {
    this.stopped = false;
    void this.run();
  }

  /** Sends nothing further. A request already under way still completes. */
  stop(): void {
    this.stopped = true;
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let attempted = false;
    while (!this.stopped) {
      const next = this.entries.find((entry) => entry.status === "waiting");
      if (!next) break;
      attempted = true;
      this.replace(next.id, { ...next, status: "saving" });

      let saved: Saved;
      try {
        this.checks.get(next.id)?.();
        saved = await this.options.save(next.contender, next.id);
      } catch (error) {
        this.replace(next.id, {
          ...next,
          status: "failed",
          reason: this.options.describeError(error),
        });
        continue;
      }
      // Outside the try: a problem here must not mark a saved contender as failed.
      this.options.onSaved(saved);
      this.update(this.entries.filter((entry) => entry.id !== next.id));
    }
    this.running = false;
    if (attempted) this.options.onSettled();
  }

  private claim(entries: readonly QueueEntry[]): void {
    const check = this.options.claim?.();
    if (check) for (const entry of entries) this.checks.set(entry.id, check);
  }

  /** Returns whether there was anything to drop. */
  private dropFailed(matches: (entry: QueueEntry) => boolean): boolean {
    const kept = this.entries.filter((entry) => entry.status !== "failed" || !matches(entry));
    if (kept.length === this.entries.length) return false;
    this.update(kept);
    return true;
  }

  private replace(id: string, replacement: QueueEntry): void {
    this.update(this.entries.map((entry) => (entry.id === id ? replacement : entry)));
  }

  private update(entries: readonly QueueEntry[]): void {
    this.entries = entries;
    for (const listener of this.listeners) listener();
  }
}
