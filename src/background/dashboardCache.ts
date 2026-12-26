import type { CourseSnapshot, DashboardData } from "@/lib/types";
import { DASHBOARD_CACHE_TTL_MS } from "@/lib/storage";
import { decryptWithSessionKey, encryptWithSessionKey, ensureSessionCacheKey, sessionCacheGeneration } from "@/lib/sessionCacheKey";

type Envelope = { data: { v: 1; alg: "AES-GCM"; cipherTextB64: string; ivB64: string; encryptedAt: string }; expiresAt: number; revision?: string; keyId?: string };
type ChunkKind = "snapshot" | "content";
type Manifest = { format: "courseview-dashboard-v3"; scope: string; header: Omit<DashboardData, "snapshots">; snapshots: Array<{ snapshot: string; content: string }> };
type Store = {
  get: (keys: string | string[] | null) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string[]) => Promise<void>;
  keys?: () => Promise<string[]>;
};
type Options = { store?: Store; now?: () => number; generation?: () => Promise<string | null>; ensureKey?: () => Promise<boolean>; encrypt?: typeof encryptWithSessionKey; decrypt?: typeof decryptWithSessionKey };
type ReadLease = { origin: string; opening: boolean; keys: string[]; released: boolean };

const isEnvelope = (value: unknown): value is Envelope => {
  const item = value as Envelope | undefined;
  return !!item && typeof item.expiresAt === "number" && Number.isFinite(item.expiresAt) && item.data?.v === 1 && item.data.alg === "AES-GCM" && typeof item.data.cipherTextB64 === "string" && typeof item.data.ivB64 === "string";
};
const validDashboard = (value: unknown): value is DashboardData => {
  const item = value as DashboardData | undefined;
  return !!item && Array.isArray(item.courses) && Array.isArray(item.snapshots) && typeof item.lastSyncedAt === "string";
};
const sameEnvelope = (a: unknown, b: Envelope): boolean => isEnvelope(a) && a.data.cipherTextB64 === b.data.cipherTextB64 && a.data.ivB64 === b.data.ivB64 && a.revision === b.revision;
const rootKey = (origin: string) => `cache:dashboard:${origin}`;
const chunkPrefix = (origin: string) => `cache:dashboard-chunk:${origin}:`;
const encoder = new TextEncoder();

/** Immutable encrypted chunks, followed by one encrypted manifest commit. */
export class DashboardCache {
  private readonly store: Store;
  private readonly now: () => number;
  private readonly generation: NonNullable<Options["generation"]>;
  private readonly ensureKey: NonNullable<Options["ensureKey"]>;
  private readonly encrypt: typeof encryptWithSessionKey;
  private readonly decrypt: typeof decryptWithSessionKey;
  private readonly reads = new Map<string, Promise<DashboardData | null>>();
  private readonly writes = new Map<string, Promise<void>>();
  private readonly openingReaders = new Map<string, number>();
  private readonly pins = new Map<string, number>();
  private readonly gcPending = new Set<string>();
  private readonly invalidChunks = new Set<string>();
  private hmacKey: { generation: string; promise: Promise<CryptoKey> } | null = null;

  constructor(options: Options = {}) {
    this.store = options.store ?? {
      get: keys => chrome.storage.local.get(keys), set: items => chrome.storage.local.set(items),
      remove: keys => chrome.storage.local.remove(keys),
      keys: () => typeof chrome.storage.local.getKeys === "function"
        ? chrome.storage.local.getKeys() : chrome.storage.local.get(null).then(Object.keys),
    };
    this.now = options.now ?? Date.now;
    this.generation = options.generation ?? sessionCacheGeneration;
    this.ensureKey = options.ensureKey ?? ensureSessionCacheKey;
    this.encrypt = options.encrypt ?? encryptWithSessionKey;
    this.decrypt = options.decrypt ?? decryptWithSessionKey;
  }

