import { schedulePaint } from "@/lib/pageLifecycle";
import { cancelThemeUpdate, updateTheme } from "@/lib/themeTransition";
import type { AppearanceSettings, BrightspaceSkinAreas } from "@/lib/config";
import { resolveAppearance, type ThemeTone } from "@/lib/theme";
import { AutoFit } from "./autoFit";
import { ComponentStyler } from "./componentStyles";
import { createLogoKeySvg } from "./logoKey";
import { isAssessmentPage, pageTypeForUrl, type SkinPageType } from "./pageType";
import { StudentHelpStyler } from "./studentHelp";
import { buildSkinStylesheet } from "./stylesheet";
import {
  GLASS_SURFACE_BUDGET,
  SKIN_SURFACES,
  isGlassTreatment,
  ownsPage,
  pageLeftStock,
  surfacesForPage,
  type SkinSurface,
} from "./surfaces";
import { skinColorsFor } from "./tokens";

/**
 * The opt-in Brightspace skin. This module owns every write CourseView makes
 * to Brightspace's <html>, <head>, <body> (the logo filter), and listed
 * shadow roots and the student help frame, and undoes them in stop(). The
 * document observer watches direct children of <html> until <body> exists,
 * then added subtrees of <body>. Discovery only considers listed components.
 */
export const SKIN_STYLE_ID = "courseview-skin";

export type SkinMode = "glass" | "tint";

export type SkinReport = {
  active: boolean;
  pageType: SkinPageType;
  mode: SkinMode | null;
  tone: ThemeTone | null;
  autoTinted: boolean;
  glassSurfaces: number;
  surfaces: { name: string; treatment: string; found: number }[];
};

type SkinOptions = {
  surfaces?: readonly SkinSurface[];
  doc?: Document;
  debug?: boolean;
};

type State = {
  doc: Document;
  allSurfaces: readonly SkinSurface[];
  nativeColorMode: string | null;
  appliedColorMode: ThemeTone | null;
  style: HTMLStyleElement;
  logoKey: SVGSVGElement | null;
  observer: MutationObserver | null;
  observedBody: HTMLElement | null;
  styler: ComponentStyler;
  studentHelp: StudentHelpStyler;
  autoFit: AutoFit;
  /** Which parts of Brightspace the student has the skin styling. */
  areas: BrightspaceSkinAreas | undefined;
  /** Fixes the auto-fit pass has learned for this kind of page (dark only). */
  learned: SkinSurface[];
  pageType: SkinPageType;
  assessment: boolean;
  surfaces: SkinSurface[];
  mode: SkinMode;
  requestedMode: SkinMode;
  tone: ThemeTone;
  cssKey: string;
  colorsKey: string;
  colors: ReturnType<typeof skinColorsFor> | null;
  renderedColors: ReturnType<typeof skinColorsFor> | null;
  surfaceVersion: number;
  renderedVersion: number;
  glassSelector: string;
  glassCount: number;
  glassDirty: boolean;
  autoTinted: boolean;
  /**
   * Glass versus tint settles instead of following every DOM change:
   * "open" while the page is parsing (decided freely), then "checked"
   * (it can only go from glass to tint, once, never back), then "final"
   * once tinted: no more counting.
   */
  modeLock: "open" | "checked" | "final";
  /** The requested mode the lock was decided for; a settings change reopens it. */
  lockedFor: SkinMode;
  /** True while render() runs, so a synchronous learned-fix update only regates. */
  rendering: boolean;
  debug: boolean;
  cancelRecount: (() => void) | null;
  onPopState: () => void;
  onReady: () => void;
};

let state: State | null = null;

export function isSkinEnabled(appearance: AppearanceSettings): boolean {
  return appearance.brightspace?.enabled === true;
}

/**
 * Applies the skin for these settings, or stops it when the student has not
 * opted in. Idempotent; cheap when nothing changed.
 */
const THEME_OWNER = {};
export function syncBrightspaceSkin(
  appearance: AppearanceSettings,
  prefersDark: boolean,
  options: SkinOptions = {},
): void {
  const doc = options.doc ?? document;
  const animate = Boolean(state?.doc === doc && state.cssKey &&
    isSkinEnabled(appearance) && state.tone !== skinToneFor(appearance, prefersDark));
  updateTheme(doc, THEME_OWNER, () => applyBrightspaceSkin(appearance, prefersDark, options), animate);
}

