import { loadProblem, type PageRequest } from "../../../lib/loadProblem.ts";

/**
 * Whether the bracket turned out to be someone else's: it exists, but the
 * server answers the request for its contenders with a 404.
 *
 * `before` is the previous result. It stays true while the request is repeated,
 * such as on returning to the browser tab, so that the editor never flashes up.
 */
export function isCreatorOnly(contenders: PageRequest, before: boolean): boolean {
  if (contenders.data) return false;
  return before || loadProblem([contenders])?.kind === "missing";
}
