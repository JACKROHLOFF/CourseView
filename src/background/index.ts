import { readSetupState, shouldOpenSetup } from "@/lib/setup";
import { DashboardCache } from "./dashboardCache";
import { dashboardCacheOrigin } from "./dashboardCacheAccess";
import { BrightspaceRequestOwners } from "./requestOwners";
import type { DashboardData } from "@/lib/types";
import {
  USC_BRIGHTSPACE_BASE_URL,
  getHostPermissionPattern,
  getSettingsOrigins,
} from "@/lib/config";
import { getSettings, removeLegacyLocalData } from "@/lib/storage";
import {
  LEGACY_CLOUD_STASH_LOCAL_KEYS,
  LEGACY_CLOUD_STASH_SESSION_KEYS,
  decryptWithSessionKey,
  encryptWithSessionKey,
  ensureSessionCacheKey,
} from "@/lib/sessionCacheKey";
import { brightspaceErrorCode, brightspaceFailureOf, retryAfterMsOf } from "@/lib/brightspace/errors";
import {
  handleBrightspaceFetchMessage,
  isBrightspaceFetchMessage,
} from "./brightspaceFetch";
import {
  DashboardSyncCoordinator,
  isDashboardSyncMessage,
  normalizeSyncOutcome,
  validateSyncSender,
} from "./dashboardSync";

const CACHE_SWEEP_ALARM = "brightspace-cache-sweep";
const LEGACY_ALARMS = ["cloud-stash-sync"];
const LEGACY_SESSION_KEYS = [...LEGACY_CLOUD_STASH_SESSION_KEYS, "deepSearch:deferredCacheQueue"];
const dashboardSync = new DashboardSyncCoordinator();
const dashboardCache = new DashboardCache();
const requestOwners = new BrightspaceRequestOwners();

// A tab that closes mid-sync gives its lease back right away.
chrome.tabs.onRemoved.addListener((tabId) => {
  requestOwners.close(tabId);
  void dashboardSync.releaseTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') requestOwners.navigate(tabId);
});

chrome.runtime.onInstalled.addListener((details) => {
  ensureBackgroundAlarms();
  void chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  if (details.reason === "update") {
    void removeLegacyData();
  }
  // First install, or the first update into 3.0 for someone who has not set up yet.
  void readSetupState().then((state) => {
    if (shouldOpenSetup(details.reason, details.previousVersion, state)) {
      void chrome.runtime.openOptionsPage();
    }
  }).catch(() => undefined);
});

