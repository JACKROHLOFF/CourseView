import { getSettingsOrigins, normalizeOrigin } from "@/lib/config";
import { MAIN_BUILD } from "@/lib/buildVariant";
import {
  BrightspaceSyncError,
  SESSION_EXPIRED_MESSAGE,
  isLoginRedirect,
  looksLikeHtml,
  withFailure,
} from "@/lib/brightspace/errors";

export type BackgroundFetchPayload = {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  purpose?: BrightspaceFetchPurpose;
  budgetClass?: BrightspaceFetchBudgetClass;
};

export type BrightspaceFetchPurpose = "dashboard" | "indexing" | "maintenance";
export type BrightspaceFetchBudgetClass = "metadata" | "document";

export type BrightspaceFetchMessage =
  | { type: "BRIGHTSPACE_FETCH_JSON"; payload: BackgroundFetchPayload }
  | { type: "BRIGHTSPACE_FETCH_TEXT"; payload: BackgroundFetchPayload }
// @courseview-main:start
  | { type: "BRIGHTSPACE_FETCH_BINARY"; payload: BackgroundFetchPayload }
// @courseview-main:end
;

// @courseview-main:start
export type BackgroundBinaryFetchResponse = {
  contentType: string;
  dataBase64: string;
};
// @courseview-main:end

export type ValidatedBrightspaceFetch = {
  url: string;
  method: "GET" | "HEAD";
  headers: Headers;
  purpose: BrightspaceFetchPurpose;
  budgetClass: BrightspaceFetchBudgetClass;
};

type BrightspaceFetchHandlerOptions = {
  allowedOrigins?: string[];
  fetchImpl?: typeof fetch;
  budget?: BrightspaceRequestBudget;
  loadAllowedOrigins?: () => Promise<string[]>;
  runtimeId?: string;
  signal?: AbortSignal;
};

type BudgetedTask<T> = {
  id: number;
  origin: string;
  purpose: BrightspaceFetchPurpose;
  budgetClass: BrightspaceFetchBudgetClass;
  task: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  removeAbortListener?: () => void;
};

type BrightspaceRequestBudgetOptions = {
  now?: () => number;
  delay?: (ms: number) => Promise<void>;
  random?: () => number;
};

const METADATA_MIN_GAP_MS = 750;
const METADATA_JITTER_MS = 1500;
const DOCUMENT_MIN_GAP_MS = 4000;
const DOCUMENT_JITTER_MS = 4000;
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 1000 * 60 * 2;
const MAX_METADATA_IN_FLIGHT = 2;
const MAX_DOCUMENT_IN_FLIGHT = 1;
const RATE_LIMIT_RESET_UNIX_THRESHOLD_SECONDS = 24 * 60 * 60;
const BRIGHTSPACE_FETCH_TIMEOUT_MS = 15000;

export class BrightspaceRateLimitError extends Error {
  readonly code = "rate-limited" as const;
  retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = "BrightspaceRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class BrightspaceRequestBudget {
  private readonly now: () => number;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private queue: Array<BudgetedTask<unknown>> = [];
  private nextId = 0;
  private activeMetadata = 0;
  private activeDocument = 0;
  private lastMetadataStartAt = 0;
  private lastDocumentStartAt = 0;
  private cooldownUntilByOrigin = new Map<string, number>();
  private drainScheduled = false;

  constructor(options: BrightspaceRequestBudgetOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.delay = options.delay ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = options.random ?? (() => Math.random());
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    return this.runBudgeted({
      origin: "",
      purpose: "dashboard",
      budgetClass: "metadata",
      task,
    });
  }

