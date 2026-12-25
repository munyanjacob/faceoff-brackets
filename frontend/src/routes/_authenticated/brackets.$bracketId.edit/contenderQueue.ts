import type { NewContender } from "./contenderInput.ts";

export interface QueueEntry {
  id: number;
  contender: NewContender;
  status: "waiting" | "saving" | "failed";
  /** Why it failed; null unless `status` is "failed". */
  reason: string | null;
}

interface QueueOptions<Saved> {
  save: (contender: NewContender) => Promise<Saved>;
  onSaved: (saved: Saved) => void;
  /** Called each time the queue runs out of work or is stopped mid-run. */
  onSettled: () => void;
  describeError: (error: unknown) => string;
}

/**
 * Saves contenders strictly one at a time, in the order they were added.
 *
 * Bracket order is the server's `createdAt`, which decides pairings and byes,
 * so requests must not overlap. A failure doesn't hold up the rest: the entry
 * stays in the list as "failed" until it is retried (which moves it to the
 * end, matching where it will land in the bracket) or dismissed.
 *
 * `subscribe` and `getSnapshot` fit React's `useSyncExternalStore`.
 */
export class ContenderQueue<Saved> {
  private entries: readonly QueueEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly options: QueueOptions<Saved>;
  private nextId = 1;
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
      return { id: this.nextId++, contender, status: "waiting", reason: null };
    });
    this.update([...this.entries, ...added]);
    void this.run();
  }

  /** Retries one failed entry, or every failed entry when no id is given. */
  retry(id?: number): void {
    const retrying = this.entries.filter(
      (entry) => entry.status === "failed" && (id === undefined || entry.id === id),
    );
    this.update([
      ...this.entries.filter((entry) => !retrying.includes(entry)),
      ...retrying.map((entry): QueueEntry => ({ ...entry, status: "waiting", reason: null })),
    ]);
    void this.run();
  }

  /** Drops one failed entry, or every failed entry when no id is given. */
  dismiss(id?: number): void {
    this.update(
      this.entries.filter(
        (entry) => entry.status !== "failed" || (id !== undefined && entry.id !== id),
      ),
    );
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
        saved = await this.options.save(next.contender);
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

  private replace(id: number, replacement: QueueEntry): void {
    this.update(this.entries.map((entry) => (entry.id === id ? replacement : entry)));
  }

  private update(entries: readonly QueueEntry[]): void {
    this.entries = entries;
    for (const listener of this.listeners) listener();
  }
}
