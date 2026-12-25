import type { AuthChangeEvent, Session } from "@supabase/supabase-js";

/**
 * Turns the auth provider's events into one signal: someone signed out, or
 * someone else signed in, in this browser tab or another one. The provider also
 * reports the same user again, for example on returning to the browser tab.
 */
export function accountChangeListener(onChange: () => void) {
  let known: string | null | undefined;

  return (event: AuthChangeEvent, session: { user: Pick<Session["user"], "id"> } | null) => {
    // Without a session this can also mean that it could not be loaded.
    if (event === "INITIAL_SESSION" && !session) return;

    const next = session?.user.id ?? null;
    const changed = next === null || (known !== undefined && next !== known);
    known = next;
    if (changed) onChange();
  };
}