  async runBudgeted<T>({
    origin,
    purpose,
    budgetClass,
    task,
    signal,
  }: {
    origin: string;
    purpose: BrightspaceFetchPurpose;
    budgetClass: BrightspaceFetchBudgetClass;
    task: () => Promise<T>;
    signal?: AbortSignal;
  }): Promise<T> {
    if (signal?.aborted) throw requestAbortError();
    // A dashboard sync stops at its first 429 and keeps its previous cache,
    // so dashboard requests during the cooldown fail right away instead of
    // queueing up to fire the moment it ends. Other work waits as before.
    const cooldownUntil = this.cooldownUntilByOrigin.get(origin) ?? 0;
    if (purpose === "dashboard" && cooldownUntil > this.now()) {
      return Promise.reject(
        new BrightspaceRateLimitError(
          "Brightspace request was rate limited (429).",
          cooldownUntil - this.now(),
        ),
      );
    }
    return new Promise<T>((resolve, reject) => {
      const item: BudgetedTask<unknown> = {
        id: this.nextId++, origin, purpose, budgetClass, task, signal,
        resolve: resolve as (value: unknown) => void, reject,
      };
      const onAbort = () => {
        const index = this.queue.indexOf(item);
        if (index < 0) return;
        this.queue.splice(index, 1);
        item.removeAbortListener?.();
        reject(requestAbortError());
        this.scheduleDrain();
      };
      item.removeAbortListener = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(item);
      this.scheduleDrain();
    });
  }

  noteRateLimit(origin: string, retryAfterMs: number) {
    this.cooldownUntilByOrigin.set(
      origin,
      Math.max(this.cooldownUntilByOrigin.get(origin) ?? 0, this.now() + retryAfterMs),
    );
    this.scheduleDrain();
  }

