import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useHydrated, useRouter } from "@tanstack/react-router";
import { LoadProblem } from "@/components/load-problem";
import { loadProblem } from "@/lib/loadProblem";
import { authService } from "@/services";

/** A new check can fail at once, and must still be seen to have run. */
const MIN_LOADING_MS = 500;

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * Stands in for a signed-in page while the router checks the sign-in, or when
 * that has failed with `error`.
 */
export function SignInCheck({ error }: { error?: unknown }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );

  // This component checks again itself. The router would replace it to do so, and
  // keyboard users would lose their place on the page if that failed too.
  const [checking, setChecking] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function checkAgain() {
    setChecking(true);
    const minimum = new Promise((resolve) => setTimeout(resolve, MIN_LOADING_MS));
    try {
      const user = await authService.checkSignIn();
      // Opens the page, or the sign-in page. Not if the creator has left meanwhile.
      if (shown.current) {
        // The router checks too. If that failed, keyboard users would lose their place.
        authService.reuseAnswer(user);
        await router.invalidate();
      }
    } catch {
      await minimum;
    }
    setChecking(false);
  }

  const failed = error !== undefined && !checking;

  // React Query sends waiting requests by itself, but the router doesn't check again.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
    } else if (failed && wasOffline.current) {
      wasOffline.current = false;
      void checkAgain();
    }
  });

  // The static build serves one HTML file for every page, without this text.
  if (!hydrated) return null;

  const problem = loadProblem([
    {
      data: undefined,
      error,
      fetchStatus: !online ? "paused" : failed ? "idle" : "fetching",
      refetch: checkAgain,
    },
  ]);

  return (
    <div className="mx-auto max-w-4xl px-4 pb-24 pt-10">
      {!problem && <p className="mt-8 text-sm text-muted-foreground">Loading…</p>}
      <LoadProblem problem={problem} />
    </div>
  );
}
