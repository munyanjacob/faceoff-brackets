/** The `ServiceError` code for a stored sign-in that couldn't be checked. */
export const SIGN_IN_UNCHECKED = "SIGN_IN_UNCHECKED";

export const SIGN_IN_UNCHECKED_MESSAGE =
  "We couldn't check whether you're signed in. Please try again.";

/** The name and status of an error from Supabase's client, if it has them. */
function describe(error: unknown): { name?: unknown; status?: unknown } {
  return typeof error === "object" && error !== null ? error : {};
}

function isClientError(status: unknown): boolean {
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * 408 and 429 only say that the same request should be sent again later, and 409
 * that renewals of the same sign-in collided. None of them is about the sign-in.
 */
export function isFinal(status: unknown): boolean {
  return isClientError(status) && status !== 408 && status !== 409 && status !== 429;
}

/** A weak password is the one rejection that has an error type of its own. */
function isRejection(name: unknown): boolean {
  return name === "AuthApiError" || name === "AuthWeakPasswordError";
}

/**
 * Whether an error from Supabase's client means that nobody is signed in in this
 * browser. Any other error, including one of an unknown type, means that this
 * couldn't be checked: the stored sign-in may still be valid.
 */
export function meansNotSignedIn(error: unknown): boolean {
  const { name, status } = describe(error);
  return name === "AuthSessionMissingError" || (name === "AuthApiError" && isFinal(status));
}

/** Whether Supabase has rejected an email and password, rather than failed to check them. */
export function meansWrongCredentials(error: unknown): boolean {
  const { name, status } = describe(error);
  return isRejection(name) && isFinal(status);
}

/** Whether a failed sign-up's message is Supabase's reason, rather than a technical text. */
export function hasSignupReason(error: unknown): boolean {
  const { name, status } = describe(error);
  return isRejection(name) && isClientError(status);
}
