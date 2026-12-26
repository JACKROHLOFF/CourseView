import { extensionLocalGet, extensionLocalRemove, extensionLocalSet } from "@/lib/extensionApis";
import { whenActivated } from "@/lib/pageLifecycle";
import { contrastBetween } from "@/lib/theme";
import { pageTypeForUrl } from "./pageType";
import type { SkinSurface } from "./surfaces";

/**
 * Auto-fit: the dark skin teaching itself the pages nobody has measured.
 *
 * The built-in allow-list (surfaces.ts) covers the pages that were surveyed.
 * Everywhere else the dark skin is best effort, so a page can still show a
 * leftover white box, or dark text that Brightspace hard-coded. After a page
 * has loaded and the browser is idle, this looks at the page once, in small
 * slices, and writes down a fix for what it finds. The fix is reused on the
 * next visit, and dropped when it stops matching (a D2L update), after which
 * the page is simply learned again.
 *
 * What is stored, per kind of page, is a list of CSS selectors made of tag
 * and class names only. No text, no ids, no attribute values, no URLs with
 * numbers in them. A learned fix can only clear a background or set the text
 * color; it can never move, hide, or resize anything.
 */
export const LEARNED_KEY = "skinLearned:v1";

/**
 * The learned fixes the controller read together with the settings, so the
 * first stylesheet already includes them (one build instead of two). Used
 * once, by the first page this content script styles.
 */
let primed: LearnedStore | null = null;
export function primeLearnedStore(value: unknown): void {
  primed = normalizeLearnedStore(value);
}

export type LearnedTreatment = "clear" | "ink";
export type LearnedRule = { selector: string; treatment: LearnedTreatment; misses: number };
export type LearnedPage = { rules: LearnedRule[]; seenAt: number };
export type LearnedStore = Record<string, LearnedPage>;

export const MAX_RULES_PER_PAGE = 40;
export const MAX_PAGES = 60;
/** Consecutive visits a rule may match nothing before it is forgotten. */
export const MAX_MISSES = 5;
const MAX_ELEMENTS = 4000;
const SLICE_ELEMENTS = 250;
const MAX_MATCHES = 200;

/** The page type plus the path with every number masked: one key per kind of page. */
export function pageKeyFor(url: string | URL): string {
  let path = "";
  try {
    path = new URL(String(url), "https://brightspace.usc.edu").pathname.toLowerCase();
  } catch {
    // Unparseable: all such pages share the bare page-type key.
  }
  // Standalone numbers are ids (course, topic, user); "d2l" keeps its digit.
  // Anything outside the stored key's alphabet (`%`, `~`, `+`, ...) becomes
  // "_", or normalizeLearnedStore would drop the page on every read.
  const masked = path
    .replace(/(?<![a-z])\d+(?![a-z])/g, "#")
    .replace(/\/$/, "")
    .replace(/[^a-z0-9#/._-]/g, "_");
  return `${pageTypeForUrl(url)}:${masked}`;
}

/** Class names D2L generates per page (`d2l_3_13_188`) or that carry numbers are not stable. */
function stableClasses(element: Element): string[] {
  return Array.from(element.classList)
    .filter((name) => /^[a-z][a-z0-9_-]*$/i.test(name) && !/\d{2,}/.test(name) && !/^d2l_\d/.test(name) && !name.startsWith("cp-"))
    .slice(0, 3);
}

function step(element: Element): string | null {
  const classes = stableClasses(element);
  const tag = element.localName;
  if (!/^[a-z][a-z0-9-]*$/.test(tag) || !classes.length) {
    return null;
  }
  return `${tag}.${classes.join(".")}`;
}

/**
 * A structural selector for one element: its own tag and stable classes,
 * under at most two classed ancestors. Null when the element has nothing
 * stable to be named by, in which case it is left alone.
 */
export function signatureFor(element: Element): string | null {
  const own = step(element);
  if (!own) {
    return null;
  }
  const parts = [own];
  for (let parent = element.parentElement; parent && parts.length < 3; parent = parent.parentElement) {
    if (parent.localName === "body" || parent.localName === "html") {
      break;
    }
    const part = step(parent);
    if (part) {
      parts.unshift(part);
    }
  }
  return parts.join(" ");
}

/** Only selectors this file could have written are ever applied. */
export function isLearnedSelector(selector: unknown): selector is string {
  return typeof selector === "string" && selector.length <= 240 &&
    /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9_-]*){1,3}(?: [a-z][a-z0-9-]*(?:\.[a-z][a-z0-9_-]*){1,3}){0,2}$/i.test(selector);
}

