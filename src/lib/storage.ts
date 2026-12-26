import browser from "webextension-polyfill";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  getDefaultSettingsForOrigin,
  normalizeSettings,
  type ExtensionSettings,
} from "./config";
import {
  CACHE_KEY_LOCKED_MESSAGE,
  decryptWithSessionKey,
  encryptWithSessionKey,
} from "./sessionCacheKey";
import type { DashboardData } from "./types";

export { SETTINGS_KEY } from "./config";
export const DASHBOARD_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
export const COURSE_PREFERENCES_KEY_PREFIX = "coursePreferences:";

export type CoursePreferences = {
  nicknames: Record<string, string>;
  order: string[];
  hiddenCourseIds: string[];
  hiddenAssignmentIds: Record<string, string[]>;
  hiddenContentIds: Record<string, string[]>;
  hiddenAnnouncementIds: Record<string, string[]>;
};

export const DEFAULT_COURSE_PREFERENCES: CoursePreferences = {
  nicknames: {},
  order: [],
  hiddenCourseIds: [],
  hiddenAssignmentIds: {},
  hiddenContentIds: {},
  hiddenAnnouncementIds: {},
};

type EncryptedCacheEnvelope = {
  v: 1;
  alg: "AES-GCM";
  cipherTextB64: string;
  ivB64: string;
  encryptedAt: string;
};

export type CacheWriteOutcome = "written" | "locked" | "error";
export type CacheReadStatus = "hit" | "miss" | "locked" | "expired";
export type CacheReadResult<T> = {
  status: CacheReadStatus;
  value: T | null;
};