  async read(origin: string, expectedUserId?: string): Promise<DashboardData | null> {
    let lease: ReadLease | null = { origin, opening: true, keys: [], released: false };
    this.openingReaders.set(origin, (this.openingReaders.get(origin) ?? 0) + 1);
    try {
      const [stored, generation] = await Promise.all([this.store.get(rootKey(origin)), this.generation()]);
      const envelope = stored[rootKey(origin)];
      if (!generation || !isEnvelope(envelope) || envelope.expiresAt <= this.now()) return null;
      const identity = JSON.stringify([origin, expectedUserId, generation, envelope.revision ?? envelope.data.cipherTextB64]);
      let pending = this.reads.get(identity);
      if (!pending) {
        const active = lease;
        lease = null;
        pending = this.decode(envelope, origin, expectedUserId, generation, active).finally(() => {
          this.reads.delete(identity); this.release(active);
        });
        this.reads.set(identity, pending);
      }
      // A coalesced caller needs no extra opening pin; the decoder owns one.
      if (lease) { this.release(lease); lease = null; }
      return await pending;
    } finally { if (lease) this.release(lease); }
  }

  write(origin: string, data: DashboardData): Promise<void> {
    if (!validDashboard(data)) return Promise.reject(new Error("Invalid dashboard cache data."));
    return this.serialize(origin, () => this.encode(origin, data));
  }

  private serialize(origin: string, operation: () => Promise<void>): Promise<void> {
    const prior = this.writes.get(origin) ?? Promise.resolve();
    const pending = prior.catch(() => undefined).then(operation).finally(() => {
      if (this.writes.get(origin) === pending) this.writes.delete(origin);
    });
    this.writes.set(origin, pending);
    return pending;
  }