  private scheduleDrain() {
    if (this.drainScheduled) {
      return;
    }
    this.drainScheduled = true;
    void Promise.resolve().then(() => {
      this.drainScheduled = false;
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    while (true) {
      const next = this.takeRunnableTask();
      if (!next) {
        const delayMs = this.nextRunnableDelayMs();
        if (delayMs !== null) {
          await this.delay(delayMs);
          continue;
        }
        return;
      }

      const startDelayMs = this.startDelayMs(next.budgetClass, shouldSkipPacing(next));
      if (startDelayMs > 0) {
        this.queue.push(next);
        this.queue.sort(compareBudgetedTasks);
        await this.delay(startDelayMs);
        continue;
      }

      this.markStart(next.budgetClass);
      void this.execute(next);
    }
  }

  private takeRunnableTask(): BudgetedTask<unknown> | null {
    this.queue.sort(compareBudgetedTasks);
    const now = this.now();
    for (let index = 0; index < this.queue.length; index += 1) {
      const item = this.queue[index];
      const cooldownUntil = this.cooldownUntilByOrigin.get(item.origin) ?? 0;
      if (cooldownUntil > now) {
        continue;
      }
      if (item.budgetClass === "document") {
        if (this.activeDocument >= MAX_DOCUMENT_IN_FLIGHT) {
          continue;
        }
      } else if (!shouldSkipPacing(item) && this.activeMetadata >= MAX_METADATA_IN_FLIGHT) {
        continue;
      }
      this.queue.splice(index, 1);
      return item;
    }
    return null;
  }

  private nextRunnableDelayMs(): number | null {
    if (this.queue.length === 0) {
      return null;
    }
    const now = this.now();
    const nextCooldown = Math.min(
      ...this.queue.map((item) => this.cooldownUntilByOrigin.get(item.origin) ?? now),
    );
    return Math.max(25, nextCooldown - now);
  }

  private startDelayMs(
    budgetClass: BrightspaceFetchBudgetClass,
    skipPacing: boolean,
  ): number {
    if (skipPacing) {
      return 0;
    }
    const lastStartAt = budgetClass === "document"
      ? this.lastDocumentStartAt
      : this.lastMetadataStartAt;
    if (lastStartAt === 0) {
      return 0;
    }
    const minGap = budgetClass === "document"
      ? DOCUMENT_MIN_GAP_MS
      : METADATA_MIN_GAP_MS;
    return Math.max(0, minGap - (this.now() - lastStartAt));
  }

  private markStart(budgetClass: BrightspaceFetchBudgetClass) {
    if (budgetClass === "document") {
      this.activeDocument += 1;
      this.lastDocumentStartAt = this.now() + this.jitterMs("document");
      return;
    }
    this.activeMetadata += 1;
    this.lastMetadataStartAt = this.now() + this.jitterMs("metadata");
  }

  private jitterMs(budgetClass: BrightspaceFetchBudgetClass): number {
    const jitter = budgetClass === "document" ? DOCUMENT_JITTER_MS : METADATA_JITTER_MS;
    return Math.floor(this.random() * jitter);
  }

  private async execute(task: BudgetedTask<unknown>) {
    task.removeAbortListener?.();
    try {
      if (task.signal?.aborted) throw requestAbortError();
      task.resolve(await task.task());
    } catch (error) {
      if (error instanceof BrightspaceRateLimitError) {
        this.noteRateLimit(task.origin, error.retryAfterMs);
      }
      task.reject(error);
    } finally {
      if (task.budgetClass === "document") {
        this.activeDocument -= 1;
      } else {
        this.activeMetadata -= 1;
      }
      this.scheduleDrain();
    }
  }
}

function requestAbortError(): DOMException {
  return new DOMException('Brightspace request cancelled.', 'AbortError');
}

function compareBudgetedTasks(left: BudgetedTask<unknown>, right: BudgetedTask<unknown>): number {
  const priority = priorityForPurpose(left.purpose) - priorityForPurpose(right.purpose);
  if (priority !== 0) {
    return priority;
  }
  return left.id - right.id;
}

function priorityForPurpose(purpose: BrightspaceFetchPurpose): number {
  switch (purpose) {
    case "dashboard":
      return 0;
    case "maintenance":
      return 1;
    case "indexing":
      return 2;
  }
}

function shouldSkipPacing(task: BudgetedTask<unknown>): boolean {
  return task.purpose === "dashboard" && task.budgetClass === "metadata";
}

const brightspaceRequestBudget = new BrightspaceRequestBudget();

export function isBrightspaceFetchMessage(
  message: unknown,
): message is BrightspaceFetchMessage {
  if (!message || typeof message !== "object") {
    return false;
  }

  const type = (message as { type?: unknown }).type;
  return (
    type === "BRIGHTSPACE_FETCH_JSON" ||
    type === "BRIGHTSPACE_FETCH_TEXT"
// @courseview-main:start
    ||
    type === "BRIGHTSPACE_FETCH_BINARY"
// @courseview-main:end
  );
}

export async function handleBrightspaceFetchMessage(
  message: BrightspaceFetchMessage,
  sender: chrome.runtime.MessageSender,
  options: BrightspaceFetchHandlerOptions = {},
): Promise<unknown> {
  const validated = await validateBrightspaceFetchRequest(
    message.payload,
    sender,
    options,
  );

  return runBudgetedBrightspaceFetch(
    validated.url,
    { method: validated.method, headers: validated.headers, credentials: "include", signal: options.signal },
    {
      purpose: validated.purpose, budgetClass: validated.budgetClass,
      fetchImpl: options.fetchImpl, budget: options.budget,
      consume: async (response) => {
          if (isLoginRedirect(validated.url, response)) {
            throw new BrightspaceSyncError("session-expired", SESSION_EXPIRED_MESSAGE);
          }

          if (!response.ok) {
            throw describeFailure(response);
          }

          switch (message.type) {
            case "BRIGHTSPACE_FETCH_JSON": {
              const text = await response.text();
              if (!text) {
                return null;
              }
              try {
                return JSON.parse(text) as unknown;
              } catch {
                if (looksLikeHtml(text)) {
                  // HTML where JSON was expected: Brightspace served its sign-in page.
                  throw new BrightspaceSyncError("session-expired", SESSION_EXPIRED_MESSAGE);
                }
                throw new Error(`Brightspace returned non-JSON payload for ${message.payload.path}`);
              }
            }
            case "BRIGHTSPACE_FETCH_TEXT":
              return response.text();
// @courseview-main:start
    case "BRIGHTSPACE_FETCH_BINARY": {
              const contentType = response.headers.get("content-type") || "";
              const dataBase64 = arrayBufferToBase64(await response.arrayBuffer());
              return { contentType, dataBase64 } satisfies BackgroundBinaryFetchResponse;
            }
// @courseview-main:end
          }
      },
    },
  );
}

export async function runBudgetedBrightspaceFetch<T = Response>(
  url: string,
  init: RequestInit,
  options: {
    purpose: BrightspaceFetchPurpose;
    budgetClass: BrightspaceFetchBudgetClass;
    fetchImpl?: typeof fetch;
    budget?: BrightspaceRequestBudget;
    consume?: (response: Response) => Promise<T>;
  },
): Promise<T> {
  const origin = originFromUrl(url);
  return (options.budget ?? brightspaceRequestBudget).runBudgeted({
    origin,
    purpose: options.purpose,
    budgetClass: options.budgetClass,
    signal: init.signal ?? undefined,
    task: async () => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, BRIGHTSPACE_FETCH_TIMEOUT_MS);
      const abort = () => controller.abort();
      init.signal?.addEventListener('abort', abort, { once: true });
      if (init.signal?.aborted) controller.abort();
      try {
        let response: Response;
        try {
          response = await (options.fetchImpl ?? fetch)(url, { ...init, signal: controller.signal });
        } catch (error) {
          if (init.signal?.aborted) throw requestAbortError();
          if (timedOut) throw withFailure(new Error(`Brightspace request timed out after ${BRIGHTSPACE_FETCH_TIMEOUT_MS}ms.`), 'unreachable');
          if (error instanceof Error && error.name === 'AbortError') throw error;
          throw error instanceof Error ? withFailure(error, 'unreachable') : error;
        }
        // Keep the existing timeout on response headers. Large user downloads
        // may legitimately take longer to consume their response body.
        clearTimeout(timer);
        if (init.signal?.aborted) throw requestAbortError();
        if (response.status === 429) throw new BrightspaceRateLimitError('Brightspace request was rate limited (429).', retryAfterMs(response));
        return options.consume ? await options.consume(response) : response as unknown as T;
      } finally {
        clearTimeout(timer);
        init.signal?.removeEventListener('abort', abort);
      }
    },
  });
}

