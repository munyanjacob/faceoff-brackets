/** Focuses an element unless the visitor has moved on to another control. */
export function focusIfLost(element: HTMLElement | null) {
  if (document.activeElement === document.body) element?.focus();
}
