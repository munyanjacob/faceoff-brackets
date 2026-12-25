/**
 * The waiting line for changes to one bracket (issue #124).
 *
 * Changes to a bracket are saved one at a time (issue #99). A change that waits
 * for the database's lock holds a connection meanwhile, so a burst of changes
 * could use up all of this server's connections. Waiting here takes none.
 *
 * Two changes to a bracket can have a connection: one saves while the next one
 * waits for the lock, ready to save as soon as it is free. With only one, each
 * change would first have to start its transaction, which makes a burst about
 * twice as slow.
 *
 * Each server has its own line, because each has its own connections. The
 * database's lock still keeps changes in order across servers.
 */

/** How many changes to one bracket can have a database connection. */
export const MAX_RUNNING = 2;

/** How many more changes to it can wait here. Any others are refused. */
export const MAX_WAITING = 100;

/** How long a change can wait here before it is refused. */
export const MAX_WAIT_MS = 10_000;

type Line = {
  /** How many changes are running. */
  running: number;
  /** Lets each waiting change start, in order of arrival. */
  waiting: (() => void)[];
};

/**
 * Has an entry for each bracket that is being changed.
 *
 * On `globalThis`, because Next.js can load this file more than once in one
 * process, and the API routes and Server Actions must share one line.
 */
const globalForLines = globalThis as unknown as {
  bracketChangeLines?: Map<string, Line>;
};
const lines = (globalForLines.bracketChangeLines ??= new Map());

/**
 * Waits for a turn to change this bracket, then runs `run`. Throws without
 * running it if too many changes are waiting already, or if its turn takes too
 * long to come.
 *
 * Another change to the bracket can run at the same time, so `run` still needs
 * the database's lock. Ask for a connection only inside `run`, and don't upload
 * or take another turn for the same bracket there.
 */
export async function inBracketTurn<T>(
  bracketId: string,
  run: () => Promise<T>
): Promise<T> {
  await waitForTurn(bracketId);
  try {
    return await run();
  } finally {
    passTurn(bracketId);
  }
}

async function waitForTurn(bracketId: string): Promise<void> {
  const line = lines.get(bracketId);
  if (!line) {
    lines.set(bracketId, { running: 1, waiting: [] });
    return;
  }
  if (line.running < MAX_RUNNING) {
    line.running++;
    return;
  }
  const { waiting } = line;
  if (waiting.length >= MAX_WAITING) {
    throw new Error("Too many changes to this bracket are waiting.");
  }
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(start), 1);
      reject(new Error("Waited too long to change this bracket."));
    }, MAX_WAIT_MS);
    waiting.push(start);
  });
}

function passTurn(bracketId: string): void {
  const line = lines.get(bracketId)!;
  const startNext = line.waiting.shift();
  if (startNext) {
    // It takes the place of the one that ended.
    startNext();
    return;
  }
  line.running--;
  if (line.running === 0) {
    lines.delete(bracketId);
  }
}
