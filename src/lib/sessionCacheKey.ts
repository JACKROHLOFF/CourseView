import browser from "webextension-polyfill";

/**
 * Per-browser-session AES-GCM key for CourseView's local cache.
 *
 * The key lives only in chrome.storage.session, so it is discarded when the
 * browser closes and the encrypted cache becomes unreadable (and is then
 * swept). It is never written to disk in plaintext and never leaves the
 * device. Encryption runs in the background worker; content scripts and the
 * popup ask it over runtime messaging.
 */

const SESSION_KEY_B64 = "cacheKey:sessionKeyB64";
const KEY_BYTES = 32;
export const CACHE_KEY_LOCKED_MESSAGE = "Cache key is not unlocked in this browser session.";

/** Storage keys left behind by the 2.5 Brightspace key backup. */
export const LEGACY_CLOUD_STASH_LOCAL_KEYS = ["cloudStash:meta", "cloudStash:deviceWrapKeyB64"];
export const LEGACY_CLOUD_STASH_SESSION_KEYS = [
  "cloudStash:masterKeyB64",
  "cloudStash:pendingUploadKeyB64",
  "cloudStash:lastUnlockedAt",
  "cloudStash:leVersions",
];

function isSessionStorageAccessDenied(error: unknown): boolean {
  return error instanceof Error &&
    error.message.includes("Access to storage is not allowed from this context.");
}

async function readSessionKeyB64(): Promise<string | null> {
  let stored: Record<string, unknown>;
  try {
    stored = await browser.storage.session.get(SESSION_KEY_B64);
  } catch (error) {
    if (isSessionStorageAccessDenied(error)) {
      return null;
    }
    throw error;
  }
  const value = stored[SESSION_KEY_B64];
  return typeof value === "string" ? value : null;
}

let pendingSessionKey: Promise<boolean> | null = null;

/**
 * Background only: create the session key if it does not exist yet.
 *
 * Two cache writes can arrive together (two tabs, or a tab and the popup).
 * They share one creation, so the second can never replace the key the first
 * has just encrypted with.
 */
export function ensureSessionCacheKey(): Promise<boolean> {
  pendingSessionKey ??= createSessionCacheKeyIfMissing().finally(() => {
    pendingSessionKey = null;
  });
  return pendingSessionKey;
}

async function createSessionCacheKeyIfMissing(): Promise<boolean> {
  if (await readSessionKeyB64()) {
    return true;
  }
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  try {
    await browser.storage.session.set({ [SESSION_KEY_B64]: bytesToBase64(raw) });
  } catch (error) {
    if (isSessionStorageAccessDenied(error)) {
      return false;
    }
    throw error;
  }
  return Boolean(await readSessionKeyB64());
}

export async function clearSessionCacheKey(): Promise<void> {
  try {
    await browser.storage.session.remove(SESSION_KEY_B64);
  } catch (error) {
    if (!isSessionStorageAccessDenied(error)) {
      throw error;
    }
  }
}

let importedKey: { source: string; promise: Promise<CryptoKey> } | null = null;

/** Background cache operations use this opaque identity to invalidate work after a key change. */
export async function sessionCacheGeneration(): Promise<string | null> {
  const key = await readSessionKeyB64();
  if (!key) return null;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function getSessionCryptoKey(): Promise<CryptoKey | null> {
  const keyB64 = await readSessionKeyB64();
  if (!keyB64) {
    return null;
  }
  const bytes = base64ToBytes(keyB64);
  if (bytes.byteLength !== KEY_BYTES) {
    return null;
  }
  try {
    if (importedKey?.source !== keyB64) {
      importedKey = { source: keyB64, promise: crypto.subtle.importKey("raw", toArrayBuffer(bytes), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]) };
    }
    return await importedKey.promise;
  } catch {
    return null;
  }
}

export async function encryptWithSessionKey(plainText: string): Promise<{
  cipherTextB64: string;
  ivB64: string;
}> {
  if (typeof window !== "undefined") {
    const response = await browser.runtime.sendMessage({
      type: "ENCRYPT_CACHE_PAYLOAD",
      plainText,
    }) as { ok?: boolean; result?: { cipherTextB64: string; ivB64: string }; error?: string };
    if (!response?.ok || !response.result) {
      throw new Error(response?.error ?? "Encryption failed via background script.");
    }
    return response.result;
  }

  const key = await getSessionCryptoKey();
  if (!key) {
    throw new Error(CACHE_KEY_LOCKED_MESSAGE);
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plainText),
  );
  return {
    cipherTextB64: bytesToBase64(new Uint8Array(cipher)),
    ivB64: bytesToBase64(iv),
  };
}

export async function decryptWithSessionKey(cipherTextB64: string, ivB64: string): Promise<string> {
  if (typeof window !== "undefined") {
    const response = await browser.runtime.sendMessage({
      type: "DECRYPT_CACHE_PAYLOAD",
      cipherTextB64,
      ivB64,
    }) as { ok?: boolean; plainText?: string; error?: string };
    if (!response?.ok || typeof response.plainText !== "string") {
      throw new Error(response?.error ?? "Decryption failed via background script.");
    }
    return response.plainText;
  }

  const key = await getSessionCryptoKey();
  if (!key) {
    throw new Error(CACHE_KEY_LOCKED_MESSAGE);
  }
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(base64ToBytes(ivB64)) },
    key,
    toArrayBuffer(base64ToBytes(cipherTextB64)),
  );
  return new TextDecoder().decode(plain);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