chrome.runtime.onStartup.addListener(() => {
  ensureBackgroundAlarms();
  void chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== CACHE_SWEEP_ALARM) {
    return;
  }

  void chrome.storage.local.get(null, (items) => {
    const updates: string[] = [];
    const now = Date.now();

    for (const [key, value] of Object.entries(items)) {
      if (
        key.startsWith("cache:") &&
        typeof value === "object" &&
        value !== null &&
        "expiresAt" in value &&
        typeof (value as { expiresAt: unknown }).expiresAt === "number" &&
        (value as { expiresAt: number }).expiresAt < now
      ) {
        updates.push(key);
      }
    }

    if (updates.length > 0) {
      void chrome.storage.local.remove(updates);
    }
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "DASHBOARD_CACHE_READ" || message?.type === "DASHBOARD_CACHE_WRITE") {
    void (async () => {
      const settings = await getSettings();
      const origin = dashboardCacheOrigin(message.origin, _sender, getSettingsOrigins(settings), chrome.runtime.id);
      if (message.type === "DASHBOARD_CACHE_WRITE") {
        await dashboardCache.write(origin, message.data as DashboardData);
        return { ok: true, cacheHandled: true };
      }
      const userId = typeof message.userId === "string" ? message.userId.slice(0, 128) : undefined;
      return { ok: true, cacheHandled: true, data: await dashboardCache.read(origin, userId) };
    })().then(sendResponse, error => sendResponse({ ok: false, cacheHandled: true, error: String(error) }));
    return true;
  }
  if (isBrightspaceFetchMessage(message)) {
    let keepOnNavigation = false;
// @courseview-main:start
    keepOnNavigation = message.type === 'BRIGHTSPACE_FETCH_BINARY';
// @courseview-main:end
    const request = requestOwners.begin(_sender, keepOnNavigation);
    void getSettings().then((settings) => handleBrightspaceFetchMessage(message, _sender, {
      allowedOrigins: getSettingsOrigins(settings), signal: request.signal,
    })).then(
      (payload) => sendResponse({ ok: true, payload }),
      (error) => sendResponse(formatRuntimeErrorResponse(error)),
    ).finally(request.release);
    return true;
  }

  if (isDashboardSyncMessage(message)) {
    void handleDashboardSyncMessage(message, _sender).then(
      (payload) => sendResponse({ ok: true, payload }),
      (error) => sendResponse(formatRuntimeErrorResponse(error)),
    );
    return true;
  }

  if (message?.type === "OPEN_BRIGHTSPACE") {
    void openBrightspace().then(
      () => sendResponse({ ok: true }),
      (error) => sendResponse({ ok: false, error: String(error) }),
    );
    return true;
  }

  if (message?.type === "ENCRYPT_CACHE_PAYLOAD") {
    void handleEncryptCachePayload(message, _sender).then(
      (result) => sendResponse({ ok: true, result }),
      (error) => sendResponse({ ok: false, error: String(error) }),
    );
    return true;
  }

  if (message?.type === "DECRYPT_CACHE_PAYLOAD") {
    void handleDecryptCachePayload(message, _sender).then(
      (plainText) => sendResponse({ ok: true, plainText }),
      (error) => sendResponse({ ok: false, error: String(error) }),
    );
    return true;
  }

  return undefined;
});

function formatRuntimeErrorResponse(error: unknown): {
  ok: false;
  error: string;
  stack?: string;
  code?: string;
  failure?: string;
  retryAfterMs?: number;
  cancelled?: boolean;
} {
  if (error instanceof Error) {
    const code = brightspaceErrorCode(error);
    const failure = brightspaceFailureOf(error);
    const retryAfterMs = retryAfterMsOf(error);
    return {
      ok: false,
      error: error.message,
      ...(error.name === "AbortError" ? { cancelled: true } : {}),
      stack: error.stack,
      ...(code ? { code } : {}),
      ...(failure ? { failure } : {}),
      ...(retryAfterMs !== null ? { retryAfterMs } : {}),
    };
  }
  return {
    ok: false,
    error: String(error),
  };
}

async function handleDashboardSyncMessage(
  message: Parameters<typeof validateSyncSender>[0],
  sender: chrome.runtime.MessageSender,
) {
  const settings = await getSettings();
  const { scope, tabId } = validateSyncSender(message, sender, getSettingsOrigins(settings));
  if (message.type === "DASHBOARD_SYNC_BEGIN") {
    return dashboardSync.begin(
      scope,
      {
        force: message.force === true,
        cachedSyncedAt: typeof message.cachedSyncedAt === "number" ? message.cachedSyncedAt : null,
        pageId: typeof message.pageId === "string" ? message.pageId.slice(0, 64) : null,
      },
      tabId,
    );
  }
  if (typeof message.leaseId !== "string") {
    throw new Error("Dashboard sync lease is missing.");
  }
  await dashboardSync.end(scope, message.leaseId, normalizeSyncOutcome(message.outcome));
  return null;
}

async function openBrightspace() {
  const settings = await getSettings();
  const brightspaceTab = await findBrightspaceTab();
  if (brightspaceTab?.id) {
    await chrome.tabs.update(brightspaceTab.id, { active: true });
    // A tab in another window stays out of sight until that window is in front.
    if (typeof brightspaceTab.windowId === "number" && chrome.windows?.update) {
      await chrome.windows.update(brightspaceTab.windowId, { focused: true }).catch(() => undefined);
    }
    return;
  }

  await chrome.tabs.create({
    url: settings.loginUrl || `${USC_BRIGHTSPACE_BASE_URL}/d2l/home`,
  });
}

