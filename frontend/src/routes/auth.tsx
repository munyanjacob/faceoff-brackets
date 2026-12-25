import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSession } from "@/hooks/useSession";
import { authService } from "@/services";
import { pageMeta } from "@/lib/pageMeta";
import { returnPage } from "@/lib/returnPage";
import { useAsyncAction } from "@/hooks/useAsyncAction";

export const Route = createFileRoute("/auth")({
  // Always sets the key: the router would pass on a value that is left out, unchecked.
  validateSearch: (search: Record<string, unknown>): { returnTo?: string | undefined } => ({
    returnTo: returnPage(search["returnTo"]),
  }),
  head: () => ({
    meta: pageMeta({
      title: "Sign in — Faceoff Brackets",
      description: "Sign in or create an account to build voting brackets.",
      ogDescription: "Sign in or create an account to build brackets.",
    }),
  }),
  component: AuthPage,
});

function AuthPage() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  const { session } = useSession();
  const { returnTo } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // The only way on from this page, whether the session comes from the form, an
  // earlier visit or another tab.
  const signedIn = session !== null;
  useEffect(() => {
    if (!signedIn) return;
    // Loaded while signed out, such as a matchup that asks to sign in. Failed
    // requests are kept, because the site header forgets them when needed.
    queryClient.getQueryCache().clear();
    navigate({ to: returnTo ?? "/dashboard", replace: true });
  }, [signedIn, returnTo, navigate, queryClient]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    await run(async () => {
      if (mode === "login") {
        await authService.login(email, password);
      } else {
        const result = await authService.signup(email, password, returnTo);
        setNotice(result.message);
      }
    });
  }

  return (
    <div className="mx-auto flex max-w-md flex-col px-4 pb-24 pt-16">
      <p className="label-kicker">{mode === "login" ? "Welcome back" : "Join the arena"}</p>
      <h1 className="text-stencil mt-3 text-4xl">
        {mode === "login" ? "Sign in" : "Create account"}
      </h1>

      <form onSubmit={submit} className="arena-panel mt-8 space-y-5 p-6">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {notice && <p className="text-sm text-success">{notice}</p>}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
        </Button>
      </form>

      <button
        type="button"
        className="mt-6 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        onClick={() => {
          setMode(mode === "login" ? "signup" : "login");
          setError(null);
          setNotice(null);
        }}
      >
        {mode === "login"
          ? "No account yet? Create one"
          : "Already have an account? Sign in instead"}
      </button>
    </div>
  );
}