export function normalizeLearnedStore(value: unknown): LearnedStore {
  const out: LearnedStore = {};
  if (!value || typeof value !== "object") {
    return out;
  }
  for (const [key, page] of Object.entries(value as Record<string, Partial<LearnedPage>>)) {
    if (!/^[a-z-]+:[a-z0-9#/._-]*$/.test(key) || !page || !Array.isArray(page.rules)) {
      continue;
    }
    const rules = page.rules
      .filter((rule): rule is LearnedRule =>
        Boolean(rule) && isLearnedSelector(rule.selector) && (rule.treatment === "clear" || rule.treatment === "ink"))
      .slice(0, MAX_RULES_PER_PAGE)
      .map((rule) => ({ selector: rule.selector, treatment: rule.treatment, misses: Number(rule.misses) || 0 }));
    out[key] = { rules, seenAt: Number(page.seenAt) || 0 };
  }
  return out;
}

/**
 * Folds one visit's findings into a page's rules: a rule seen again is
 * fresh, a rule that matched nothing ages, and an aged-out rule is dropped.
 */
export function mergeLearned(
  existing: readonly LearnedRule[],
  found: readonly Pick<LearnedRule, "selector" | "treatment">[],
  stillMatches: (selector: string) => boolean,
): LearnedRule[] {
  const next = new Map<string, LearnedRule>();
  for (const rule of existing) {
    const misses = stillMatches(rule.selector) ? 0 : rule.misses + 1;
    if (misses < MAX_MISSES) {
      next.set(`${rule.treatment}|${rule.selector}`, { ...rule, misses });
    }
  }
  for (const rule of found) {
    if (isLearnedSelector(rule.selector)) {
      next.set(`${rule.treatment}|${rule.selector}`, { selector: rule.selector, treatment: rule.treatment, misses: 0 });
    }
  }
  return [...next.values()].slice(0, MAX_RULES_PER_PAGE);
}

/** Keeps the most recently visited pages when the store is full. */
export function capLearnedStore(store: LearnedStore): LearnedStore {
  const keys = Object.keys(store);
  if (keys.length <= MAX_PAGES) {
    return store;
  }
  const keep = keys.sort((a, b) => store[b].seenAt - store[a].seenAt).slice(0, MAX_PAGES);
  return Object.fromEntries(keep.map((key) => [key, store[key]]));
}

export function learnedSurfaces(rules: readonly LearnedRule[]): SkinSurface[] {
  return rules.map((rule, index) => ({
    name: `learned-${rule.treatment}-${index + 1}`,
    pages: "all" as const,
    tones: ["dark"] as const,
    bestEffort: true,
    learned: true,
    selector: rule.selector,
    treatment: rule.treatment,
  }));
}

type Rgb = { r: number; g: number; b: number; alpha: number };

function readRgb(value: string): Rgb | null {
  const match = value.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  return match
    ? { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), alpha: Number(match[4] ?? 1) }
    : null;
}

