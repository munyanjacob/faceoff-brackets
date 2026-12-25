/**
 * The waiting line for changes to one bracket (issue #124).
 *
 * Changes to a bracket are saved one at a time (issue #99). A change that waits
 * for the database's lock holds a connection meanwhile, so a burst of changes
 * could use up all of this server's connections. Waiting here takes none.
 *
 * Each server has its own line, because each has its own connections. The
 * database's lock still keeps changes in order across servers.
 */

/** How many changes to one bracket can wait. Any others are refused. */
export const MAX_WAITING = 100;

/** How long a change can wait before it is refused. */
export const MAX_WAIT_MS = 10_000;

/**
 * Has an entry for each bracket that is being changed: the functions that let
 * the waiting changes start, in order of arrival.
 *
 * On `globalThis`, because Next.js can load this file more than once in one
 * process, and the API routes and Server Actions must share one line.
 */
const globalForLines = globalThis as unknown as {
  bracketChangeLines?: Map<string, (() => void)[]>;
};
const lines = (globalForLines.bracketChangeLines ??= new Map());

/**
 * Waits for this bracket's turn, then runs `run`. Throws without running it if
 * too many changes are waiting already, or if its turn takes too long to come.
 *
 * Ask for a database connection only inside `run`, and don't upload there. A
 * `run` that takes another turn for the same bracket would wait for itself.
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
  const waiting = lines.get(bracketId);
  if (!waiting) {
    lines.set(bracketId, []);
    return;
  }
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
  const startNext = lines.get(bracketId)?.shift();
  if (startNext) {
    startNext();
  } else {
    lines.delete(bracketId);
  }
}
