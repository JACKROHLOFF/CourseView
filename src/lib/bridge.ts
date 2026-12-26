import { BrightspaceSyncError, withFailure } from "@/lib/brightspace/errors";

type RequestPayload = {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  purpose?: "dashboard" | "indexing" | "maintenance";
  budgetClass?: "metadata" | "document";
};

type BridgeRequest =
  | { type: "BRIGHTSPACE_FETCH_JSON"; payload: RequestPayload }
  | { type: "BRIGHTSPACE_FETCH_TEXT"; payload: RequestPayload }
// @courseview-main:start
  | { type: "BRIGHTSPACE_FETCH_BINARY"; payload: RequestPayload }
// @courseview-main:end
;

type BridgeResponse<T> = {
  source?: string;
  requestId: string;
  ok: boolean;
  payload?: T;
  error?: string;
  stack?: string;
  code?: string;
  failure?: string;
  retryAfterMs?: number;
  cancelled?: boolean;
};

export type BridgeContext = {
  origin: string;
  href: string;
  title: string;
// @courseview-main:start
  xsrfPresent?: boolean;
// @courseview-main:end
  looksLikeBrightspace: boolean;
};

// @courseview-main:start
export type BinaryFetchResponse = {
  contentType: string;
  data: ArrayBuffer;
};

type BackgroundBinaryFetchResponse = {
  contentType: string;
  dataBase64: string;
};
// @courseview-main:end

export class PageBridgeClient {
  constructor(private defaults: Partial<RequestPayload> = {}) {}

  async fetchJson<T>(payload: RequestPayload): Promise<T> {
    return this.call<T>({
      type: "BRIGHTSPACE_FETCH_JSON",
      payload,
    });
  }

  async fetchText(payload: RequestPayload): Promise<string> {
    return this.call<string>({
      type: "BRIGHTSPACE_FETCH_TEXT",
      payload,
    });
  }

// @courseview-main:start
  async fetchBinary(payload: RequestPayload): Promise<BinaryFetchResponse> {
    const merged: RequestPayload = { ...this.defaults, ...payload };
    const pageOrigin =
      typeof window !== "undefined" && typeof window.location?.origin === "string"
        ? window.location.origin
        : "";
    const fast =
      pageOrigin.length > 0
        ? prepareContentScriptBinaryFetch(merged.path, merged.method, pageOrigin)
        : null;

    if (fast) {
      const headers = new Headers();
      const accept =
        typeof merged.headers?.Accept === "string"
          ? merged.headers.Accept
          : typeof merged.headers?.accept === "string"
            ? merged.headers.accept
            : null;
      headers.set("Accept", accept || "application/json, text/plain, */*");
      const response = await fetch(fast.url.href, {
        method: fast.method,
        credentials: "include",
        headers,
      });
      if (!response.ok) {
        throw new Error(
          `Brightspace request failed (${response.status} ${response.statusText || ""}).`,
        );
      }
      const contentType = response.headers.get("content-type") || "";
      const data = await response.arrayBuffer();
      return { contentType, data };
    }

    const response = await this.call<BackgroundBinaryFetchResponse>({
      type: "BRIGHTSPACE_FETCH_BINARY",
      payload,
    });
    return {
      contentType: response.contentType,
      data: base64ToArrayBuffer(response.dataBase64),
    };
  }
// @courseview-main:end

  private async call<T>(request: BridgeRequest): Promise<T> {
    // After the extension is reloaded, Chrome strips chrome.runtime from the
    // orphaned content script still on the page. Report it the way Chrome does
    // when runtime is still present, so callers stop quietly.
    const runtime = typeof chrome !== "undefined" && chrome.runtime?.id ? chrome.runtime : null;
    if (!runtime) {
      throw new Error("Extension context invalidated.");
    }
    const response = await runtime.sendMessage({
      ...request,
      payload: {
        ...this.defaults,
        ...request.payload,
      },
    }) as BridgeResponse<T>;
    if (!response?.ok) {
      const message = response?.error || "Unknown Brightspace bridge error";
      const error = response?.code === "session-expired" || response?.code === "rate-limited"
        ? new BrightspaceSyncError(
            response.code,
            message,
            typeof response.retryAfterMs === "number" ? response.retryAfterMs : null,
          )
        : new Error(message);
      if (response?.failure === "forbidden" || response?.failure === "unreachable") {
        withFailure(error, response.failure);
      }
      if (response?.stack) {
        error.stack = response.stack;
      }
      if (response?.cancelled) error.name = "AbortError";
      throw error;
    }
    return response.payload as T;
  }
}

// @courseview-main:start
/** Same-origin Brightspace binary fetch in the tab; returns null → use background bridge. */
function prepareContentScriptBinaryFetch(
  path: unknown,
  method: unknown,
  pageOrigin: string,
): { url: URL; method: "GET" | "HEAD" } | null {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
    return null;
  }
  const lowerPath = path.toLowerCase();
  if (!lowerPath.startsWith("/d2l/") && !lowerPath.startsWith("/content/")) {
    return null;
  }
  const normalized = (typeof method === "string" ? method : "GET").toUpperCase();
  if (normalized !== "GET" && normalized !== "HEAD") {
    return null;
  }
  let url: URL;
  try {
    url = new URL(path, pageOrigin);
  } catch {
    return null;
  }
  if (url.origin !== pageOrigin) {
    return null;
  }
  return { url, method: normalized };
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

// @courseview-main:end
