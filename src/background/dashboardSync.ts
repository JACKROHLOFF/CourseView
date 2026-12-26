import { normalizeOrigin } from "@/lib/config";
import {
  DASHBOARD_SYNC_BEGIN,
  DASHBOARD_SYNC_END,
  decideSync,
  finishSync,
  normalizeSyncScopeState,
  releaseTab,
  statusFor,
  syncStateKey,
  syncStatusKey,
  type SyncBeginRequest,
  type SyncDecision,
  type SyncEndRequest,
  type SyncOutcome,
  type SyncScopeState,
} from "@/lib/dashboardSync";

/**
 * Service-worker owner of dashboard sync leases. All reads and writes of the
 * lease state go through one promise chain, so two tabs asking at the same
 * moment can never both be told to sync.
 */

type SyncStore = {
  read(scope: string): Promise<SyncScopeState>;
  write(scope: string, state: SyncScopeState): Promise<void>;
  readAll(): Promise<Array<[string, SyncScopeState]>>;
  publishStatus(scope: string, state: SyncScopeState, now: number): Promise<void>;
};

const chromeSyncStore: SyncStore = {
  async read(scope) {
    const key = syncStateKey(scope);
    const stored = await chrome.storage.session.get(key);
    return normalizeSyncScopeState(stored[key]);
  },
  async write(scope, state) {
    await chrome.storage.session.set({ [syncStateKey(scope)]: state });
  },
  async readAll() {
    const stored = await chrome.storage.session.get(null);
    const prefix = syncStateKey("");
    return Object.entries(stored)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), normalizeSyncScopeState(value)]);
  },
  async publishStatus(scope, state, now) {
    // Content scripts cannot read storage.session, so the public status
    // (timestamps and a state name, never course data) goes to local.
    await chrome.storage.local.set({ [syncStatusKey(scope)]: statusFor(state, now) });
  },
};

export type DashboardSyncCoordinatorOptions = {
  store?: SyncStore;
  now?: () => number;
  newLeaseId?: () => string;
};

export class DashboardSyncCoordinator {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly store: SyncStore;
  private readonly now: () => number;
  private readonly newLeaseId: () => string;

  constructor(options: DashboardSyncCoordinatorOptions = {}) {
    this.store = options.store ?? chromeSyncStore;
    this.now = options.now ?? (() => Date.now());
    this.newLeaseId = options.newLeaseId ?? (() => crypto.randomUUID());
  }

  begin(
    scope: string,
    request: Pick<SyncBeginRequest, "force" | "cachedSyncedAt" | "pageId">,
    tabId: number,
  ) {
    return this.serialize(async (): Promise<SyncDecision> => {
      const now = this.now();
      const previous = await this.store.read(scope);
      const { decision, next } = decideSync(
        previous,
        request,
        tabId,
        now,
        this.newLeaseId,
      );
      // A follower asking about an unchanged fresh cache is not a new event.
      // Publishing it wakes every open tab and used to decrypt the cache again.
      if (JSON.stringify(previous) !== JSON.stringify(next)) {
        await this.store.write(scope, next);
        await this.store.publishStatus(scope, next, now);
      }
      return decision;
    });
  }

  end(scope: string, leaseId: string, outcome: SyncOutcome) {
    return this.serialize(async () => {
      const now = this.now();
      const previous = await this.store.read(scope);
      const next = finishSync(previous, leaseId, outcome, now);
      if (JSON.stringify(previous) !== JSON.stringify(next)) {
        await this.store.write(scope, next);
        await this.store.publishStatus(scope, next, now);
      }
    });
  }

  releaseTab(tabId: number) {
    return this.serialize(async () => {
      const now = this.now();
      for (const [scope, state] of await this.store.readAll()) {
        const next = releaseTab(state, tabId);
        if (next !== state) {
          await this.store.write(scope, next);
          await this.store.publishStatus(scope, next, now);
        }
      }
    });
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.catch(() => undefined);
    return run;
  }
}

export function isDashboardSyncMessage(
  message: unknown,
): message is SyncBeginRequest | SyncEndRequest {
  const type = (message as { type?: unknown } | null)?.type;
  return type === DASHBOARD_SYNC_BEGIN || type === DASHBOARD_SYNC_END;
}

/**
 * Only a CourseView content script on an allowed Brightspace origin may
 * take a lease, and only for its own origin.
 */
export function validateSyncSender(
  message: SyncBeginRequest | SyncEndRequest,
  sender: chrome.runtime.MessageSender,
  allowedOrigins: string[],
  runtimeId: string = chrome.runtime.id,
): { scope: string; tabId: number } {
  if (sender.id !== runtimeId || typeof sender.tab?.id !== "number" || typeof sender.url !== "string") {
    throw new Error("Dashboard sync requests are only allowed from CourseView content scripts.");
  }
  let origin: string;
  try {
    origin = new URL(sender.url).origin;
  } catch {
    throw new Error("Dashboard sync sender URL is invalid.");
  }
  const allowed = allowedOrigins.map(normalizeOrigin).filter(Boolean);
  if (!allowed.includes(origin) || normalizeOrigin(message.scope) !== origin) {
    throw new Error("Dashboard sync scope must be the sender's Brightspace origin.");
  }
  return { scope: origin, tabId: sender.tab.id };
}

export function normalizeSyncOutcome(value: unknown): SyncOutcome {
  const raw = (value ?? {}) as Partial<Record<string, unknown>>;
  switch (raw.kind) {
    case "ok":
      return {
        kind: "ok",
        syncedAt: typeof raw.syncedAt === "number" ? raw.syncedAt : Date.now(),
        courseScope: raw.courseScope === "all" ? "all" : "current",
      };
    case "rate-limited":
      return {
        kind: "rate-limited",
        retryAfterMs: typeof raw.retryAfterMs === "number" ? raw.retryAfterMs : 2 * 60 * 1000,
      };
    case "session-expired":
      return { kind: "session-expired" };
    default:
      return {
        kind: "error",
        message: typeof raw.message === "string" ? raw.message.slice(0, 300) : "Sync failed.",
      };
  }
}