function applyBrightspaceSkin(appearance: AppearanceSettings, prefersDark: boolean, options: SkinOptions): void {
  if (!isSkinEnabled(appearance)) {
    stopBrightspaceSkin();
    return;
  }
  const resolved = resolveAppearance(appearance, prefersDark);
  // Ordinary material choices synchronize this flag. Advanced can override
  // it independently, including glass Brightspace with a solid panel.
  const requestedMode: SkinMode = appearance.brightspace.glass === false ? "tint" : "glass";
  const doc = options.doc ?? document;
  if (state && state.doc !== doc) {
    stopBrightspaceSkin();
  }
  if (!state) {
    state = start(doc, options);
  }
  state.debug = options.debug ?? state.debug;
  state.requestedMode = requestedMode;
  const tone = skinToneFor(appearance, prefersDark);
  const areasKey = JSON.stringify(appearance.brightspace.areas ?? null);
  if (state.tone !== tone || !state.surfaces.length || areasKey !== JSON.stringify(state.areas ?? null)) {
    state.tone = tone;
    state.areas = appearance.brightspace.areas;
    regate(state);
  }
  const colorsKey = JSON.stringify([tone, resolved.palette, appearance.brightspace.colors]);
  if (colorsKey !== state.colorsKey || !state.colors) {
    state.colors = skinColorsFor(tone, resolved.palette, appearance.brightspace.colors);
    state.colorsKey = colorsKey;
  }
  render(state, state.colors);
}

/** Brightspace's tone: CourseView's Mode, unless the student gave Brightspace its own. */
export function skinToneFor(appearance: AppearanceSettings, prefersDark: boolean): ThemeTone {
  const own = appearance.brightspace?.tone;
  return own === "light" || own === "dark" ? own : resolveAppearance(appearance, prefersDark).tone;
}

function start(doc: Document, options: SkinOptions): State {
  const html = doc.documentElement;
  const allSurfaces = options.surfaces ?? SKIN_SURFACES;
  const pageType = pageTypeForUrl(doc.location?.href ?? "");
  const style = doc.createElement("style");
  style.id = SKIN_STYLE_ID;
  const next: State = {
    doc,
    allSurfaces,
    nativeColorMode: null,
    appliedColorMode: null,
    style,
    logoKey: null,
    observer: null,
    observedBody: doc.body,
    styler: new ComponentStyler(doc, []),
    studentHelp: new StudentHelpStyler(doc),
    autoFit: new AutoFit(doc, () => lastColors?.solidSurface ?? "#111a2b", (surfaces) => {
      if (state !== next || !lastColors) {
        return;
      }
      next.learned = surfaces;
      regate(next);
      // Learned fixes known before the first build join it: one stylesheet, not two.
      if (!next.rendering) render(next, lastColors);
    }),
    learned: [],
    areas: undefined,
    pageType,
    assessment: isAssessmentPage(doc.location?.href ?? ""),
    surfaces: [],
    mode: "glass",
    requestedMode: "glass",
    tone: "light",
    cssKey: "",
    colorsKey: "",
    colors: null,
    renderedColors: null,
    surfaceVersion: 0,
    renderedVersion: -1,
    glassSelector: "",
    glassCount: 0,
    glassDirty: true,
    autoTinted: false,
    modeLock: "open",
    lockedFor: "glass",
    rendering: false,
    debug: options.debug ?? false,
    cancelRecount: null,
    onPopState: () => handleNavigation(),
    onReady: () => {
      if (state === next) {
        syncNativeColorMode(next);
        next.styler.start();
        applyMode(next);
      }
    },
  };
  (doc.head ?? html).appendChild(style);

  const View = doc.defaultView;
  if (View && "MutationObserver" in View) {
    next.observer = new View.MutationObserver((records) => {
      if (state !== next) {
        return;
      }
      if (next.observedBody !== doc.body) {
        next.observedBody = doc.body;
        next.glassDirty = true;
        observeDocument(next);
        if (doc.head && style.parentNode !== doc.head) {
          doc.head.appendChild(style);
        }
        // The parser can add the navbar along with the body. Install the logo
        // filter in this callback so the first navbar paint can use it.
        syncNativeColorMode(next);
        applyMode(next);
      }
      if (pageTypeForUrl(doc.location?.href ?? "") !== next.pageType ||
        isAssessmentPage(doc.location?.href ?? "") !== next.assessment) {
        handleNavigation();
        return;
      }
      let restoreLogo = false;
      for (const record of records) {
        const target = record.target instanceof View.Element ? record.target : record.target.parentElement;
        if (target?.closest("[data-courseview-owned],#courseview-root,#courseview-native-root,#courseview-overlay-root,#courseview-editor-root")) continue;
        // Once glass versus tint is settled, additions need no glass count.
        const counting = next.modeLock !== "final";
        record.addedNodes.forEach((node) => {
          next.styler.handleAdded(node);
          if (counting && next.glassSelector && node instanceof View.Element &&
            (node.matches(next.glassSelector) || node.querySelector(next.glassSelector))) next.glassDirty = true;
        });
        record.removedNodes.forEach((node) => {
          next.styler.handleRemoved(node);
          if (node === next.logoKey) restoreLogo = true;
          // A removed node has lost its selector ancestors; recount rather
          // than guess whether it used to belong to a listed card or nav.
          if (counting && node instanceof View.Element && !node.hasAttribute("data-courseview-skin")) next.glassDirty = true;
        });
      }
      if (next.glassDirty || restoreLogo) queueRecount(next);
    });
    observeDocument(next);
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", next.onReady, { once: true });
  }
  if (doc.readyState !== "complete") {
    // Brightspace can upgrade its web components after DOMContentLoaded.
    View?.addEventListener("load", next.onReady, { once: true });
  }
  View?.addEventListener("popstate", next.onPopState);
  // In-page (pushState) navigations fire no popstate.
  navigationOf(View)?.addEventListener("navigatesuccess", next.onPopState);
  return next;
}

