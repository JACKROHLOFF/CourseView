import { useCallback, useEffect, useRef, useState } from "react";
import { BrightspaceClient } from "@/lib/brightspace/client";
import { filterCurrentTermCourses } from "@/lib/brightspace/currentTerm";
import {
  brightspaceErrorCode,
  brightspaceFailureOf,
  isExtensionContextInvalidatedError,
  isFatalSyncError,
  retryAfterMsOf,
} from "@/lib/brightspace/errors";
import type { CourseScope, SyncOutcome, SyncStatus } from "@/lib/dashboardSync";
import { whenActivated, whenPageSettled } from "@/lib/pageLifecycle";
import { cacheDashboard, readDashboardCache } from "@/lib/storage";
import {
  beginDashboardSync,
  endDashboardSync,
  readSyncStatus,
  subscribeDashboardSync,
} from "@/lib/syncClient";
import type { Course, CourseSnapshot, DashboardData, GradeSummary } from "@/lib/types";

const client = new BrightspaceClient();
const lastDashboardByScope = new Map<string, DashboardData>();
const COURSE_CONCURRENCY = 4;
const DEFAULT_RATE_LIMIT_MS = 2 * 60 * 1000;

/** A problem that affects the whole sync, shown as a single banner. */
export type SyncNotice =
  | { kind: "session-expired" }
  | { kind: "rate-limited"; until: number };

export type BrightspaceDataOptions = {
  /** Settings → "Show old courses". Off means old terms are never fetched. */
  includeOldCourses?: boolean;
  /** False until settings have loaded, so the first sync uses the right scope. */
  ready?: boolean;
  /** Cached dashboard pre-read before React mounted, avoiding a first-frame skeleton flash. */
  initialDashboard?: DashboardData | null;
};

function isSameDashboard(
  current: DashboardData | null,
  next: DashboardData | null,
): boolean {
  if (!current || !next) {
    return false;
  }
  return current.lastSyncedAt === next.lastSyncedAt;
}

/** Caches from 2.5 have no courseScope and contain every active course. */
function cacheCovers(cached: DashboardData, courseScope: CourseScope): boolean {
  return courseScope === "current" || (cached.courseScope ?? "all") === "all";
}

export function noticeFromStatus(status: SyncStatus | null, now = Date.now()): SyncNotice | null {
  if (!status) {
    return null;
  }
  if (status.state === "session-expired") {
    return { kind: "session-expired" };
  }
  if (status.state === "rate-limited" && status.cooldownUntil && status.cooldownUntil > now) {
    return { kind: "rate-limited", until: status.cooldownUntil };
  }
  return null;
}