export async function validateBrightspaceFetchRequest(
  payload: BackgroundFetchPayload,
  sender: chrome.runtime.MessageSender,
  options: Pick<
    BrightspaceFetchHandlerOptions,
    "allowedOrigins" | "loadAllowedOrigins" | "runtimeId"
  > = {},
): Promise<ValidatedBrightspaceFetch> {
  if (!sender.tab || typeof sender.url !== "string") {
    throw new Error("Brightspace fetches are only allowed from CourseView content scripts.");
  }

  const runtimeId = options.runtimeId ?? chrome.runtime.id;
  if (sender.id !== runtimeId) {
    throw new Error("Brightspace fetch sender is not this extension.");
  }

  const senderOrigin = originFromUrl(sender.url);
  const rawAllowedOrigins = options.allowedOrigins ??
    await (options.loadAllowedOrigins ?? loadSettingsOrigins)();
  const allowedOrigins = rawAllowedOrigins.map(normalizeOrigin).filter(Boolean);
  if (!allowedOrigins.includes(senderOrigin)) {
    throw new Error(`Brightspace fetch sender origin is not allowed: ${senderOrigin}`);
  }

  const path = normalizeBridgePath(payload?.path);
  const method = normalizeBridgeMethod(payload?.method);
  const url = new URL(path, senderOrigin);
  if (url.origin !== senderOrigin) {
    throw new Error("Brightspace fetch path must stay on the sender origin.");
  }

  return {
    url: url.toString(),
    method,
    headers: bridgeFetchHeaders(payload?.headers ?? {}),
    purpose: normalizePurpose(payload?.purpose),
    budgetClass: normalizeBudgetClass(payload?.budgetClass),
  };
}

