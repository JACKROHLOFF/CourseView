import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { BridgeContext } from "@/lib/bridge";
import { filterCurrentTermSnapshots } from "@/lib/brightspace/currentTerm";
import { parseBrightspaceRoute } from "@/lib/brightspaceRoutes";
import type { ExtensionSettings } from "@/lib/config";
import type { SyncNotice } from "@/lib/hooks/useBrightspaceData";
import { schedulePaint } from "@/lib/pageLifecycle";
import type { CoursePreferences } from "@/lib/storage";
import type { CourseSnapshot, DashboardData } from "@/lib/types";
import {
  applyHiddenPreferences,
  isCourseHidden,
  orderCourseSnapshots,
} from "../shared/preferences";
import { registerAppearanceHost, unregisterAppearanceHost } from "../../appearance";
import { Banner, SyncNoticeBanner } from "../shared/ui";
import { NativeContextStrip } from "./NativeContextStrip";
import { NativeDashboard } from "./NativeDashboard";
import { usePanelSpace } from "./panelSpace";

export function NativeEnhancements({
  dashboard,
  error,
  notice,
  loading,
  nativeStyles,
  origin,
  pageContext,
  preferences,
  rawPreferences,
  settings,
  reload,
  setNickname,
  setOrder,
  setCourseHidden,
  setAssignmentHidden,
  setContentHidden,
}: {
  dashboard: DashboardData | null;
  error: string | null;
  notice: SyncNotice | null;
  loading: boolean;
  nativeStyles: string;
  origin: string;
  pageContext: BridgeContext;
  preferences: CoursePreferences;
  rawPreferences: CoursePreferences;
  settings: ExtensionSettings;
  reload: () => Promise<void>;
  setNickname: (courseId: string, nickname: string) => void;
  setOrder: (order: string[]) => void;
  setCourseHidden: (courseId: string, hidden: boolean) => void;
  setAssignmentHidden: (courseId: string, assignmentId: string, hidden: boolean) => void;
  setContentHidden: (courseId: string, contentId: string, hidden: boolean) => void;
}) {
  const [mount, setMount] = useState<HTMLElement | null>(null);
  const [routeKey, setRouteKey] = useState(() => window.location.href);
  usePanelSpace(mount, loading);

  useEffect(() => {
    if (!pageContext.looksLikeBrightspace) {
      return undefined;
    }

    let cancelScheduled: (() => void) | null = null;
    let ownedHost: HTMLElement | null = null;
    // While the page's main column is missing, watch the whole body for it.
    // Once the panel sits in a real container, shallow observers on the
    // container and every ancestor up to <html> are enough: replacing any of
    // them detaches the panel, and each one is a childList change we see.
    const deep = new MutationObserver(() => syncMount());
    const shallow = new MutationObserver(() => syncMount());
    let watching: "deep" | "shallow" | null = null;
    let watchedParent: HTMLElement | null = null;

    const watch = (parent: HTMLElement | null) => {
      const settled = Boolean(parent && parent !== document.body);
      if (settled && watching === "shallow" && watchedParent === parent) {
        return;
      }
      if (!settled && watching === "deep") {
        return;
      }
      deep.disconnect();
      shallow.disconnect();
      watchedParent = parent;
      if (settled && parent) {
        watching = "shallow";
        for (let node: HTMLElement | null = parent; node; node = node.parentElement) {
          shallow.observe(node, { childList: true });
        }
      } else {
        watching = "deep";
        deep.observe(document.body, { childList: true, subtree: true });
      }
    };

    // Safety net for what the observers cannot see (a better container
    // appearing deeper in the page late in load, a missed navigation). No
    // polling: a few checks while the page is still settling, then only on
    // load and when the tab comes back to the front.
    const check = () => {
      const host = document.getElementById("courseview-native-root");
      if (!host?.isConnected || host.parentElement !== findNativeInsertionParent()) {
        syncMount();
      }
    };
    const settleChecks = [600, 1800, 4500].map((delay) => window.setTimeout(check, delay));
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        check();
      }
    };
    window.addEventListener("load", check);
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("prerenderingchange", check);

    function mountNow() {
      cancelScheduled = null;
      const nextMount = ensureNativeMount(nativeStyles);
      const host = document.getElementById("courseview-native-root");
      if (ownedHost && ownedHost !== host) unregisterAppearanceHost(ownedHost);
      ownedHost = host;
      watch(nextMount && host?.isConnected ? host.parentElement : null);
      setMount(nextMount);
      setRouteKey(window.location.href);
    }

    function syncMount() {
      if (cancelScheduled) return;
      // Chrome pauses requestAnimationFrame during prerendering; schedulePaint
      // falls back to a short timer so the panel mounts before activation.
      cancelScheduled = schedulePaint(document, mountNow);
    }

    // Mount immediately on startup instead of waiting for an animation frame,
    // so both normal pages and prerendered pages have the panel ready at once.
    mountNow();

    // Brightspace's in-page navigations (pushState) fire no popstate.
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    window.addEventListener("hashchange", syncMount);
    window.addEventListener("popstate", syncMount);
    window.addEventListener("pageshow", syncMount);
    navigation?.addEventListener("navigatesuccess", syncMount);

    return () => {
      cancelScheduled?.();
      cancelScheduled = null;
      settleChecks.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("load", check);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("prerenderingchange", check);
      deep.disconnect();
      shallow.disconnect();
      window.removeEventListener("hashchange", syncMount);
      window.removeEventListener("popstate", syncMount);
      window.removeEventListener("pageshow", syncMount);
      navigation?.removeEventListener("navigatesuccess", syncMount);
      if (ownedHost) unregisterAppearanceHost(ownedHost);
    };
  }, [nativeStyles, pageContext.looksLikeBrightspace]);

  if (!pageContext.looksLikeBrightspace || !mount) {
    return null;
  }

  return createPortal(
    <NativePanel
      // A hash change is the same page: keep the panel's open state.
      key={routeKey.split("#")[0]}
      dashboard={dashboard}
      error={error}
      notice={notice}
      loading={loading}
      origin={origin}
      preferences={preferences}
      rawPreferences={rawPreferences}
      settings={settings}
      routeHref={routeKey}
      reload={reload}
      setNickname={setNickname}
      setOrder={setOrder}
      setCourseHidden={setCourseHidden}
      setAssignmentHidden={setAssignmentHidden}
      setContentHidden={setContentHidden}
    />,
    mount,
  );
}

