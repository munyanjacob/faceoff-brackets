import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { focusIfLost } from "@/lib/focusIfLost";
import { authService } from "@/services";

/**
 * Moves focus off a comment that is about to disappear: to the next comment's
 * button, else the previous one's, else the heading of the list's section. A
 * button that is busy removing its own comment can't take focus.
 */
function focusNeighbor(comment: Element | null, section: Element | null) {
  const targets = [
    comment?.nextElementSibling?.querySelector<HTMLElement>("button:enabled"),
    comment?.previousElementSibling?.querySelector<HTMLElement>("button:enabled"),
    section?.querySelector<HTMLElement>("h2, h3"),
  ];
  targets.find((target) => target)?.focus();
}

/**
 * The creator's button on one voter comment. Place it in the comment's `li`,
 * in a `section` whose heading has `tabIndex={-1}`.
 */
export function RemoveComment({
  textId,
  onRemove,
}: {
  /** The id of the element with the comment's text, which names the button. */
  textId: string;
  onRemove: () => Promise<void>;
}) {
  const { busy, error, run } = useAsyncAction();
  const buttonId = useId();
  const button = useRef<HTMLButtonElement>(null);

  // The button loses focus when it is disabled to remove the comment.
  useEffect(() => {
    if (error) focusIfLost(button.current);
  }, [error]);

  async function remove() {
    // Someone else may sign in, in another tab, while the question is open.
    const sameAccount = authService.holdAccount();
    if (
      !window.confirm(
        "Remove this comment? It can't be restored. The vote it came with still counts.",
      )
    ) {
      return;
    }
    const pressed = button.current;
    const comment = pressed?.closest("li") ?? null;
    const section = pressed?.closest("section") ?? null;
    await run(async () => {
      sameAccount();
      await onRemove();
      const active = document.activeElement;
      if (active === document.body || active === pressed) focusNeighbor(comment, section);
    });
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <Button
        ref={button}
        id={buttonId}
        type="button"
        variant="outline"
        size="sm"
        aria-labelledby={`${buttonId} ${textId}`}
        disabled={busy}
        onClick={remove}
      >
        {busy ? "Removing…" : "Remove"}
      </Button>
      {error && (
        <p role="alert" className="min-w-0 text-sm text-destructive">
          The comment wasn&apos;t removed. {error}
        </p>
      )}
    </div>
  );
}
