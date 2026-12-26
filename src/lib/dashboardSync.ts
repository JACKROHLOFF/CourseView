/**
 * Dashboard sync coordination (2.6).
 *
 * Before 2.6 every Brightspace tab ran its own full dashboard sync. Now the
 * service worker hands out a single sync lease per Brightspace origin: one
 * tab runs the sync and writes the shared encrypted cache, and every other
 * tab picks the result up through `chrome.storage.onChanged`.
 *
 * The sync itself still runs in a content script because the grades and
 * assignments fallbacks parse HTML with `DOMParser`, which service workers
 * do not have. The worker only decides who syncs and when.
 *
 * Everything in this file is pure so it can be unit tested without Chrome.
 */

/** Automatic syncs happen at most this often. Only Refresh bypasses it. */
export const SYNC_FLOOR_MS = 12 * 60 * 1000;
/** A lease older than this is treated as abandoned (tab crashed, etc.). */
export const SYNC_LEASE_TTL_MS = 4 * 60 * 1000;
/** Course content (TOC) changes rarely; re-fetch it at most this often. */
export const CONTENT_REFRESH_MS = 6 * 60 * 60 * 1000;

export const DASHBOARD_SYNC_BEGIN = "DASHBOARD_SYNC_BEGIN";
export const DASHBOARD_SYNC_END = "DASHBOARD_SYNC_END";

export type CourseScope = "current" | "all";

export type SyncOutcome =
  | { kind: "ok"; syncedAt: number; courseScope: CourseScope }
  | { kind: "rate-limited"; retryAfterMs: number }
  | { kind: "session-expired" }
  | { kind: "error"; message: string };

export type SyncLease = {
  leaseId: string;
  tabId: number;
  /** Random per content-script instance, so a navigated tab can take over. */
  pageId: string | null;
  startedAt: number;
};

/** Worker-side state per Brightspace origin (kept in chrome.storage.session). */
export type SyncScopeState = {
  lastSyncedAt: number | null;
  courseScope: CourseScope | null;
  lease: SyncLease | null;
  cooldownUntil: number | null;
  sessionExpired: boolean;
  lastError: string | null;
};

/**
 * Public status mirrored to chrome.storage.local so every tab can show the
 * same banner. Holds timestamps and a state name only, never course data.
 */
export type SyncStatus = {
  state: "idle" | "syncing" | "rate-limited" | "session-expired" | "error";
  lastSyncedAt: number | null;
  cooldownUntil: number | null;
  error: string | null;
  updatedAt: number;
};

export type SyncBeginRequest = {
  type: typeof DASHBOARD_SYNC_BEGIN;
  scope: string;
  /** Refresh button: bypass the floor (never the 429 cooldown). */
  force: boolean;
  courseScope: CourseScope;
  /** When the requesting tab's readable cache was synced, if it has one. */
  cachedSyncedAt: number | null;
  /** Identifies this page load; see SyncLease.pageId. */
  pageId?: string | null;
};

export type SyncEndRequest = {
  type: typeof DASHBOARD_SYNC_END;
  scope: string;
  leaseId: string;
  outcome: SyncOutcome;
};

export type SyncDecision =
  | { action: "run"; leaseId: string }
  | { action: "wait"; reason: "in-flight" | "fresh" | "cooldown"; status: SyncStatus };

export function emptySyncScopeState(): SyncScopeState {
  return {
    lastSyncedAt: null,
    courseScope: null,
    lease: null,
    cooldownUntil: null,
    sessionExpired: false,
    lastError: null,
  };
}

export function syncStatusKey(scope: string): string {
  return `dashboardSyncStatus:${scope}`;
}

export function syncStateKey(scope: string): string {
  return `dashboardSync:${scope}`;
}

export function dashboardCacheStorageKey(scope: string): string {
  return `cache:dashboard:${scope}`;
}

