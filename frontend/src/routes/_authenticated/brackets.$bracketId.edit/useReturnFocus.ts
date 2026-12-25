import { useLayoutEffect, useRef, type RefObject } from "react";
import { neighbours } from "./focusOrder";

type Target = () => HTMLElement | null | undefined;

/** True when nothing else on the page has been focused in the meantime. */
function isFocusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/** Puts focus back on a button that was disabled while its request ran. */
export function focusIfLost(element: HTMLElement | null): void {
  if (isFocusLost()) element?.focus();
}

const isUsable = (element: HTMLElement) => element.isConnected && !element.matches(":disabled");

/**
 * Keeps keyboard focus in the Contenders panel when a pressed button
 * disappears. Call one of the returned functions just before the change that
 * removes it. Focus the user has put elsewhere meanwhile is left alone.
 *
 * Must be used in the component whose render removes the button. Buttons are
 * found by `data-action`, rows by `data-item-id` or `data-failed-id`.
 */
export function useReturnFocus(panelRef: RefObject<HTMLElement | null>) {
  const pending = useRef<{ leaving: HTMLElement; target: Target } | null>(null);

  const find = (selector: string) => panelRef.current?.querySelector<HTMLElement>(selector);
  const list = () => find("[data-contender-list]");
  // The name field is gone once the bracket is published.
  const nameField = () => find("#contender-name") ?? list();
  const listUnlessEmpty = () => (list()?.childElementCount ? list() : nameField());

  // After every render, as it isn't known here which one removes the button.
  useLayoutEffect(() => {
    if (!pending.current || pending.current.leaving.isConnected) return;
    const { target } = pending.current;
    pending.current = null;
    if (isFocusLost() || document.activeElement === list()) target()?.focus();
  });

  function moveFrom(leaving: HTMLElement, target: Target) {
    if (leaving.isConnected) pending.current = { leaving, target };
  }

  /** Finds the same button on the nearest other row. */
  function nearest(button: HTMLElement): Target {
    const action = button.dataset["action"];
    const buttons = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(`[data-action="${action}"]`) ?? [],
    );
    const candidates = neighbours(buttons, buttons.indexOf(button));
    return () => candidates.find(isUsable);
  }

  return {
    toNameField: (button: HTMLElement) => moveFrom(button, nameField),
    /** After retrying or dismissing one failed contender. */
    toNextFailed(button: HTMLElement) {
      const next = nearest(button);
      moveFrom(button, () => next() ?? nameField());
    },
    /**
     * Before failed contenders disappear without a button being pressed. Focus
     * moves only if it is on a button that goes with them.
     */
    beforeClearing(clearedIds: ReadonlySet<string>, remaining: number) {
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || !panelRef.current?.contains(focused)) return;
      const failedId = focused.closest<HTMLElement>("[data-failed-id]")?.dataset["failedId"];
      if (failedId !== undefined) {
        if (clearedIds.has(failedId)) this.toNextFailed(focused);
      } else if (remaining < 2 && focused.closest("[data-failed-all]")) {
        // "Retry all" and "Dismiss all" are only there for two or more.
        this.toNameField(focused);
      }
    },
    /** After removing a contender. */
    toNextContender(button: HTMLElement) {
      const next = nearest(button);
      moveFrom(button, () => next() ?? listUnlessEmpty());
    },
    /** After closing a contender's edit form, or the button in it that was pressed. */
    toEditButton(leaving: HTMLElement, itemId: string) {
      moveFrom(
        leaving,
        () => find(`[data-item-id="${itemId}"] [data-action="edit"]`) ?? listUnlessEmpty(),
      );
    },
  };
}

export type ReturnFocus = ReturnType<typeof useReturnFocus>;