async function findBrightspaceTab(): Promise<chrome.tabs.Tab | undefined> {
  const settings = await getSettings();
  const patterns = getSettingsOrigins(settings).map(getHostPermissionPattern);
  // The Brightspace tab the student is already looking at wins. The theme
  // editor opens in the visible tab, so switching to an older Brightspace tab
  // would leave the editor behind on the one they just left.
  for (const url of patterns) {
    const [current] = await chrome.tabs.query({ url, active: true, lastFocusedWindow: true });
    if (current) {
      return current;
    }
  }
  for (const url of patterns) {
    const tabs = await chrome.tabs.query({ url });
    if (tabs[0]) {
      return tabs[0];
    }
  }
  return undefined;
}

async function removeLegacyData(): Promise<void> {
  // 2.6 removed background document search and Brightspace key backup.
  // Clear what they left in this browser. Nothing is sent to Brightspace.
  await removeLegacyLocalData(LEGACY_CLOUD_STASH_LOCAL_KEYS).catch(() => 0);
  // 3.0 replaced the in-page onboarding notice with the setup tab.
  const stored = await chrome.storage.local.get(null).catch(() => ({} as Record<string, unknown>));
  const onboardingKeys = Object.keys(stored).filter((key) => key.startsWith("onboarding:"));
  if (onboardingKeys.length) {
    await chrome.storage.local.remove(onboardingKeys).catch(() => undefined);
  }
  await chrome.storage.session.remove(LEGACY_SESSION_KEYS).catch(() => undefined);
  for (const name of LEGACY_ALARMS) {
    await chrome.alarms.clear(name).catch(() => false);
  }
}

function safeOrigin(urlValue: string): string | null {
  try {
    const url = new URL(urlValue);
    if (!/^https?:$/i.test(url.protocol)) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function ensureBackgroundAlarms() {
  chrome.alarms.create(CACHE_SWEEP_ALARM, {
    periodInMinutes: 60,
  });
}

async function handleEncryptCachePayload(
  message: { plainText?: unknown },
  sender: chrome.runtime.MessageSender,
): Promise<{ cipherTextB64: string; ivB64: string }> {
  const trusted = await isTrustedExtensionOrAllowedOrigin(sender);
  if (!trusted) {
    throw new Error("Unauthorized encryption request.");
  }
  if (typeof message.plainText !== "string") {
    throw new Error("Invalid encryption payload.");
  }
  await ensureSessionCacheKey();
  return encryptWithSessionKey(message.plainText);
}

async function handleDecryptCachePayload(
  message: { cipherTextB64?: unknown; ivB64?: unknown },
  sender: chrome.runtime.MessageSender,
): Promise<string> {
  const trusted = await isTrustedExtensionOrAllowedOrigin(sender);
  if (!trusted) {
    throw new Error("Unauthorized decryption request.");
  }
  if (typeof message.cipherTextB64 !== "string" || typeof message.ivB64 !== "string") {
    throw new Error("Invalid decryption payload.");
  }
  return decryptWithSessionKey(message.cipherTextB64, message.ivB64);
}

async function isTrustedExtensionOrAllowedOrigin(
  sender: chrome.runtime.MessageSender,
): Promise<boolean> {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }
  const senderUrl = sender.url ?? sender.tab?.url;
  if (!senderUrl) {
    return false;
  }
  if (senderUrl.startsWith(`chrome-extension://${chrome.runtime.id}/`)) {
    return true;
  }
  const origin = safeOrigin(senderUrl);
  if (!origin) {
    return false;
  }
  const settings = await getSettings();
  const allowedOrigins = new Set(getSettingsOrigins(settings));
  return allowedOrigins.has(origin);
}