export function decideSync(
  state: SyncScopeState,
  request: Pick<SyncBeginRequest, "force" | "cachedSyncedAt" | "pageId">,
  tabId: number,
  now: number,
  newLeaseId: () => string,
): { decision: SyncDecision; next: SyncScopeState } {
  let next: SyncScopeState = { ...state };
  const pageId = request.pageId ?? null;

  if (next.lease && now - next.lease.startedAt > SYNC_LEASE_TTL_MS) {
    next.lease = null;
  }
  // The leader's tab navigated to another Brightspace page mid-sync. That
  // page's script is gone, so the new page takes over instead of waiting.
  if (next.lease && next.lease.tabId === tabId && pageId !== null && next.lease.pageId !== pageId) {
    next.lease = null;
  }
  if (next.cooldownUntil !== null && next.cooldownUntil <= now) {
    next.cooldownUntil = null;
  }

  if (next.cooldownUntil !== null) {
    return {
      decision: { action: "wait", reason: "cooldown", status: statusFor(next, now) },
      next,
    };
  }

  if (next.lease) {
    // One sync at a time. The requester picks up the result from storage.
    return {
      decision: { action: "wait", reason: "in-flight", status: statusFor(next, now) },
      next,
    };
  }

  // The requester can only skip the sync if it can actually show something.
  // It passes `cachedSyncedAt: null` when its cache is missing, locked, or
  // does not cover the courses it needs (old courses turned on).
  const hasUsableCache = request.cachedSyncedAt !== null;
  const known = [next.lastSyncedAt, request.cachedSyncedAt].filter(
    (value): value is number => typeof value === "number",
  );
  const fresh = known.length > 0 && now - Math.max(...known) < SYNC_FLOOR_MS;
  // A previous session-expired result is retried on every page load: the
  // student most likely just signed back in.
  if (!request.force && hasUsableCache && fresh && !next.sessionExpired) {
    return {
      decision: { action: "wait", reason: "fresh", status: statusFor(next, now) },
      next,
    };
  }

  next = {
    ...next,
    lease: { leaseId: newLeaseId(), tabId, pageId, startedAt: now },
    lastError: null,
  };
  return { decision: { action: "run", leaseId: next.lease!.leaseId }, next };
}

export function finishSync(
  state: SyncScopeState,
  leaseId: string,
  outcome: SyncOutcome,
  now: number,
): SyncScopeState {
  if (state.lease?.leaseId !== leaseId) {
    // A stale leader (its lease expired and someone else took over).
    // Still record a successful sync so the floor is honored.
    if (outcome.kind === "ok" && outcome.syncedAt > (state.lastSyncedAt ?? 0)) {
      return { ...state, lastSyncedAt: outcome.syncedAt, courseScope: outcome.courseScope };
    }
    return state;
  }

  const released: SyncScopeState = { ...state, lease: null };
  switch (outcome.kind) {
    case "ok":
      return {
        ...released,
        lastSyncedAt: outcome.syncedAt,
        courseScope: outcome.courseScope,
        cooldownUntil: null,
        sessionExpired: false,
        lastError: null,
      };
    case "rate-limited":
      return {
        ...released,
        cooldownUntil: now + Math.max(1000, outcome.retryAfterMs),
        lastError: null,
      };
    case "session-expired":
      return { ...released, sessionExpired: true, lastError: null };
    case "error":
      return { ...released, lastError: outcome.message };
  }
}

/** Release any lease held by a tab that closed or navigated away. */
export function releaseTab(state: SyncScopeState, tabId: number): SyncScopeState {
  return state.lease?.tabId === tabId ? { ...state, lease: null } : state;
}

export function statusFor(state: SyncScopeState, now: number): SyncStatus {
  const cooling = state.cooldownUntil !== null && state.cooldownUntil > now;
  return {
    state: cooling
      ? "rate-limited"
      : state.sessionExpired
        ? "session-expired"
        : state.lease
          ? "syncing"
          : state.lastError
            ? "error"
            : "idle",
    lastSyncedAt: state.lastSyncedAt,
    cooldownUntil: cooling ? state.cooldownUntil : null,
    error: state.lastError,
    updatedAt: now,
  };
}

export function normalizeSyncScopeState(value: unknown): SyncScopeState {
  const base = emptySyncScopeState();
  if (!value || typeof value !== "object") {
    return base;
  }
  const raw = value as Partial<SyncScopeState>;
  const lease = raw.lease && typeof raw.lease === "object" &&
      typeof raw.lease.leaseId === "string" &&
      typeof raw.lease.tabId === "number" &&
      typeof raw.lease.startedAt === "number"
    ? { ...raw.lease, pageId: typeof raw.lease.pageId === "string" ? raw.lease.pageId : null }
    : null;
  return {
    lastSyncedAt: typeof raw.lastSyncedAt === "number" ? raw.lastSyncedAt : null,
    courseScope: raw.courseScope === "all" || raw.courseScope === "current" ? raw.courseScope : null,
    lease,
    cooldownUntil: typeof raw.cooldownUntil === "number" ? raw.cooldownUntil : null,
    sessionExpired: raw.sessionExpired === true,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
  };
}

export function isSyncStatus(value: unknown): value is SyncStatus {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as SyncStatus).state === "string" &&
      typeof (value as SyncStatus).updatedAt === "number",
  );
}
