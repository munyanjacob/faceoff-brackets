import { useEffect, useState } from "react";
import {
  createFileRoute,
  Outlet,
  redirect,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { SignInCheck } from "@/components/sign-in-check";
import { SIGN_IN_UNCHECKED } from "@/lib/signInCheck";
import { authService, ServiceError } from "@/services";

/** How long the check may take before the page says that it is loading. */
const PENDING_MS = 1000;

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const user = await authService.checkSignIn();
    if (!user) throw redirect({ to: "/auth" });
    return { user };
  },
  pendingMs: PENDING_MS,
  // Otherwise opening a page by its address would always take half a second.
  pendingMinMs: 0,
  pendingComponent: () => <SignInCheck />,
  errorComponent: SignInError,
  component: SignedInPage,
});

function SignedInPage() {
  // The router shows `pendingComponent` when coming from another kind of page.
  // Between two signed-in pages it would keep showing the previous one.
  const checking = Route.useMatch({ select: (match) => match.isFetching === "beforeLoad" });
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setSlow(true), PENDING_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [checking]);

  return checking && slow ? <SignInCheck /> : <Outlet />;
}

function SignInError({ error }: ErrorComponentProps) {
  // Errors from the pages themselves arrive here too. They belong to the root's error page.
  if (!(error instanceof ServiceError) || error.code !== SIGN_IN_UNCHECKED) throw error;
  return <SignInCheck error={error} />;
}