const hex = ({ r, g, b }: Rgb): string =>
  `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

/** Never looked into: CourseView's own nodes, authored content, media, controls, frames. */
const SKIP = [
  "#courseview-root", "#courseview-native-root", "#courseview-overlay-root", "[data-courseview-owned]",
  "d2l-html-block", "iframe", "img", "svg", "canvas", "video", "picture",
  "input", "select", "textarea", "button", "nav", ".d2l-offscreen", "script", "style",
].join(",");

export type AuditFinding = Pick<LearnedRule, "selector" | "treatment">;

/**
 * One slice of the page walk. Returns the findings from this slice; call
 * again until `done`. Pure reads: computed styles and boxes, never text.
 */
export function auditSlice(
  walker: TreeWalker,
  view: Window,
  darkSurface: string,
  budget: { remaining: number },
  shouldYield: () => boolean,
): { findings: AuditFinding[]; done: boolean } {
  const findings: AuditFinding[] = [];
  let count = 0;
  let node = walker.nextNode();
  for (; node; node = walker.nextNode()) {
    const element = node as Element;
    budget.remaining -= 1;
    count += 1;
    const style = view.getComputedStyle(element);
    if (style.display !== "none" && style.visibility !== "hidden") {
      const fill = readRgb(style.backgroundColor);
      const box = element.getBoundingClientRect();
      const white = fill !== null && fill.alpha >= 0.9 &&
        0.2126 * fill.r + 0.7152 * fill.g + 0.0722 * fill.b >= 215;
      if (white && box.width >= 40 && box.height >= 40) {
        const selector = signatureFor(element);
        if (selector) {
          findings.push({ selector, treatment: "clear" });
        }
      } else if (hasOwnText(element) && box.width > 0 && box.height > 0) {
        const ink = readRgb(style.color);
        // Only neutral (gray) ink is corrected: a red "Overdue" keeps its meaning.
        if (ink && ink.alpha >= 0.6 && Math.max(ink.r, ink.g, ink.b) - Math.min(ink.r, ink.g, ink.b) <= 48 &&
          contrastBetween(hex(ink), surfaceBehind(element, view, darkSurface)) < 3) {
          const selector = signatureFor(element);
          if (selector) {
            findings.push({ selector, treatment: "ink" });
          }
        }
      }
    }
    if (budget.remaining <= 0 || count >= SLICE_ELEMENTS || shouldYield()) {
      return { findings, done: budget.remaining <= 0 };
    }
  }
  return { findings, done: true };
}

function hasOwnText(element: Element): boolean {
  for (let child = element.firstChild; child; child = child.nextSibling) {
    // Presence only: the characters themselves are never read out or stored.
    if (child.nodeType === 3 && /\S/.test((child as Text).data)) {
      return true;
    }
  }
  return false;
}

/** The nearest opaque background behind an element; white boxes count as the dark surface they will become. */
function surfaceBehind(element: Element, view: Window, darkSurface: string): string {
  for (let current: Element | null = element; current && current.localName !== "html"; current = current.parentElement) {
    const fill = readRgb(view.getComputedStyle(current).backgroundColor);
    if (fill && fill.alpha >= 0.9) {
      const white = 0.2126 * fill.r + 0.7152 * fill.g + 0.0722 * fill.b >= 215;
      return white ? darkSurface : hex(fill);
    }
  }
  return darkSurface;
}

export function createAuditWalker(doc: Document): TreeWalker | null {
  const view = doc.defaultView;
  if (!doc.body || !view) {
    return null;
  }
  return doc.createTreeWalker(doc.body, view.NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => (node as Element).matches(SKIP)
      ? view.NodeFilter.FILTER_REJECT
      : view.NodeFilter.FILTER_ACCEPT,
  });
}

type IdleDeadline = { timeRemaining(): number };

/** Loads what was learned for this kind of page, then learns more when the page is idle. */
export class AutoFit {
  private pageKey = "";
  private rules: LearnedRule[] = [];
  private stopped = false;
  private handle = 0;
  private handleIsIdle = false;
  private passes = 0;
  /** Bumped whenever the page or its rules are dropped, so queued work for the old state stops. */
  private generation = 0;

  constructor(
    private readonly doc: Document,
    private readonly darkSurface: () => string,
    private readonly onRules: (surfaces: SkinSurface[]) => void,
  ) {}

  /** Call whenever the dark skin renders; cheap when the page kind is unchanged. */
  ensure(url: string): void {
    const key = pageKeyFor(url);
    if (this.stopped || key === this.pageKey) {
      return;
    }
    const hadRules = this.rules.length > 0;
    const generation = this.forget();
    this.pageKey = key;
    if (hadRules) {
      // A different kind of page: the last page's fixes don't belong here.
      this.onRules([]);
    }
    const use = (store: LearnedStore) => {
      if (this.stopped || generation !== this.generation) {
        return;
      }
      this.rules = store[key]?.rules ?? [];
      if (this.rules.length) {
        this.onRules(learnedSurfaces(this.rules));
      }
      this.schedule();
    };
    if (primed) {
      const store = primed;
      primed = null;
      use(store);
      return;
    }
    void this.read().then(use);
  }

  /** The student asked to forget what was learned. */
  reset(): void {
    this.forget();
    this.onRules([]);
  }

  /**
   * The page is no longer dark. A look queued while it was dark must not
   * measure the light page: every stock white box would be learned as a fix.
   */
  pause(): void {
    this.forget();
  }

  stop(): void {
    this.stopped = true;
    this.forget();
  }

  /** Drops this page's state and cancels queued work. Returns the new generation. */
  private forget(): number {
    this.cancel();
    this.pageKey = "";
    this.rules = [];
    this.passes = 0;
    this.generation += 1;
    return this.generation;
  }

  private async read(): Promise<LearnedStore> {
    try {
      return normalizeLearnedStore((await extensionLocalGet(LEARNED_KEY))[LEARNED_KEY]);
    } catch {
      return {};
    }
  }

  private cancel(): void {
    const view = this.doc.defaultView as (Window & { cancelIdleCallback?: (handle: number) => void }) | null;
    if (this.handle) {
      // Timer and idle ids are separate sequences: cancel only the right kind.
      if (this.handleIsIdle) {
        view?.cancelIdleCallback?.(this.handle);
      } else {
        view?.clearTimeout(this.handle);
      }
      this.handle = 0;
    }
  }

  private idle(run: (deadline?: IdleDeadline) => void): void {
    const view = this.doc.defaultView as
      | (Window & { requestIdleCallback?: (callback: (deadline: IdleDeadline) => void, options?: { timeout: number }) => number })
      | null;
    if (!view) {
      return;
    }
    this.handleIsIdle = Boolean(view.requestIdleCallback);
    this.handle = view.requestIdleCallback
      ? view.requestIdleCallback(run, { timeout: 4000 })
      : view.setTimeout(() => run(), 600);
  }

  /**
   * Two passes per page load: one once the page has settled, and one more
   * after the first fixes are applied (clearing a white box can reveal dark
   * text that was readable on it).
   */
  private schedule(): void {
    if (this.stopped || this.passes >= 2) {
      return;
    }
    const key = this.pageKey;
    const generation = this.generation;
    const begin = (): void => {
      const walker = createAuditWalker(this.doc);
      const view = this.doc.defaultView;
      if (!walker || !view || this.stopped || generation !== this.generation) {
        return;
      }
      const found = new Map<string, AuditFinding>();
      const budget = { remaining: MAX_ELEMENTS };
      const slice = (deadline?: IdleDeadline): void => {
        if (this.stopped || generation !== this.generation) {
          return;
        }
        const { findings, done } = auditSlice(
          walker, view, this.darkSurface(), budget,
          () => (deadline ? deadline.timeRemaining() < 2 : false),
        );
        for (const finding of findings) {
          found.set(`${finding.treatment}|${finding.selector}`, finding);
        }
        if (!done) {
          this.idle(slice);
          return;
        }
        void this.finish(key, generation, [...found.values()]);
      };
      this.idle(slice);
    };
    const queueWhenReady = (): void => {
      if (this.stopped || generation !== this.generation) {
        return;
      }
      if (this.doc.readyState === "complete") {
        this.idle(begin);
      } else {
        this.doc.defaultView?.addEventListener("load", () => {
          if (!this.stopped && generation === this.generation) {
            this.idle(begin);
          }
        }, { once: true });
      }
    };
    // Already-learned fixes apply immediately during prerendering, but auditing
    // and writing new fixes wait until the page is actually shown.
    void whenActivated(this.doc).then(queueWhenReady);
  }

  private async finish(key: string, generation: number, found: AuditFinding[]): Promise<void> {
    this.passes += 1;
    const usable = found.filter(({ selector }) => {
      try {
        const matches = this.doc.querySelectorAll(selector).length;
        return matches > 0 && matches <= MAX_MATCHES;
      } catch {
        return false;
      }
    });
    const before = JSON.stringify(this.rules);
    const merged = mergeLearned(this.rules, usable, (selector) => {
      try {
        return this.doc.querySelector(selector) !== null;
      } catch {
        return false;
      }
    });
    if (this.stopped || generation !== this.generation) {
      return;
    }
    this.rules = merged;
    if (JSON.stringify(merged) !== before) {
      const store = await this.read();
      if (merged.length) {
        store[key] = { rules: merged, seenAt: Date.now() };
      } else {
        delete store[key];
      }
      await extensionLocalSet({ [LEARNED_KEY]: capLearnedStore(store) }).catch(() => undefined);
      if (this.stopped || generation !== this.generation) {
        return;
      }
      this.onRules(learnedSurfaces(merged));
      if (usable.length) {
        this.schedule();
      }
    }
  }
}

export async function forgetLearnedFixes(): Promise<void> {
  await extensionLocalRemove(LEARNED_KEY);
}