export function NativePanel({
  dashboard,
  error,
  notice,
  loading,
  origin,
  preferences,
  rawPreferences,
  settings,
  routeHref,
  reload,
  setNickname,
  setOrder,
  setCourseHidden,
  setAssignmentHidden,
  setContentHidden,
}: {
  dashboard: DashboardData | null;
  error: string | null;
  notice: SyncNotice | null;
  loading: boolean;
  origin: string;
  preferences: CoursePreferences;
  rawPreferences: CoursePreferences;
  settings: ExtensionSettings;
  routeHref: string;
  reload: () => Promise<void>;
  setNickname: (courseId: string, nickname: string) => void;
  setOrder: (order: string[]) => void;
  setCourseHidden: (courseId: string, hidden: boolean) => void;
  setAssignmentHidden: (courseId: string, assignmentId: string, hidden: boolean) => void;
  setContentHidden: (courseId: string, contentId: string, hidden: boolean) => void;
}) {
  const route = useMemo(() => parseBrightspaceRoute(routeHref), [routeHref]);
  const orderedSnapshots = useMemo(
    () =>
      orderCourseSnapshots(
        settings.showOldCourses
          ? (dashboard?.snapshots ?? [])
          : filterCurrentTermSnapshots(dashboard?.snapshots ?? []),
        preferences.order,
      ),
    [dashboard?.snapshots, preferences.order, settings.showOldCourses],
  );
  const visibleSnapshots = useMemo(
    () => orderedSnapshots.filter((snapshot) => !isCourseHidden(snapshot, preferences)),
    [orderedSnapshots, preferences],
  );
  const snapshots = useMemo(
    () => visibleSnapshots.map((snapshot) => applyHiddenPreferences(snapshot, preferences)),
    [preferences, visibleSnapshots],
  );
  const currentSnapshot =
    route.courseId
      ? (() => {
          const raw =
            orderedSnapshots.find((snapshot) => snapshot.course.id === route.courseId) ??
            snapshots.find((snapshot) => snapshot.course.id === route.courseId);
          return raw ? applyHiddenPreferences(raw, preferences) : null;
        })()
      : null;
  const calendarDetail = isCalendarDetailRoute(routeHref);
  const isCourseRoute = Boolean(route.courseId);
  const waitingForCourseSnapshot = isCourseRoute && settings.surfaces.nativeCourseStrip && loading && !currentSnapshot;
  const stripSnapshot = useMemo(() => currentSnapshot ?? (waitingForCourseSnapshot
    ? loadingCourseSnapshot(route.courseId!) : null), [currentSnapshot, waitingForCourseSnapshot, route.courseId]);
  const showCompactContext = Boolean(stripSnapshot) && settings.surfaces.nativeCourseStrip;
  const showStrip = showCompactContext;
  const showDashboard = !isCourseRoute && settings.surfaces.nativeDashboard && settings.modules.dashboard;
  const showPanel = Boolean(error || notice) || waitingForCourseSnapshot || showStrip || showDashboard;
  return (
    <>
      {showPanel ? (
        <section
          className={clsx(
            "courseview-native",
            showCompactContext && "is-compact-context",
            calendarDetail && "is-calendar-detail-context",
          )}
          aria-label="CourseView"
        >
          {notice ? (
            <SyncNoticeBanner notice={notice} />
          ) : error ? (
            <Banner tone="warn" onRetry={() => void reload()}>
              {error}
            </Banner>
          ) : null}

          {showStrip ? (
            <NativeContextStrip
              initialLoading={waitingForCourseSnapshot}
              loading={loading}
              origin={origin}
              preferences={preferences}
              reload={reload}
              route={route}
              snapshots={snapshots}
              snapshot={stripSnapshot!}
              modules={settings.modules}
              setAssignmentHidden={setAssignmentHidden}
              setContentHidden={setContentHidden}
              setCourseHidden={setCourseHidden}
            />
          ) : showDashboard ? (
            <NativeDashboard
              loading={loading}
              origin={origin}
              preferences={preferences}
              rawPreferences={rawPreferences}
              reload={reload}
              // The Downloads link opens the course strip's Downloads panel,
              // so it only shows when that strip is on.
              modules={{ ...settings.modules, content: settings.modules.content && settings.surfaces.nativeCourseStrip }}
              setCourseHidden={setCourseHidden}
              setNickname={setNickname}
              setOrder={setOrder}
              setAssignmentHidden={setAssignmentHidden}
              setContentHidden={setContentHidden}
              rawSnapshots={orderedSnapshots}
              snapshots={snapshots}
              syncedAt={dashboard?.lastSyncedAt ?? null}
            />
          ) : null}
        </section>
      ) : null}
    </>
  );
}

