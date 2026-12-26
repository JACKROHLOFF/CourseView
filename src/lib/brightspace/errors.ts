/**
 * Errors that end a whole dashboard sync instead of one section of it.
 *
 * They cross the runtime-message boundary as `{ code, retryAfterMs }`, so the
 * content script can tell a Duo/SSO bounce or a 429 apart from an ordinary
 * per-endpoint failure (for example a course with quizzes turned off).
 */

export type BrightspaceErrorCode = "session-expired" | "rate-limited";

export const SESSION_EXPIRED_MESSAGE =
  "Your Brightspace session expired. Sign in to Brightspace again, then refresh.";

export class BrightspaceSyncError extends Error {
  readonly code: BrightspaceErrorCode;
  readonly retryAfterMs: number | null;

  constructor(code: BrightspaceErrorCode, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = "BrightspaceSyncError";
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export function brightspaceErrorCode(error: unknown): BrightspaceErrorCode | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const code = (error as { code?: unknown }).code;
  return code === "session-expired" || code === "rate-limited" ? code : null;
}

export function retryAfterMsOf(error: unknown): number | null {
  const value = error && typeof error === "object"
    ? (error as { retryAfterMs?: unknown }).retryAfterMs
    : null;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Why a single request failed, where that changes what the student is told.
 * Unlike the codes above these do not end a sync on their own: a 403 on one
 * course's quizzes is normal (the tool is off). They cross the message
 * boundary as `{ failure }`.
 * - forbidden:   Brightspace answered 403.
 * - unreachable: no answer at all (offline, asleep, timed out).
 */
export type BrightspaceFailure = "forbidden" | "unreachable";

export function withFailure<E extends Error>(error: E, failure: BrightspaceFailure): E {
  (error as E & { failure: BrightspaceFailure }).failure = failure;
  return error;
}

export function brightspaceFailureOf(error: unknown): BrightspaceFailure | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const failure = (error as { failure?: unknown }).failure;
  if (failure === "forbidden" || failure === "unreachable") {
    return failure;
  }
  // A network error thrown by fetch itself (Chrome: "Failed to fetch").
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /^(?:failed to fetch|networkerror\b|load failed$)/i.test(message)
    ? "unreachable"
    : null;
}

/**
 * Chrome throws this from an orphaned content script after the extension is
 * reloaded or updated. Nothing can be done from this page until it reloads, so
 * callers should stop quietly instead of reporting a sync failure.
 */
export function isExtensionContextInvalidatedError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : "";
  return /extension context invalidated/i.test(message);
}

/** True for errors that should stop the sync and keep the previous cache. */
export function isFatalSyncError(error: unknown): boolean {
  return brightspaceErrorCode(error) !== null;
}

/** First fatal error among `Promise.allSettled` results, if any. */
export function firstFatalRejection(results: PromiseSettledResult<unknown>[]): unknown {
  for (const result of results) {
    if (result.status === "rejected" && isFatalSyncError(result.reason)) {
      return result.reason;
    }
  }
  return null;
}

const LOGIN_PATH_RE = /\/d2l\/(?:lp\/auth\/)?login|\/d2l\/logout|\/login(?:[/?.]|$)|shibboleth|\/saml|\/sso\b|\/idp\//i;

/**
 * A fetch that followed redirects off Brightspace, or onto its login page,
 * means the session is gone (Duo/SSO bounce).
 */
export function isLoginRedirect(requestedUrl: string, response: Pick<Response, "redirected" | "url">): boolean {
  if (!response.redirected || !response.url) {
    return false;
  }
  try {
    const requested = new URL(requestedUrl);
    const landed = new URL(response.url);
    return landed.origin !== requested.origin || LOGIN_PATH_RE.test(landed.pathname);
  } catch {
    return false;
  }
}

export function looksLikeHtml(text: string): boolean {
  return /^\s*(?:<!doctype html|<html|<head|<body|<)/i.test(text.slice(0, 200));
}