// @courseview-main:start
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}
// @courseview-main:end

function originFromUrl(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    throw new Error("Brightspace fetch sender URL is invalid.");
  }
}

function normalizeBridgePath(path: unknown): string {
  if (typeof path !== "string") {
    throw new Error("Bridge fetch path must be a string.");
  }
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error("Bridge fetch path must be a same-origin Brightspace path.");
  }

  const lowerPath = path.toLowerCase();
  if (!lowerPath.startsWith("/d2l/") && !(MAIN_BUILD && lowerPath.startsWith("/content/"))) {
    throw new Error("Bridge fetch path is outside Brightspace.");
  }

  return path;
}

function normalizeBridgeMethod(method: unknown): "GET" | "HEAD" {
  const normalized = (typeof method === "string" ? method : "GET").toUpperCase();
  if (normalized !== "GET" && normalized !== "HEAD") {
    throw new Error(`Unsupported bridge fetch method: ${normalized}`);
  }
  return normalized;
}

function bridgeFetchHeaders(rawHeaders: Record<string, string>): Headers {
  const headers = new Headers();
  const accept = typeof rawHeaders.Accept === "string"
    ? rawHeaders.Accept
    : typeof rawHeaders.accept === "string"
      ? rawHeaders.accept
      : null;
  headers.set("Accept", accept || "application/json, text/plain, */*");
  return headers;
}

function normalizePurpose(value: unknown): BrightspaceFetchPurpose {
  if (value === "indexing" || value === "maintenance" || value === "dashboard") {
    return value;
  }
  return "dashboard";
}

function normalizeBudgetClass(value: unknown): BrightspaceFetchBudgetClass {
  return value === "document" ? "document" : "metadata";
}

function describeFailure(response: Response): Error {
  if (response.status === 429) {
    return new BrightspaceRateLimitError(
      `Brightspace request was rate limited (429).`,
      retryAfterMs(response),
    );
  }
  if (response.status === 401) {
    return new BrightspaceSyncError("session-expired", SESSION_EXPIRED_MESSAGE);
  }
  if (response.status === 403) {
    // Usually a tool that is turned off for this course (quizzes, dropbox).
    return withFailure(new Error("Brightspace denied access to this item (403)."), "forbidden");
  }
  if (response.status === 404) {
    return new Error(`Brightspace endpoint not found (404): ${response.url}`);
  }
  return new Error(`Brightspace request failed (${response.status} ${response.statusText || ""}).`);
}

function retryAfterMs(response: Response): number {
  const retryAfter = response.headers.get("Retry-After");
  if (retryAfter) {
    return parseRetryAfterHeaderValue(retryAfter);
  }

  const reset = response.headers.get("X-Rate-Limit-Reset");
  if (reset) {
    return parseRateLimitResetHeaderValue(reset);
  }

  return DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

function parseRetryAfterHeaderValue(value: string): number {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.max(1000, numeric * 1000);
  }
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) {
    return Math.max(1000, dateMs - Date.now());
  }
  return DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

function parseRateLimitResetHeaderValue(value: string): number {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) {
    // Many APIs send reset as a Unix timestamp (seconds since epoch), while
    // others send relative seconds. Treat large values as Unix seconds.
    if (numeric > RATE_LIMIT_RESET_UNIX_THRESHOLD_SECONDS) {
      return Math.max(1000, numeric * 1000 - Date.now());
    }
    return Math.max(1000, numeric * 1000);
  }
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) {
    return Math.max(1000, dateMs - Date.now());
  }
  return DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

async function loadSettingsOrigins(): Promise<string[]> {
  const { getSettings } = await import("@/lib/storage");
  return getSettingsOrigins(await getSettings());
}