  /** The index key is derived from the session secret and never stored locally. */
  private async sign(generation: string, text: string): Promise<string> {
    if (this.hmacKey?.generation !== generation) {
      const promise = crypto.subtle.importKey("raw", encoder.encode(generation), "HKDF", false, ["deriveKey"]).then(material =>
        crypto.subtle.deriveKey({
          name: "HKDF", hash: "SHA-256", salt: encoder.encode("courseview-dashboard-cache"), info: encoder.encode("chunk-identities-v1"),
        }, material, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]));
      this.hmacKey = { generation, promise };
    }
    const key = await this.hmacKey.promise;
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(text));
    return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  }

  private scope(origin: string, userId: string | null | undefined, generation: string): Promise<string> {
    return this.sign(generation, JSON.stringify(["scope", origin, userId ?? null]));
  }

  private async chunkKey(origin: string, userId: string | null | undefined, scope: string, kind: ChunkKind, text: string, generation: string): Promise<string> {
    const id = await this.sign(generation, `${JSON.stringify(["chunk", origin, userId ?? null, kind])}\n${text}`);
    return `${chunkPrefix(origin)}${scope}:${kind}:${id}`;
  }

  private async manifestKeys(value: unknown, origin: string, generation: string): Promise<Map<string, ChunkKind> | null> {
    const manifest = value as Manifest;
    if (manifest?.format !== "courseview-dashboard-v3" || !Array.isArray(manifest.snapshots) || !manifest.header ||
      !Array.isArray(manifest.header.courses) || typeof manifest.header.lastSyncedAt !== "string") return null;
    const scope = await this.scope(origin, manifest.header.userId, generation);
    if (manifest.scope !== scope) return null;
    const keys = new Map<string, ChunkKind>();
    for (const ref of manifest.snapshots) {
      if (!ref || typeof ref !== "object") return null;
      for (const kind of ["snapshot", "content"] as const) {
        const key = ref[kind];
        const prefix = `${chunkPrefix(origin)}${scope}:${kind}:`;
        if (typeof key !== "string" || !key.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(key.slice(prefix.length))) return null;
        keys.set(key, kind);
      }
    }
    return keys;
  }

  private async decode(envelope: Envelope, origin: string, expectedUserId: string | undefined, generation: string, lease: ReadLease): Promise<DashboardData | null> {
    try {
      const value = JSON.parse(await this.decrypt(envelope.data.cipherTextB64, envelope.data.ivB64));
      let dashboard: DashboardData;
      if (validDashboard(value)) dashboard = value; // Previous whole-dashboard encrypted caches remain readable.
      else {
        const keys = await this.manifestKeys(value, origin, generation);
        const manifest = value as Manifest;
        if (!keys || (expectedUserId && manifest.header.userId !== expectedUserId)) return null;
        this.pin(lease, [...keys.keys()]);
        const stored = keys.size ? await this.store.get([...keys.keys()]) : {};
        const decoded = new Map<string, unknown>();
        const entries = [...keys];
        let cursor = 0, failed = false;
        // Keep the read pinned until every outstanding decryption has settled.
        await Promise.all(Array.from({ length: Math.min(4, entries.length) }, async () => {
          while (!failed && cursor < entries.length) {
            const [key, kind] = entries[cursor++], chunk = stored[key];
            try {
              if (!isEnvelope(chunk) || chunk.expiresAt < envelope.expiresAt) throw new Error("Incomplete dashboard cache.");
              const text = await this.decrypt(chunk.data.cipherTextB64, chunk.data.ivB64);
              if (key !== await this.chunkKey(origin, manifest.header.userId, manifest.scope, kind, text, generation)) throw new Error("Dashboard chunk identity mismatch.");
              decoded.set(key, JSON.parse(text));
            } catch {
              failed = true;
              await this.invalidate(origin, key, chunk, generation);
            }
          }
        }));
        if (failed) return null;
        const snapshots = manifest.snapshots.map(ref => {
          const snapshot = decoded.get(ref.snapshot) as Omit<CourseSnapshot, "content">;
          const content = decoded.get(ref.content) as CourseSnapshot["content"];
          if (!snapshot?.course || !Array.isArray(content)) throw new Error("Invalid dashboard chunk.");
          return { ...snapshot, content };
        });
        dashboard = { ...manifest.header, snapshots };
      }
      if ((expectedUserId && dashboard.userId !== expectedUserId) || generation !== await this.generation()) return null;
      return dashboard;
    } catch { return null; }
  }

  private async invalidate(origin: string, key: string, broken: unknown, generation: string): Promise<void> {
    // Remember failures even if storage removal fails, so the next sync repairs
    // the chunk instead of perpetually reusing an envelope-shaped corrupt value.
    if (generation !== await this.generation()) return;
    this.invalidChunks.add(key);
    await this.serialize(origin, async () => {
      if (generation !== await this.generation()) return;
      const current = (await this.store.get(key))[key];
      if (isEnvelope(broken) ? sameEnvelope(current, broken) : current === broken) {
        await this.store.remove([key]);
      }
    }).catch(() => undefined);
  }

  private async encode(origin: string, data: DashboardData): Promise<void> {
    if (!await this.ensureKey()) throw new Error("Cache key is unavailable.");
    const generation = await this.generation();
    if (!generation) throw new Error("Cache key is unavailable.");
    // Free prior sessions and failed-write orphans before asking for more quota.
    const latestSyncedAt = await this.collect(origin, generation, undefined, data.userId).catch(() => null);
    const incomingSyncedAt = Date.parse(data.lastSyncedAt);
    if (latestSyncedAt !== null && Number.isFinite(incomingSyncedAt) && incomingSyncedAt < latestSyncedAt) return;
    const expiresAt = this.now() + DASHBOARD_CACHE_TTL_MS;
    const chunks = new Map<string, string>();
    const refs: Manifest["snapshots"] = [];
    const scope = await this.scope(origin, data.userId, generation);
    for (const snapshot of data.snapshots) {
      const { content, ...rest } = snapshot;
      if (!snapshot.course || !Array.isArray(content)) throw new Error("Invalid dashboard snapshot.");
      const keys: string[] = [];
      for (const [kind, part] of [["snapshot", rest], ["content", content]] as const) {
        const text = JSON.stringify(part);
        const key = await this.chunkKey(origin, data.userId, scope, kind, text, generation);
        chunks.set(key, text); keys.push(key);
      }
      refs.push({ snapshot: keys[0], content: keys[1] });
    }
    const existing = chunks.size ? await this.store.get([...chunks.keys()]) : {};
    const updates: Record<string, Envelope> = {};
    for (const [key, text] of chunks) {
      const old = existing[key];
      if (isEnvelope(old) && !this.invalidChunks.has(key)) {
        if (old.expiresAt < expiresAt) updates[key] = { ...old, expiresAt: expiresAt + DASHBOARD_CACHE_TTL_MS };
      } else updates[key] = await this.envelope(text, expiresAt + DASHBOARD_CACHE_TTL_MS);
    }
    const { snapshots: _snapshots, ...header } = data;
    const manifest: Manifest = { format: "courseview-dashboard-v3", scope, header, snapshots: refs };
    const envelope = await this.envelope(JSON.stringify(manifest), expiresAt);
    envelope.revision = crypto.randomUUID();
    // Public, opaque identifier only; never persist the generation secret
    // used to derive the HMAC key. This lets GC prove a prior session is old.
    envelope.keyId = await this.sign(generation, JSON.stringify(["key-id", origin]));
    try {
      if (generation !== await this.generation()) throw new Error("Cache key changed during sync.");
      if (Object.keys(updates).length) await this.store.set(updates);
      for (const key of Object.keys(updates)) this.invalidChunks.delete(key);
      if (generation !== await this.generation()) throw new Error("Cache key changed during sync.");
      // Commit last: a failed chunk or manifest write keeps the previous root.
      await this.store.set({ [rootKey(origin)]: envelope });
      if (generation !== await this.generation()) throw new Error("Cache key changed during sync.");
      await this.collect(origin, generation, { envelope, keys: new Set(chunks.keys()) }).catch(() => undefined);
    } catch (error) {
      await this.collect(origin, generation).catch(() => undefined);
      throw error;
    }
  }

  private pin(lease: ReadLease, keys: string[]): void {
    lease.keys = keys;
    for (const key of keys) this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
    this.closeOpening(lease);
  }

  private closeOpening(lease: ReadLease): void {
    if (!lease.opening) return;
    lease.opening = false;
    const count = (this.openingReaders.get(lease.origin) ?? 1) - 1;
    if (count) this.openingReaders.set(lease.origin, count); else this.openingReaders.delete(lease.origin);
  }

  private release(lease: ReadLease): void {
    if (lease.released) return;
    lease.released = true;
    this.closeOpening(lease);
    for (const key of lease.keys) {
      const count = (this.pins.get(key) ?? 1) - 1;
      if (count) this.pins.set(key, count); else this.pins.delete(key);
    }
    if (this.gcPending.has(lease.origin) && !this.openingReaders.has(lease.origin)) {
      void this.serialize(lease.origin, async () => { await this.collect(lease.origin); }).catch(() => undefined);
    }
  }

  /** Runs on the same per-origin chain as writes; pins preserve only actual readers' old chunks. */
  private async collect(origin: string, expectedGeneration?: string, known?: { envelope: Envelope; keys: Set<string> }, guardUserId?: string | null): Promise<number | null> {
    const generation = expectedGeneration ?? await this.generation();
    if (!generation || generation !== await this.generation()) return null;
    const stored = await this.store.get(rootKey(origin));
    const envelope = stored[rootKey(origin)];
    let keep = new Set<string>();
    let syncedAt: number | null = null;
    if (isEnvelope(envelope) && envelope.expiresAt > this.now()) {
      if (known && sameEnvelope(envelope, known.envelope)) keep = known.keys;
      else if (!envelope.keyId || envelope.keyId === await this.sign(generation, JSON.stringify(["key-id", origin]))) {
        try {
          const value = JSON.parse(await this.decrypt(envelope.data.cipherTextB64, envelope.data.ivB64));
          const keys = await this.manifestKeys(value, origin, generation);
          keep = new Set(keys?.keys() ?? []);
          const time = Date.parse(validDashboard(value) ? value.lastSyncedAt : keys ? (value as Manifest).header.lastSyncedAt : "");
          const account = validDashboard(value) ? value.userId : keys ? (value as Manifest).header.userId : null;
          if (Number.isFinite(time) && (account ?? null) === (guardUserId ?? null)) syncedAt = time;
        } catch {
          // A temporary decryption failure does not prove the last committed
          // cache is obsolete. Preserve it unless the opaque key id differs.
          return null;
        }
      }
    }
    const keys = this.store.keys ? await this.store.keys() : Object.keys(await this.store.get(null));
    // Readers may have started while the manifest was being inspected.
    if (this.openingReaders.has(origin)) { this.gcPending.add(origin); return syncedAt; }
    if (generation !== await this.generation()) return null;
    const orphaned = keys.filter(key => key.startsWith(chunkPrefix(origin)) && !keep.has(key));
    const removable = orphaned.filter(key => !this.pins.has(key));
    if (orphaned.length !== removable.length) this.gcPending.add(origin); else this.gcPending.delete(origin);
    if (removable.length) {
      await this.store.remove(removable);
      for (const key of removable) this.invalidChunks.delete(key);
    }
    for (const key of this.invalidChunks) {
      if (key.startsWith(chunkPrefix(origin)) && !keep.has(key) && !this.pins.has(key)) this.invalidChunks.delete(key);
    }
    return syncedAt;
  }

  private async envelope(text: string, expiresAt: number): Promise<Envelope> {
    return { data: { v: 1, alg: "AES-GCM", ...await this.encrypt(text), encryptedAt: new Date(this.now()).toISOString() }, expiresAt };
  }
}
