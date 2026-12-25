import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { focusIfLost } from "@/lib/focusIfLost";
import type { LoadProblem as Problem } from "@/lib/loadProblem";

/**
 * Tells the visitor why a page has no data, from `loadProblem()`, and what to
 * do next. Keep it rendered with a null `problem` while the page is loading, so
 * that keyboard users get back to **Try again** when that fails too.
 */
export function LoadProblem({
  problem,
  children,
}: {
  problem: Problem | null;
  /** Links to continue with when what the page shows doesn't exist. */
  children?: ReactNode;
}) {
  const retryButton = useRef<HTMLButtonElement>(null);
  const retried = useRef(false);
  const failed = problem?.kind === "failed";

  // The button disappears when pressed, while the page is loading.
  useEffect(() => {
    if (!failed || !retried.current) return;
    retried.current = false;
    focusIfLost(retryButton.current);
  }, [failed]);

  if (!problem) return null;

  return (
    <div className="arena-panel mt-8 p-6">
      <p role="alert" className="wrap-anywhere text-muted-foreground">
        {problem.message}
      </p>
      {problem.kind === "failed" && (
        <Button
          ref={retryButton}
          type="button"
          className="mt-4"
          onClick={() => {
            retried.current = true;
            problem.retry();
          }}
        >
          Try again
        </Button>
      )}
      {problem.kind === "missing" && children && (
        <div className="mt-4 flex flex-wrap gap-3">{children}</div>
      )}
    </div>
  );
}
