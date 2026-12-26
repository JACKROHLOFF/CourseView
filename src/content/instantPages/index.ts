/**
 * Instant pages (main build only): Brightspace pages open the moment they
 * are clicked, because Chrome has already loaded them.
 *
 * - Hover, focus, or press on a hub link — Brightspace's light-DOM links,
 *   Brightspace's shadow-DOM links (navbar menus, My Courses cards), or
 *   CourseView's course bar, switcher, and cards — prerenders it.
 * - Once the page has loaded, up to three habitual next pages are preloaded
 *   (at most one dominant habit prerendered; the rest prefetched so hovering
 *   upgrades them to a prerender without a second server round-trip).
 * - Nothing runs while Brightspace has asked CourseView to slow down,
 *   while the tab is hidden, under Data Saver, or when the setting is off.
 *
 * Only hub pages ever qualify (`preloadTarget`): loading one ahead changes
 * nothing for the student. A prerendered page waits for activation before
 * CourseView syncs or scans on it (src/lib/pageLifecycle.ts), and a page
 * counts toward the history only once it is actually shown.
 */
import { preloadTarget, preloadUrl } from "@/lib/brightspaceRoutes";
import { extensionLocalGet, extensionLocalSet } from "@/lib/extensionApis";
import { wasPrerendered, whenActivated } from "@/lib/pageLifecycle";
import { DWELL_MS, registerNavigationIntent } from "../navigationIntent";
import {
  HISTORY_KEY,
  pageKey,
  parsePageKey,
  predictPlan,
  recordMove,
  sanitizeHistory,
  type History,
  type PageKey,
} from "./history";
import { SpeculationRules, type SpeculationLogger } from "./speculation";

const ACTIVATED_GUESS_DELAY_MS = 250;
const LOAD_GUESS_DELAY_MS = 350;
const IDLE_CAP_MS = 400;

const OWN_HOST_IDS = new Set([
  "courseview-root",
  "courseview-native-root",
  "courseview-overlay-root",
  "courseview-editor-root",
]);

export type InstantPages = {
  setPaused: (paused: boolean) => void;
  setDebug?: (debug: boolean) => void;
  stop: () => void;
};

export type InstantPagesOptions = {
  debug?: boolean;
};

type NavigationLike = EventTarget & {
  activation?: {
    from?: { url?: string | null } | null;
    navigationType?: string | null;
  } | null;
};

function saveData(doc: Document): boolean {
  const connection = (doc.defaultView?.navigator as Navigator & { connection?: { saveData?: boolean } } | undefined)?.connection;
  return connection?.saveData === true;
}

function navigationOf(doc: Document): NavigationLike | undefined {
  return (doc.defaultView as (Window & { navigation?: NavigationLike }) | null)?.navigation;
}

function previousHubUrl(doc: Document): { url: string | null; fresh: boolean; source: "navigation" | "referrer" | "none" } {
  const activation = navigationOf(doc)?.activation;
  if (activation) {
    const type = activation.navigationType;
    const fresh = type !== "reload" && type !== "traverse";
    const from = activation.from?.url ?? null;
    if (from) return { url: from, fresh, source: "navigation" };
  }
  const entry = doc.defaultView?.performance?.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
  const fresh = !entry || entry.type === "navigate";
  if (doc.referrer) return { url: doc.referrer, fresh, source: "referrer" };
  return { url: null, fresh, source: "none" };
}

/**
 * Finds a navigable Brightspace link along a composed event path — including
 * links inside Brightspace's open Shadow DOM (`d2l-menu-item-link`,
 * `d2l-card`, `d2l-link`, or shadow `<a>`). Skips CourseView's own shadow
 * roots (which report intent directly via `intentProps`) and excluded links.
 */
export function findShadowHubLink(event: Event): { element: Element; href: string } | null {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  let candidate: { element: Element; href: string } | null = null;
  for (const node of path) {
    if (node instanceof ShadowRoot) {
      if (OWN_HOST_IDS.has(node.host.id)) return null;
      continue;
    }
    if (!node || typeof (node as Element).getAttribute !== "function") continue;
    const el = node as Element;
    if (OWN_HOST_IDS.has(el.id)) return null;
    if (candidate) continue;
    const tag = el.localName;
    if (tag !== "a" && tag !== "d2l-menu-item-link" && tag !== "d2l-card" && tag !== "d2l-link") continue;
    const href = el.getAttribute("href");
    if (!href) continue;
    if (el.getAttribute("target") === "_blank" || el.hasAttribute("download")) return null;
    const rel = el.getAttribute("rel");
    if (rel && /\bnofollow\b/i.test(rel)) return null;
    candidate = { element: el, href };
  }
  return candidate;
}