async function localGet(
  keys: string | string[] | Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  try {
    const local = browser.storage?.local;
    if (!local?.get) {
      return {};
    }
    return (await local.get(keys)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function localSet(value: Record<string, unknown>): Promise<void> {
  try {
    const local = browser.storage?.local;
    if (!local?.set) {
      return;
    }
    await local.set(value);
  } catch {
    // Content scripts can boot without chrome.storage; skip persistence.
  }
}

async function localRemove(keys: string | string[]): Promise<void> {
  try {
    const local = browser.storage?.local;
    if (!local?.remove) {
      return;
    }
    await local.remove(keys);
  } catch {
    // Same as localSet.
  }
}

export async function getSettings(): Promise<ExtensionSettings> {
  const stored = await localGet(SETTINGS_KEY);
  const raw = stored[SETTINGS_KEY] as ExtensionSettings | undefined;
  return normalizeSettings(raw ?? DEFAULT_SETTINGS);
}

export async function ensureSettingsForOrigin(origin: string): Promise<ExtensionSettings> {
  const existing = await getSettings();
  if (existing.schoolBaseUrl) {
    return existing;
  }

  const next = getDefaultSettingsForOrigin(origin);
  await saveSettings(next);
  return next;
}

export async function saveSettings(settings: ExtensionSettings, options: { strict?: boolean } = {}): Promise<void> {
  const update = {
    [SETTINGS_KEY]: normalizeSettings(settings),
  };
  // Setup must know its choices reached storage before reporting completion.
  if (options.strict) {
    const local = browser.storage?.local;
    if (!local?.set) {
      throw new Error("Extension storage is unavailable.");
    }
    await local.set(update);
    return;
  }
  await localSet(update);
}

export async function readCacheWithStatus<T>(key: string): Promise<CacheReadResult<T>> {
  const storageKey = `cache:${key}`;
  const stored = await localGet(storageKey);
  const payload = stored[storageKey] as
    | { data: T | EncryptedCacheEnvelope; expiresAt: number }
    | undefined;

  if (!payload) {
    return { status: "miss", value: null };
  }

  if (Date.now() > payload.expiresAt) {
    await localRemove(storageKey);
    return { status: "expired", value: null };
  }

  const value = payload.data;
  if (!isEncryptedCacheEnvelope(value)) {
    // Legacy plaintext entries are no longer accepted; remove them.
    await localRemove(storageKey);
    return { status: "miss", value: null };
  }

  try {
    const plainJson = await decryptWithSessionKey(
      value.cipherTextB64,
      value.ivB64,
    );
    return {
      status: "hit",
      value: JSON.parse(plainJson) as T,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes(CACHE_KEY_LOCKED_MESSAGE)
    ) {
      return { status: "locked", value: null };
    }
    await localRemove(storageKey);
    return { status: "miss", value: null };
  }
}

export async function readCache<T>(key: string): Promise<T | null> {
  const result = await readCacheWithStatus<T>(key);
  return result.status === "hit" ? result.value : null;
}

export async function hasEncryptedCacheEntry(key: string): Promise<boolean> {
  const storageKey = `cache:${key}`;
  const stored = await localGet(storageKey);
  const payload = stored[storageKey] as
    | { data: unknown; expiresAt: number }
    | undefined;
  if (!payload) {
    return false;
  }

  if (Date.now() > payload.expiresAt) {
    await localRemove(storageKey);
    return false;
  }

  if (!isEncryptedCacheEnvelope(payload.data)) {
    // Legacy plaintext entries are no longer accepted; remove them.
    await localRemove(storageKey);
    return false;
  }

  return true;
}

export async function writeCacheWithOutcome<T>(
  key: string,
  data: T,
  ttlMs: number,
): Promise<CacheWriteOutcome> {
  const storageKey = `cache:${key}`;
  let payloadData: T | EncryptedCacheEnvelope = data;
  try {
    const encrypted = await encryptWithSessionKey(JSON.stringify(data));
    payloadData = {
      v: 1,
      alg: "AES-GCM",
      cipherTextB64: encrypted.cipherTextB64,
      ivB64: encrypted.ivB64,
      encryptedAt: new Date().toISOString(),
    };
  } catch (error) {
    // Cache write is skipped while locked to avoid plaintext at rest.
    if (
      error instanceof Error &&
      error.message.includes(CACHE_KEY_LOCKED_MESSAGE)
    ) {
      return "locked";
    }
    return "error";
  }
  try {
    const local = browser.storage?.local;
    if (!local?.set) return "error";
    await local.set({
      [storageKey]: {
        data: payloadData,
        expiresAt: Date.now() + ttlMs,
      },
    });
    return "written";
  } catch {
    return "error";
  }
}

export async function writeCache<T>(key: string, data: T, ttlMs: number): Promise<void> {
  const outcome = await writeCacheWithOutcome(key, data, ttlMs);
  if (outcome === "error") {
    throw new Error(`Failed to write encrypted cache entry for key: ${key}`);
  }
}

export async function cacheDashboard(
  origin: string,
  data: DashboardData,
): Promise<void> {
  if (typeof window !== "undefined" && browser.runtime?.id && browser.runtime?.sendMessage) {
    const response = await browser.runtime.sendMessage({ type: "DASHBOARD_CACHE_WRITE", origin, data }) as { ok?: boolean; cacheHandled?: boolean; error?: string } | undefined;
    if (response?.cacheHandled) {
      if (!response.ok) throw new Error(response.error ?? "Failed to cache dashboard.");
      return;
    }
  }
  // Freshness is decided by the sync floor (dashboardSync.ts), not this TTL.
  // The entry is encrypted with a key that is discarded when the browser
  // closes, so it never outlives the browser session either way.
  await writeCache(`dashboard:${origin}`, data, DASHBOARD_CACHE_TTL_MS);
}

export async function readDashboardCache(
  origin: string,
): Promise<DashboardData | null> {
  if (typeof window !== "undefined" && browser.runtime?.id && browser.runtime?.sendMessage) {
    let userId: string | undefined;
    try {
      const value = JSON.parse(document.documentElement.getAttribute("data-global-context") ?? "{}").userId;
      if (typeof value === "string" || typeof value === "number") userId = String(value);
    } catch { /* Account unknown: the worker still isolates revisions and browser keys. */ }
    const response = await browser.runtime.sendMessage({ type: "DASHBOARD_CACHE_READ", origin, userId }) as { ok?: boolean; cacheHandled?: boolean; data?: DashboardData | null; error?: string } | undefined;
    if (response?.cacheHandled) {
      if (!response.ok) throw new Error(response.error ?? "Failed to read dashboard cache.");
      return response.data ?? null;
    }
  }
  return readCache<DashboardData>(`dashboard:${origin}`);
}

/**
 * Remove local data left by features removed in 2.6 (background document
 * search, Brightspace key backup). Returns the number of keys removed.
 */
export async function removeLegacyLocalData(legacyKeys: string[]): Promise<number> {
  const stored = await localGet(null);
  const keys = Object.keys(stored).filter((key) =>
    key.startsWith("cache:deep-search-") ||
    key.startsWith("deep-search-failure-state-v1:") ||
    key === "indexingDiagnostics" ||
    legacyKeys.includes(key),
  );
  if (keys.length > 0) {
    await localRemove(keys);
  }
  return keys.length;
}

export async function readCoursePreferences(
  origin: string,
): Promise<CoursePreferences> {
  const storageKey = coursePreferencesStorageKey(origin);
  const stored = await localGet(storageKey);
  return normalizeCoursePreferences(stored[storageKey]);
}

export async function saveCoursePreferences(
  origin: string,
  preferences: CoursePreferences,
): Promise<void> {
  await localSet({
    [coursePreferencesStorageKey(origin)]: normalizeCoursePreferences(preferences),
  });
}

function coursePreferencesStorageKey(origin: string): string {
  return `${COURSE_PREFERENCES_KEY_PREFIX}${origin}`;
}

function normalizeCoursePreferences(value: unknown): CoursePreferences {
  const source =
    value && typeof value === "object"
      ? (value as Partial<CoursePreferences>)
      : {};
  const nicknames =
    source.nicknames && typeof source.nicknames === "object"
      ? Object.fromEntries(
          Object.entries(source.nicknames)
            .filter((entry): entry is [string, string] =>
              typeof entry[0] === "string" && typeof entry[1] === "string",
            )
            .map(([id, nickname]) => [id, nickname.trim()])
            .filter(([, nickname]) => nickname.length > 0),
        )
      : {};
  const order = Array.isArray(source.order)
    ? source.order.filter((id): id is string => typeof id === "string")
    : [];
  const hiddenCourseIds = Array.isArray(source.hiddenCourseIds)
    ? source.hiddenCourseIds.filter((id): id is string => typeof id === "string")
    : [];

  return {
    nicknames,
    order: [...new Set(order)],
    hiddenCourseIds: [...new Set(hiddenCourseIds)],
    hiddenAssignmentIds: normalizeHiddenIdsByCourse(source.hiddenAssignmentIds),
    hiddenContentIds: normalizeHiddenIdsByCourse(source.hiddenContentIds),
    hiddenAnnouncementIds: normalizeHiddenIdsByCourse(source.hiddenAnnouncementIds),
  };
}

function normalizeHiddenIdsByCourse(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object") {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .map(([courseId, ids]) => [
        courseId,
        Array.isArray(ids)
          ? [...new Set(ids.filter((id): id is string => typeof id === "string"))]
          : [],
      ])
      .filter(([, ids]) => ids.length > 0),
  );
}

function isEncryptedCacheEnvelope(value: unknown): value is EncryptedCacheEnvelope {
  if (!value || typeof value !== "object") {
    return false;
  }
  const envelope = value as Partial<EncryptedCacheEnvelope>;
  return (
    envelope.v === 1 &&
    envelope.alg === "AES-GCM" &&
    typeof envelope.cipherTextB64 === "string" &&
    typeof envelope.ivB64 === "string"
  );
}