function loadingCourseSnapshot(courseId: string): CourseSnapshot {
  return {
    course: { id: courseId, name: "Loading course", isActive: true, homeUrl: `/d2l/home/${courseId}` },
    assignments: [], quizzes: [], announcements: [], grades: [], gradeCategories: [], content: [],
    gradeSummary: {
      preferred: null, lmsCurrentGrade: null, localCalculatedGrade: null,
      officialFinalCalculatedGrade: null, warning: null,
    },
  };
}

export function ensureNativeMount(nativeStyles: string): HTMLElement | null {
  const insertionParent = findNativeInsertionParent();
  if (!insertionParent) {
    return null;
  }

  let host = document.getElementById("courseview-native-root");
  if (!host) {
    host = document.createElement("div");
    host.id = "courseview-native-root";
  }

  const calendarColumns = isCalendarDetailRoute(window.location.href)
    ? [...insertionParent.children].find((child) => child.matches('.d2l-column-flip-wrapper')) ?? null
    : null;
  if (host.parentElement !== insertionParent || (calendarColumns && host.nextElementSibling !== calendarColumns)) {
    // Keep Brightspace's page heading and Print/Settings actions before the strip.
    insertionParent.insertBefore(host, calendarColumns ?? insertionParent.firstElementChild);
  }

  registerAppearanceHost(host);

  const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  let style = shadowRoot.querySelector<HTMLStyleElement>(
    'style[data-courseview-native="styles"]',
  );
  if (!style) {
    style = document.createElement("style");
    style.dataset.courseviewNative = "styles";
    shadowRoot.appendChild(style);
  }
  if (style.textContent !== nativeStyles) {
    style.textContent = nativeStyles;
  }

  let mount = shadowRoot.querySelector<HTMLElement>(
    '[data-courseview-native="mount"]',
  );
  if (!mount) {
    mount = document.createElement("div");
    mount.dataset.courseviewNative = "mount";
    shadowRoot.appendChild(mount);
  }

  return mount;
}

function isCalendarDetailRoute(href: string): boolean {
  return /\/d2l\/le\/calendar\/[^/]+\/event\/[^/]+\/detailsview\/?$/i.test(new URL(href).pathname);
}

export function findNativeInsertionParent(): HTMLElement | null {
  if (isCalendarDetailRoute(window.location.href)) {
    const main = document.querySelector<HTMLElement>('.d2l-page-main') ??
      document.querySelector<HTMLElement>('.d2l-page-content') ??
      document.querySelector<HTMLElement>('[role="main"]') ??
      document.querySelector<HTMLElement>('main');
    // The event and Tasks live in sibling columns. The strip belongs above
    // their shared wrapper, where it cannot enlarge the event's reading card.
    const columns = main?.closest<HTMLElement>('.d2l-column-flip-wrapper');
    if (columns?.parentElement) return columns.parentElement;
    if (main) return main;
  }
  return document.querySelector<HTMLElement>('.d2l-page-main-padding') ??
    document.querySelector<HTMLElement>('.d2l-page-main') ??
    document.querySelector<HTMLElement>('.d2l-page-content') ??
    document.querySelector<HTMLElement>('[role="main"]') ??
    document.querySelector<HTMLElement>('main') ?? document.body;
}