async function waitForLoadAndShortIdle(doc: Document): Promise<void> {
  const win = doc.defaultView;
  if (!win) return;
  if (doc.readyState !== "complete") {
    await new Promise<void>((resolve) => win.addEventListener("load", () => resolve(), { once: true }));
  }
  if (typeof win.requestIdleCallback === "function") {
    await new Promise<void>((resolve) => win.requestIdleCallback(() => resolve(), { timeout: IDLE_CAP_MS }));
  }
}

export function startInstantPages(
  doc: Document,
  origin: string,
  options: InstantPagesOptions = {},
): InstantPages {
  let debug = options.debug === true;
  const log: SpeculationLogger = (event, details) => {
    if (!debug) return;
    if (details) console.info(`[CourseView instantPages] ${event}`, details);
    else console.info(`[CourseView instantPages] ${event}`);
  };

  const noop: InstantPages = {
    setPaused: () => undefined,
    setDebug: (next) => { debug = next; },
    stop: () => undefined,
  };
  if (saveData(doc)) {
    log("disabled", { reason: "save-data" });
    return noop;
  }
  const rules = new SpeculationRules(doc, origin, log);
  if (!rules.active) {
    log("disabled", { reason: "unsupported" });
    return noop;
  }

  let paused = false;
  let stopped = false;
  let guessTimer = 0;
  let shadowHoverTimer = 0;
  let hoveredShadowEl: Element | null = null;
  let loadedHistory: History | null = null;
  let pageReadyForGuesses = false;

  const currentHereKey = (): PageKey | null => {
    const here = preloadTarget(doc.location.href, origin);
    return here ? pageKey(here.page, here.courseId) : null;
  };

  const cancelShadowHover = () => {
    doc.defaultView?.clearTimeout(shadowHoverTimer);
    shadowHoverTimer = 0;
    hoveredShadowEl = null;
  };

  const emitIntent = (href: string, strength: "hover" | "press", source: "courseview" | "shadow") => {
    if (paused || stopped) return;
    if (rules.intend(href)) {
      log("intent", { strength, source });
    }
  };

  const applyGuesses = () => {
    if (stopped || paused || !pageReadyForGuesses || !loadedHistory) return;
    if (doc.visibilityState !== "visible") return;
    const hereKey = currentHereKey();
    if (!hereKey) {
      rules.guess([]);
      return;
    }
    const plan = predictPlan(loadedHistory, hereKey, Date.now());
    const toUrls = (keys: PageKey[]) => keys
      .map((key) => { const { page, courseId } = parsePageKey(key); return preloadUrl(origin, page, courseId); })
      .filter((url): url is string => Boolean(url));
    const prerender = toUrls(plan.prerender);
    const prefetch = toUrls(plan.prefetch);
    if (prerender.length || prefetch.length) {
      log("habit-guess", { from: hereKey, prerender: plan.prerender, prefetch: plan.prefetch });
    }
    rules.guess({ prerender, prefetch });
  };

  const scheduleGuesses = (delayMs: number) => {
    doc.defaultView?.clearTimeout(guessTimer);
    guessTimer = doc.defaultView?.setTimeout(() => {
      guessTimer = 0;
      applyGuesses();
    }, delayMs) ?? 0;
  };

  // Delegated listeners catch Brightspace's own shadow-DOM links (navbar menus,
  // My Courses tiles) with zero DOM walking or observers.
  const onPointerOver = (event: Event) => {
    if (paused || stopped) return;
    const found = findShadowHubLink(event);
    if (!found) return;
    if (found.element === hoveredShadowEl) return;
    cancelShadowHover();
    hoveredShadowEl = found.element;
    shadowHoverTimer = doc.defaultView?.setTimeout(() => {
      shadowHoverTimer = 0;
      emitIntent(found.href, "hover", "shadow");
    }, DWELL_MS) ?? 0;
  };
  const onPointerOut = (event: Event) => {
    if (!hoveredShadowEl) return;
    const related = (event as PointerEvent).relatedTarget as Node | null;
    if (related && hoveredShadowEl.contains(related)) return;
    cancelShadowHover();
  };
  const onPointerDown = (event: Event) => {
    if (paused || stopped) return;
    if ((event as PointerEvent).button !== 0) return;
    const found = findShadowHubLink(event);
    if (!found) return;
    cancelShadowHover();
    emitIntent(found.href, "press", "shadow");
  };
  const onFocusIn = (event: Event) => {
    if (paused || stopped) return;
    const found = findShadowHubLink(event);
    if (!found) return;
    emitIntent(found.href, "hover", "shadow");
  };
  const onVisibilityChange = () => {
    if (doc.visibilityState === "visible" && pageReadyForGuesses && !paused && !stopped) {
      applyGuesses();
    }
  };
  const onRouteChange = () => {
    if (pageReadyForGuesses && !paused && !stopped) {
      applyGuesses();
    }
  };

  rules.watchNativeLinks();
  registerNavigationIntent((href, strength) => {
    emitIntent(href, strength, "courseview");
  });
  doc.addEventListener("pointerover", onPointerOver, { passive: true });
  doc.addEventListener("pointerout", onPointerOut, { passive: true });
  doc.addEventListener("pointerdown", onPointerDown, { passive: true });
  doc.addEventListener("focusin", onFocusIn, { passive: true });
  doc.addEventListener("visibilitychange", onVisibilityChange);
  const navigation = navigationOf(doc);
  navigation?.addEventListener("navigatesuccess", onRouteChange);
  doc.defaultView?.addEventListener("popstate", onRouteChange);

  void (async () => {
    await whenActivated(doc);
    if (stopped) return;
    const activatedFromPrerender = wasPrerendered(doc);
    const hereKey = currentHereKey();
    log("activated", { page: hereKey ?? "non-hub", wasPrerendered: activatedFromPrerender });

    const stored: Record<string, unknown> = await extensionLocalGet(HISTORY_KEY).catch(() => ({}));
    if (stopped) return;
    let history = sanitizeHistory(stored[HISTORY_KEY]);

    // Record the move from the previous hub page (ignoring reloads and Back/Forward).
    const prev = previousHubUrl(doc);
    const before = prev.fresh && prev.url ? preloadTarget(prev.url, origin) : null;
    if (hereKey && before) {
      const fromKey = pageKey(before.page, before.courseId);
      if (fromKey !== hereKey) {
        history = recordMove(history, fromKey, hereKey, Date.now());
        await extensionLocalSet({ [HISTORY_KEY]: history }).catch(() => undefined);
        log("recorded-move", { from: fromKey, to: hereKey, via: prev.source });
      }
    }
    loadedHistory = history;

    if (activatedFromPrerender && doc.readyState === "complete") {
      // Page already finished loading while prerendered: guess shortly after swap.
      pageReadyForGuesses = true;
      scheduleGuesses(ACTIVATED_GUESS_DELAY_MS);
    } else {
      await waitForLoadAndShortIdle(doc);
      if (stopped) return;
      pageReadyForGuesses = true;
      scheduleGuesses(LOAD_GUESS_DELAY_MS);
    }
  })();

  return {
    setPaused(next) {
      if (paused === next) return;
      paused = next;
      log(paused ? "paused" : "resumed");
      if (paused) {
        cancelShadowHover();
        doc.defaultView?.clearTimeout(guessTimer);
        guessTimer = 0;
        rules.clear();
      } else if (!stopped) {
        rules.watchNativeLinks();
        if (pageReadyForGuesses) scheduleGuesses(ACTIVATED_GUESS_DELAY_MS);
      }
    },
    setDebug(next) {
      debug = next;
      rules.setLogger(log);
    },
    stop() {
      stopped = true;
      cancelShadowHover();
      doc.defaultView?.clearTimeout(guessTimer);
      guessTimer = 0;
      registerNavigationIntent(null);
      doc.removeEventListener("pointerover", onPointerOver);
      doc.removeEventListener("pointerout", onPointerOut);
      doc.removeEventListener("pointerdown", onPointerDown);
      doc.removeEventListener("focusin", onFocusIn);
      doc.removeEventListener("visibilitychange", onVisibilityChange);
      navigation?.removeEventListener("navigatesuccess", onRouteChange);
      doc.defaultView?.removeEventListener("popstate", onRouteChange);
      rules.stop();
    },
  };
}