function observeDocument(current: State): void {
  current.observer?.disconnect();
  // Keep the shallow boundary too: a body replacement must release old
  // component roots and discover the replacement body exactly once.
  current.observer?.observe(current.doc.documentElement, { childList: true });
  if (current.observedBody) {
    current.observer?.observe(current.observedBody, { childList: true, subtree: true });
  }
}

let lastColors: ReturnType<typeof skinColorsFor> | null = null;

function render(current: State, colors: ReturnType<typeof skinColorsFor>): void {
  lastColors = colors;
  // Light pages are stock-colored underneath, so there is nothing to learn;
  // neither is a dark page the student left stock by switching its area off.
  // Asked first, so fixes already learned for this page join the first build.
  current.rendering = true;
  try {
    if (current.tone === "dark" && !pageLeftStock(current.pageType, current.tone, current.areas)) {
      current.autoFit.ensure(current.doc.location?.href ?? "");
    } else if (current.learned.length) {
      current.autoFit.reset();
    } else {
      current.autoFit.pause();
    }
  } finally {
    current.rendering = false;
  }
  const changed = current.renderedColors !== colors || current.renderedVersion !== current.surfaceVersion;
  if (changed) {
    const css = buildSkinStylesheet(current.surfaces, colors);
    if (css !== current.cssKey) {
      current.style.textContent = css;
      current.cssKey = css;
    }
    current.renderedColors = colors;
    current.renderedVersion = current.surfaceVersion;
  }
  syncNativeColorMode(current);
  setAttr(current.doc.documentElement, "data-cp-tone", current.tone);
  applyMode(current);
  current.styler.start(colors);
  if (current.surfaces.some((surface) => surface.treatment === "help-frame")) current.studentHelp.sync(colors);
  else current.studentHelp.stop();
}

function applyMode(current: State): void {
  const body = current.doc.body;
  if (body && current.surfaces.some((surface) => surface.treatment === "logo")) {
    current.logoKey ??= createLogoKeySvg(current.doc);
    if (current.logoKey.parentNode !== body) {
      body.appendChild(current.logoKey);
    }
  } else {
    current.logoKey?.remove();
  }

  // Too many glass surfaces on one page costs too much to draw: use tint.
  // Decided once per page, so the page does not restyle while it loads.
  const reopened = current.lockedFor !== current.requestedMode;
  if (current.modeLock !== "final" || reopened) {
    const glassCount = countGlassSurfaces(current);
    const over = current.requestedMode === "glass" && glassCount > GLASS_SURFACE_BUDGET;
    current.autoTinted = current.modeLock === "checked" && !reopened ? current.autoTinted || over : over;
    current.lockedFor = current.requestedMode;
    if (current.debug && over) {
      console.info(`CourseView skin: ${glassCount} glass surfaces on this page; using tint.`);
    }
    if (current.modeLock === "open" && current.doc.readyState !== "loading") current.modeLock = "checked";
    if (current.modeLock === "checked" && current.autoTinted) current.modeLock = "final";
  }
  // Unclassified pages have not been verified for blur or popup placement.
  current.mode = current.autoTinted || current.pageType === "other" ? "tint" : current.requestedMode;
  setAttr(current.doc.documentElement, "data-cp-skin", current.mode);
}

function countGlassSurfaces(current: State): number {
  if (current.glassDirty) {
    current.glassCount = current.glassSelector ? safeQueryAll(current.doc, current.glassSelector).length : 0;
    current.glassDirty = false;
  }
  return current.glassCount;
}

function queueRecount(current: State): void {
  if (current.cancelRecount) {
    return;
  }
  current.cancelRecount = schedulePaint(current.doc, () => {
    current.cancelRecount = null;
    if (state === current) {
      applyMode(current);
    }
  });
}

