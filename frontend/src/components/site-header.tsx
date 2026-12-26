import { useEffect, useState } from "react";
import { Link, useHydrated, useLocation, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/useSession";
import { mayLeave } from "@/lib/leaveGuard";
import { returnPage } from "@/lib/returnPage";
import { authService } from "@/services";

export function SiteHeader() {
  const { signedIn } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Where signing in leads. Pressing "Sign in" on the sign-in page doesn't change it.
  const returnTo = useLocation({
    select: ({ pathname, search }) =>
      returnPage(pathname === "/auth" ? search.returnTo : pathname.replace(/\/$/, "")),
  });

  const hydrated = useHydrated();

  const [signingOut, setSigningOut] = useState(false);

  // A failed request keeps what was entered, which must not outlast the sign-out.
  // Signing out can happen in another tab, and a request can still be started
  // before the sign-in page opens, so this also runs on signing in.
  useEffect(
    () => authService.onAccountChange(() => queryClient.getMutationCache().clear()),
    [queryClient],
  );

  async function signOut() {
    // Before anything is cleared, so that staying leaves everything as it was.
    if (!mayLeave()) return;
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      await authService.logout();
      // Again, for anything started on the page while signing out.
      queryClient.clear();
      // The user has just been asked, so the page must not ask again.
      navigate({ to: "/auth", replace: true, ignoreBlocker: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between px-4 py-2">
        <Link to="/" className="text-stencil text-lg text-foreground">
          FACEOFF<span className="text-primary">BRACKETS</span>
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          <Link to="/discover">
            <Button variant="ghost" size="sm">
              Discover
            </Button>
          </Link>
          {signedIn ? (
            <>
              <Link to="/dashboard">
                <Button variant="ghost" size="sm">
                  My brackets
                </Button>
              </Link>
              <Button variant="outline" size="sm" disabled={signingOut} onClick={signOut}>
                Sign out
              </Button>
            </>
          ) : (
            // The static build serves one HTML file for every page, and React keeps the
            // link address from it. The new key replaces the link, and so its address.
            <Link key={String(hydrated)} to="/auth" search={{ returnTo }}>
              <Button size="sm">Sign in</Button>
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