export function useBrightspaceData(
  enabled: boolean,
  cacheScope: string,
  options: BrightspaceDataOptions = {},
) {
  const courseScope: CourseScope = options.includeOldCourses ? "all" : "current";
  const ready = options.ready !== false;
  const initialSeed = options.initialDashboard ?? null;
  const [dashboard, setDashboard] = useState<DashboardData | null>(
    () => initialSeed ?? lastDashboardByScope.get(cacheScope) ?? null,
  );
  const [loading, setLoading] = useState(() => enabled && !initialSeed);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SyncNotice | null>(null);
  const [hydrated, setHydrated] = useState(() => Boolean(initialSeed) || lastDashboardByScope.has(cacheScope));
  const dashboardRef = useRef<DashboardData | null>(initialSeed ?? lastDashboardByScope.get(cacheScope) ?? null);
  const seededScopeRef = useRef<string | null>(initialSeed ? cacheScope : null);
  const previousScopeRef = useRef(cacheScope);
  const loadIdRef = useRef(0);
  const leadingRef = useRef(false);
  const cacheReadRef = useRef<{ scope: string; promise: Promise<DashboardData | null>; dirty: boolean } | null>(null);
  const scopeRef = useRef(cacheScope);
  scopeRef.current = cacheScope;

  useEffect(() => {
    dashboardRef.current = dashboard;
    if (dashboard) {
      lastDashboardByScope.set(cacheScope, dashboard);
    }
  }, [cacheScope, dashboard]);

  useEffect(() => {
    if (previousScopeRef.current === cacheScope) {
      return;
    }
    previousScopeRef.current = cacheScope;
    seededScopeRef.current = null;
    loadIdRef.current += 1;
    setDashboard(lastDashboardByScope.get(cacheScope) ?? null);
    setHydrated(lastDashboardByScope.has(cacheScope));
    setError(null);
    setNotice(null);
    setLoading(enabled);
  }, [cacheScope]);

  const publishFromCache = useCallback((changed = false): Promise<DashboardData | null> => {
    const current = cacheReadRef.current;
    if (current?.scope === cacheScope) {
      current.dirty ||= changed;
      return current.promise;
    }
    const pending = { scope: cacheScope, promise: Promise.resolve<DashboardData | null>(null), dirty: false };
    cacheReadRef.current = pending;
    pending.promise = (async () => {
      let cached: DashboardData | null = null;
      do {
        pending.dirty = false;
        try {
          cached = await readDashboardCache(cacheScope);
        } catch (cacheError) {
          console.warn("[CourseView] Failed to read dashboard cache", cacheError);
        }
        // A newer storage event during decryption must be read before publishing.
      } while (pending.dirty && scopeRef.current === cacheScope);
      if (scopeRef.current !== cacheScope) return cached;
      setHydrated(true);
      if (cached && !isSameDashboard(dashboardRef.current, cached)) {
        dashboardRef.current = cached;
        setDashboard(cached);
        lastDashboardByScope.set(cacheScope, cached);
      }
      return cached;
    })().finally(() => {
      if (cacheReadRef.current === pending) cacheReadRef.current = null;
    });
    return pending.promise;
  }, [cacheScope]);

  const load = useCallback(
    async (force: boolean) => {
      const loadId = loadIdRef.current + 1;
      loadIdRef.current = loadId;
      const isCurrent = () => loadIdRef.current === loadId;
      const publishDashboard = (next: DashboardData) => {
        if (!isCurrent()) {
          return;
        }
        dashboardRef.current = next;
        setDashboard(next);
        lastDashboardByScope.set(cacheScope, next);
      };

      const useSeeded = !force && seededScopeRef.current === cacheScope && dashboardRef.current !== null;
      if (useSeeded) {
        seededScopeRef.current = null;
      } else {
        setLoading((current) => current || enabled);
      }
      setError(null);

      const cached = useSeeded ? dashboardRef.current : await publishFromCache();

      if (!enabled) {
        if (isCurrent()) {
          setLoading(false);
        }
        return;
      }

      const cachedSyncedAt = cached && cacheCovers(cached, courseScope)
        ? Date.parse(cached.lastSyncedAt) || null
        : null;

      // With something to show, an automatic sync waits until Brightspace's
      // own page load is done (and, for a prerendered page, until it is
      // shown), so CourseView's requests never compete with it.
      if (!force && cached) {
        if (isCurrent()) {
          setLoading(false);
        }
        await whenPageSettled();
        if (!isCurrent()) {
          return;
        }
      } else {
        await whenActivated();
      }
      const decision = await beginDashboardSync(cacheScope, {
        force,
        courseScope,
        cachedSyncedAt,
      });

      if (decision.action === "wait") {
        // Another tab is syncing, or the cache is fresh, or Brightspace
        // asked us to slow down. Storage events deliver whatever comes next.
        if (isCurrent()) {
          setNotice(noticeFromStatus(decision.status));
          if (decision.status.state === "error" && decision.status.error && !cached) {
            setError(decision.status.error);
          }
          setLoading(decision.reason === "in-flight");
        }
        return;
      }

      leadingRef.current = true;
      if (isCurrent()) {
        setLoading(true);
      }
      let outcome: SyncOutcome;
      try {
        const courses = filterCourses(await client.getCourses(), courseScope);
        const userId = typeof client.getCurrentUserId === "function" ? await client.getCurrentUserId() : null;
        const syncStartedAt = new Date().toISOString();
        const shellDashboard = buildShellDashboard(
          courses,
          syncStartedAt,
          cached?.lastSyncedAt ?? null,
          cached,
        );
        shellDashboard.userId = userId;
        shellDashboard.courseScope = courseScope;
        // Keep the last complete dashboard visible while courses load. Publishing
        // shells and individual courses here makes cards, counts, and To Do rows
        // repeatedly appear and resize during every navigation or refresh.
        const finalDashboard = await hydrateDashboardSnapshots(
          shellDashboard,
          cached,
          force,
        );
        publishDashboard(finalDashboard);
        await cacheDashboard(cacheScope, finalDashboard).catch((cacheError) => {
          console.warn("[CourseView] Failed to write dashboard cache", cacheError);
        });
        outcome = { kind: "ok", syncedAt: Date.parse(syncStartedAt), courseScope };
        if (isCurrent()) {
          setNotice(null);
        }
      } catch (networkError) {
        if (isExtensionContextInvalidatedError(networkError)) {
          // The extension was reloaded under this page. The new content script
          // takes over after a page reload; there is no lease left to release.
          leadingRef.current = false;
          if (isCurrent()) {
            setLoading(false);
          }
          return;
        }
        const failure = outcomeForError(networkError);
        outcome = failure;
        if (isCurrent()) {
          if (failure.kind === "session-expired") {
            setNotice({ kind: "session-expired" });
          } else if (failure.kind === "rate-limited") {
            setNotice({ kind: "rate-limited", until: Date.now() + failure.retryAfterMs });
          } else if (failure.kind === "error") {
            if (brightspaceFailureOf(networkError) === "unreachable") {
              // Offline, asleep, or Brightspace is slow: nothing is wrong with
              // CourseView. Keep showing the last sync; say so only when
              // there is nothing to show.
              if (!cached) {
                setError(failure.message);
              }
            } else {
              console.warn("[CourseView] Failed to sync dashboard", networkError);
              setError(failure.message);
            }
          }
        }
      } finally {
        leadingRef.current = false;
        if (isCurrent()) {
          setLoading(false);
        }
      }
      await endDashboardSync(cacheScope, decision.leaseId, outcome);
    },
    [cacheScope, courseScope, enabled, publishFromCache],
  );

  useEffect(() => {
    if (ready) {
      void load(false);
    }
  }, [load, ready]);

  // Pick up syncs finished by other tabs, and share one status banner.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    void readSyncStatus(cacheScope).then((status) => {
      if (active && !leadingRef.current) {
        setNotice(noticeFromStatus(status));
      }
    });
    const unsubscribe = subscribeDashboardSync(cacheScope, {
      onCacheChanged: () => {
        if (!leadingRef.current) {
          void publishFromCache(true);
        }
      },
      onStatusChanged: (status) => {
        if (!active || leadingRef.current) {
          return;
        }
        setNotice(noticeFromStatus(status));
        if (status && status.state !== "syncing") {
          setLoading(false);
          setError(status.state === "error" ? status.error : null);
          // Make sure the latest cache is shown even if a cache event was
          // skipped while this tab was leading.
          if (!status.lastSyncedAt || Date.parse(dashboardRef.current?.lastSyncedAt ?? '') !== status.lastSyncedAt) {
            void publishFromCache();
          }
        }
        // Another tab synced current courses only, but this tab shows old
        // ones too: ask for the wider sync once that tab is done.
        if (
          ready &&
          status?.state === "idle" &&
          dashboardRef.current &&
          !cacheCovers(dashboardRef.current, courseScope)
        ) {
          void load(false);
        }
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [cacheScope, courseScope, enabled, load, publishFromCache, ready]);

  // "Next sync 2:14 PM": ask again when the 429 cooldown ends. Every open
  // tab may ask; the worker still lets only one of them sync.
  const cooldownUntil = notice?.kind === "rate-limited" ? notice.until : null;
  useEffect(() => {
    if (!enabled || !ready || cooldownUntil === null) {
      return;
    }
    const timer = setTimeout(() => {
      setNotice(null);
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void load(false);
      }
    }, Math.max(1000, cooldownUntil - Date.now() + 1000));
    return () => clearTimeout(timer);
  }, [cooldownUntil, enabled, load, ready]);

  // Coming back to a tab asks for a sync; the worker's floor decides.
  useEffect(() => {
    if (!enabled || typeof document === "undefined") {
      return;
    }
    const onVisibility = () => {
      if (ready && document.visibilityState === "visible" && !leadingRef.current) {
        void load(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [enabled, load, ready]);

  return {
    dashboard,
    loading,
    hydrated,
    error,
    notice,
    reload: () => load(true),
  };
}

function filterCourses(courses: Course[], courseScope: CourseScope): Course[] {
  return courseScope === "all" ? courses : filterCurrentTermCourses(courses);
}

function outcomeForError(error: unknown): Exclude<SyncOutcome, { kind: "ok" }> {
  const code = brightspaceErrorCode(error);
  if (code === "session-expired") {
    return { kind: "session-expired" };
  }
  if (code === "rate-limited") {
    return { kind: "rate-limited", retryAfterMs: retryAfterMsOf(error) ?? DEFAULT_RATE_LIMIT_MS };
  }
  if (brightspaceFailureOf(error) === "unreachable") {
    return { kind: "error", message: UNREACHABLE_MESSAGE };
  }
  return {
    kind: "error",
    message: error instanceof Error ? error.message : String(error),
  };
}

export const UNREACHABLE_MESSAGE =
  "Couldn't reach Brightspace. Check your connection, then refresh.";

export function buildShellDashboard(
  courses: Course[],
  lastSyncedAt: string,
  previousSyncedAt: string | null,
  previous: DashboardData | null = null,
): DashboardData {
  const previousById = snapshotsById(previous);
  return {
    courses,
    // Keep showing the cached course while it refreshes.
    snapshots: courses.map((course) => {
      const cached = previousById.get(course.id);
      return cached ? { ...cached, course } : buildShellSnapshot(course);
    }),
    lastSyncedAt,
    previousSyncedAt,
  };
}

function snapshotsById(dashboard: DashboardData | null): Map<string, CourseSnapshot> {
  return new Map((dashboard?.snapshots ?? []).map((snapshot) => [snapshot.course.id, snapshot]));
}

function buildShellSnapshot(course: Course): CourseSnapshot {
  return {
    course,
    assignments: [],
    quizzes: [],
    announcements: [],
    grades: [],
    gradeCategories: [],
    gradeSummary: emptyGradeSummary(),
    content: [],
  };
}

async function hydrateDashboardSnapshots(
  initial: DashboardData,
  previous: DashboardData | null,
  force: boolean,
): Promise<DashboardData> {
  const previousById = snapshotsById(previous);
  let snapshots = [...initial.snapshots];
  let cursor = 0;
  let stopped = false;

  async function worker() {
    while (!stopped) {
      const index = cursor++;
      if (index >= initial.courses.length) {
        return;
      }
      const course = initial.courses[index];
      try {
        const snapshot = await hydrateCourseSnapshot(course, previousById.get(course.id) ?? null, force);
        snapshots = replaceSnapshotAt(snapshots, index, snapshot);
      } catch (error) {
        // Session expired or rate limited: stop starting new courses.
        stopped = true;
        throw error;
      }
    }
  }

  await Promise.all(
    new Array(Math.min(COURSE_CONCURRENCY, initial.courses.length))
      .fill(0)
      .map(() => worker()),
  );

  return {
    ...initial,
    snapshots,
  };
}

async function hydrateCourseSnapshot(
  course: Course,
  previous: CourseSnapshot | null,
  force: boolean,
): Promise<CourseSnapshot> {
  try {
    return {
      course,
      ...(await client.getCourseSnapshot(course.id, course.name, {
        previous: force ? null : previous,
      })),
    };
  } catch (error) {
    if (isFatalSyncError(error)) {
      throw error;
    }
    // A slow or unreachable Brightspace, or a tool turned off for this
    // course, is expected; only something unexplained is worth a warning.
    if (!brightspaceFailureOf(error)) {
      console.warn("CourseView: failed to load course snapshot", course.id, error);
    }
    // Keep the last good copy rather than replacing it with an empty shell.
    return previous ? { ...previous, course } : buildShellSnapshot(course);
  }
}

function replaceSnapshotAt(
  snapshots: CourseSnapshot[],
  index: number,
  snapshot: CourseSnapshot,
): CourseSnapshot[] {
  const next = [...snapshots];
  next[index] = snapshot;
  return next;
}

function emptyGradeSummary(): GradeSummary {
  return {
    preferred: null,
    lmsCurrentGrade: null,
    localCalculatedGrade: null,
    officialFinalCalculatedGrade: null,
    warning: null,
  };
}