/** Brightspace is partly a single-page app: re-gate surfaces when the URL's page type changes. */
function handleNavigation(): void {
  if (!state || !lastColors) {
    return;
  }
  const pageType = pageTypeForUrl(state.doc.location?.href ?? "");
  const assessment = isAssessmentPage(state.doc.location?.href ?? "");
  if (pageType === state.pageType && assessment === state.assessment) {
    return;
  }
  state.pageType = pageType;
  state.assessment = assessment;
  // A new page in place: glass versus tint is decided afresh for it.
  state.modeLock = "open";
  state.autoTinted = false;
  regate(state);
  render(state, lastColors);
}

/** Recomputes the listed surfaces for the current page type and tone. */
function regate(current: State): void {
  // Built-in surfaces first: a learned rule never outranks the allow-list.
  const next = [
    ...surfacesForPage(current.pageType, current.allSurfaces, current.tone, current.areas, current.assessment),
    ...(current.tone === "dark" && !pageLeftStock(current.pageType, current.tone, current.areas) ? current.learned : []),
  ];
  const sameInjections = injectionKey(next) === injectionKey(current.surfaces) && current.surfaces.length > 0;
  current.surfaces = next;
  current.surfaceVersion += 1;
  current.glassSelector = next.filter((surface) => isGlassTreatment(surface.treatment)).map((surface) => surface.selector).join(", ");
  current.glassDirty = true;
  if (sameInjections) {
    return;
  }
  current.styler.stop();
  current.styler = new ComponentStyler(current.doc, current.surfaces);
}

function injectionKey(surfaces: readonly SkinSurface[]): string {
  return surfaces.filter((surface) => surface.inject).map((surface) => surface.name).join("|");
}

export function stopBrightspaceSkin(): void {
  if (!state) {
    return;
  }
  const current = state;
  current.cancelRecount?.();
  current.cancelRecount = null;
  cancelThemeUpdate(current.doc, THEME_OWNER);
  state = null;
  lastColors = null;
  current.observer?.disconnect();
  current.doc.removeEventListener("DOMContentLoaded", current.onReady);
  current.doc.defaultView?.removeEventListener("load", current.onReady);
  current.doc.defaultView?.removeEventListener("popstate", current.onPopState);
  navigationOf(current.doc.defaultView)?.removeEventListener("navigatesuccess", current.onPopState);
  current.styler.stop();
  current.studentHelp.stop();
  current.autoFit.stop();
  current.style.remove();
  current.logoKey?.remove();
  const html = current.doc.documentElement;
  html.removeAttribute("data-cp-skin");
  html.removeAttribute("data-cp-tone");
  restoreColorMode(current);
}

function syncNativeColorMode(current: State): void {
  if (!ownsPage(current.surfaces)) {
    restoreColorMode(current);
    return;
  }
  const html = current.doc.documentElement;
  const actual = html.getAttribute("data-color-mode");
  // Brightspace may set its native preference after the early skin starts.
  if (current.appliedColorMode === null || actual !== current.appliedColorMode) {
    current.nativeColorMode = actual;
  }
  setAttr(html, "data-color-mode", current.tone);
  current.appliedColorMode = current.tone;
}

function restoreColorMode(current: State): void {
  const html = current.doc.documentElement;
  const applied = current.appliedColorMode;
  current.appliedColorMode = null;
  if (applied === null || html.getAttribute("data-color-mode") !== applied) {
    return;
  }
  if (current.nativeColorMode === null) {
    html.removeAttribute("data-color-mode");
  } else {
    setAttr(html, "data-color-mode", current.nativeColorMode);
  }
}

/** Drops what auto-fit learned for the page that is open (the stored copy is removed by the caller). */
export function resetLearnedFixes(): void {
  state?.autoFit.reset();
}

/** Debug-mode Skin report: surface names and counts only, never page text. */
export function brightspaceSkinReport(doc: Document = document): SkinReport {
  const pageType = state?.pageType ?? pageTypeForUrl(doc.location?.href ?? "");
  const surfaces = state?.surfaces.length ? state.surfaces : surfacesForPage(pageType);
  return {
    active: state !== null,
    pageType,
    mode: state?.mode ?? null,
    tone: state?.tone ?? null,
    autoTinted: state?.autoTinted ?? false,
    glassSurfaces: state ? countGlassSurfaces(state) : 0,
    surfaces: surfaces.map((surface) => ({
      name: surface.name,
      treatment: surface.treatment,
      found: safeQueryAll(doc, surface.selector).length,
    })),
  };
}

/** The Navigation API, where the browser has it. */
function navigationOf(view: Window | null | undefined): EventTarget | undefined {
  return (view as (Window & { navigation?: EventTarget }) | null | undefined)?.navigation;
}

function setAttr(element: Element, name: string, value: string): void {
  if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

function safeQueryAll(doc: Document, selector: string): Element[] {
  try {
    return Array.from(doc.querySelectorAll(selector));
  } catch {
    // A selector this engine can't parse fails quietly: the surface stays stock.
    return [];
  }
}
