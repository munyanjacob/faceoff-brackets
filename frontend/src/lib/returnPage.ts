/** `/brackets/{id}`, or that with `/tree`, `/matchups/{id}` or `/matchups/{id}/result` after it. */
const PUBLIC_BRACKET_PAGE =
  /^\/brackets\/[A-Za-z0-9-]+(?:\/tree|\/matchups\/[A-Za-z0-9-]+(?:\/result)?)?$/;

/** The page for creating a bracket looks like a bracket's own page. The router ignores case. */
const NEW_BRACKET_PAGE = /^\/brackets\/new$/i;

/**
 * The page to open after signing in, or undefined if `value` isn't one of the
 * public bracket pages. The value comes from the sign-in page's address, so
 * anyone can send out a link with any value, of any type.
 */
export function returnPage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return PUBLIC_BRACKET_PAGE.test(value) && !NEW_BRACKET_PAGE.test(value) ? value : undefined;
}

/** Where the link in the confirmation email for a new account leads. */
export function confirmationAddress(origin: string, returnTo: unknown): string {
  return `${origin}${returnPage(returnTo) ?? "/dashboard"}`;
}
