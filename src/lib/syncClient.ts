import {
  DASHBOARD_SYNC_BEGIN,
  DASHBOARD_SYNC_END,
  dashboardCacheStorageKey,
  isSyncStatus,
  syncStatusKey,
  type CourseScope,
  type SyncDecision,
  type SyncOutcome,
  type SyncStatus,
} from "./dashboardSync";
import { isExtensionContextInvalidatedError } from "./brightspace/errors";

/**
 * Content-script side of the dashboard sync lease (see dashboardSync.ts).
 *
 * If the service worker can't be reached (tests, an extension reload in
 * progress), the tab syncs on its own, as 2.5 did, rather than showing
 * nothing.
 */

export type LocalSyncDecision = SyncDecision | { action: "run"; leaseId: null };

/** One per content-script instance (page load). */
const PAGE_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function runtime(): typeof chrome.runtime | null {
  return typeof chrome !== "undefined" && chrome.runtime?.id ? chrome.runtime : null;
}

export async function beginDashboardSync(
  scope: string,
  request: { force: boolean; courseScope: CourseScope; cachedSyncedAt: number | null },
): Promise<LocalSyncDecision> {
  const api = runtime();
  if (!api) {
    return { action: "run", leaseId: null };
  }
  try {
    const response = (await api.sendMessage({
      type: DASHBOARD_SYNC_BEGIN,
      scope,
      ...request,
      pageId: PAGE_ID,
    })) as { ok?: boolean; payload?: SyncDecision; error?: string } | undefined;
    if (response?.ok && response.payload) {
      return response.payload;
    }
    console.warn("[CourseView] Sync coordinator refused the request", response?.error);
  } catch (error) {
    if (!isExtensionContextInvalidatedError(error)) {
      console.warn("[CourseView] Sync coordinator unavailable", error);
    }
  }
  return { action: "run", leaseId: null };
}

export async function endDashboardSync(
  scope: string,
  leaseId: string | null,
  outcome: SyncOutcome,
): Promise<void> {
  const api = runtime();
  if (!api || !leaseId) {
    return;
  }
  try {
    await api.sendMessage({ type: DASHBOARD_SYNC_END, scope, leaseId, outcome });
  } catch (error) {
    if (!isExtensionContextInvalidatedError(error)) {
      console.warn("[CourseView] Could not release the sync lease", error);
    }
  }
}

export async function readSyncStatus(scope: string): Promise<SyncStatus | null> {
  try {
    const key = syncStatusKey(scope);
    const stored = await chrome.storage.local.get(key);
    return isSyncStatus(stored[key]) ? stored[key] : null;
  } catch {
    return null;
  }
}

/**
 * Calls back when another tab writes the shared dashboard cache or when the
 * sync status changes. Returns an unsubscribe function.
 */
export function subscribeDashboardSync(
  scope: string,
  handlers: {
    onCacheChanged: () => void;
    onStatusChanged: (status: SyncStatus | null) => void;
  },
): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => undefined;
  }
  const cacheKey = dashboardCacheStorageKey(scope);
  const statusKey = syncStatusKey(scope);
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== "local") {
      return;
    }
    if (changes[cacheKey]?.newValue) {
      handlers.onCacheChanged();
    }
    if (statusKey in changes) {
      const next = changes[statusKey].newValue;
      handlers.onStatusChanged(isSyncStatus(next) ? next : null);
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
