/**
 * Chrome speculation rules, managed for Brightspace.
 *
 * Independent `<script type="speculationrules">` elements keep each active
 * speculation isolated (rules cannot be edited in place; removing one
 * element cancels only what it started):
 *
 *   native           Brightspace's light-DOM hub links, prerendered on
 *                    hover or press ("moderate").
 *   intent:<url>     Up to three independent per-URL prerender elements
 *                    (LRU) for CourseView's shadow-root links and
 *                    Brightspace's shadow-DOM links. Re-hovering an active
 *                    URL touches nothing in the DOM, so a ready or
 *                    in-flight prerender is never interrupted.
 *   guess-prerender  At most one dominant habitual next page, prerendered
 *                    after the page settles.
 *   guess-prefetch   Up to three habitual next pages, prefetched only (HTML,
 *                    no scripts run); Chrome upgrades a ready prefetch to a
 *                    prerender on hover with zero second server round-trip.
 *
 * Only URLs that pass `preloadTarget` (src/lib/brightspaceRoutes.ts) are
 * ever listed, and the current page (compared canonically across redirect
 * entrypoints and query variants like `isprv=0`) is never preloaded. If
 * Brightspace's security policy blocks inline rules, the manager switches
 * itself off and removes everything.
 */
import { preloadTarget, samePreloadPage } from "@/lib/brightspaceRoutes";

const OWNED = "data-courseview-owned";
export const MAX_INTENTS = 3;
export const MAX_GUESS_PRERENDERS = 1;
export const MAX_GUESS_PREFETCHES = 3;

type StaticKind = "native" | "guess-prerender" | "guess-prefetch";
export type GuessInput = string[] | { prerender?: string[]; prefetch?: string[] };
export type SpeculationLogger = (event: string, details?: Record<string, unknown>) => void;

/** URL-pattern paths for hub pages as Brightspace writes them in light DOM. */
const NATIVE_PATTERNS: Array<{ pathname: string; search?: string }> = [
  { pathname: "/d2l/home" },
  { pathname: "/d2l/home/" },
  { pathname: "/d2l/lp/ouHome/defaultHome.d2l" },
  { pathname: "/d2l/home/:id(\\d+)" },
  { pathname: "/d2l/home/:id(\\d+)/" },
  { pathname: "/d2l/lms/grades/my_grades/main.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/grades/index.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/dropbox/user/folders_list.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/dropbox/user/folders_list.d2l", search: "ou=:ou(\\d+)&isprv=0" },
  { pathname: "/d2l/lms/dropbox/dropbox.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/le/content/:id(\\d+)/Home" },
  { pathname: "/d2l/le/content/:id(\\d+)/home" },
  { pathname: "/d2l/le/:id(\\d+)/discussions/List" },
  { pathname: "/d2l/le/:id(\\d+)/discussions/list" },
  { pathname: "/d2l/le/calendar/:id(\\d+)" },
  { pathname: "/d2l/lms/news/main.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/quizzing/quizzing.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/quizzing/user/quizzes_list.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/group/group_list.d2l", search: "ou=:ou(\\d+)" },
  { pathname: "/d2l/lms/group/user_group_list.d2l", search: "ou=:ou(\\d+)" },
];

export function nativeRules(): object {
  return {
    prerender: [{
      source: "document",
      where: {
        and: [
          { or: NATIVE_PATTERNS.map((pattern) => ({ href_matches: { search: "", hash: "", ...pattern } })) },
          { not: { selector_matches: "[target=_blank], [download], [rel~=nofollow]" } },
        ],
      },
      eagerness: "moderate",
    }],
  };
}

export function listRules(action: "prerender" | "prefetch", urls: string[]): object {
  return { [action]: [{ source: "list", urls, eagerness: "immediate" }] };
}

export function speculationSupported(doc: Document): boolean {
  const Script = doc.defaultView?.HTMLScriptElement as (typeof HTMLScriptElement & { supports?: (type: string) => boolean }) | undefined;
  return typeof Script?.supports === "function" && Script.supports("speculationrules");
}

export class SpeculationRules {
  private readonly staticScripts = new Map<StaticKind, HTMLScriptElement>();
  private readonly intentScripts = new Map<string, HTMLScriptElement>();
  private guessPrerenders: string[] = [];
  private guessPrefetches: string[] = [];
  private off = false;
  private recentlyWrote = false;
  private cspWindowTimer = 0;
  private readonly onViolation = (event: SecurityPolicyViolationEvent) => {
    // Report-Only headers do not block execution; never shut down on them.
    if (event.disposition === "report") return;
    const inline = event.blockedURI === "inline" || event.blockedURI === "";
    const scriptDirective = /^script-src/.test(event.effectiveDirective || event.violatedDirective || "");
    if (!inline || !scriptDirective) return;
    const sample = event.sample || "";
    // Chrome populates `sample` only when the CSP includes `'report-sample'`.
    // When empty, match violations triggered right as we appended a rule script.
    const ours = sample ? /^\{"pre(?:render|fetch)"/.test(sample) : this.recentlyWrote;
    if (ours) {
      this.log?.("csp-blocked", { directive: event.effectiveDirective || event.violatedDirective });
      this.stop();
    }
  };

  constructor(
    private readonly doc: Document,
    private readonly origin: string,
    private log?: SpeculationLogger,
  ) {
    this.off = !speculationSupported(doc);
    if (!this.off) doc.addEventListener("securitypolicyviolation", this.onViolation);
  }

  get active(): boolean {
    return !this.off;
  }

  setLogger(log?: SpeculationLogger): void {
    this.log = log;
  }

  /** Brightspace's own light-DOM hub links, on hover or press. */
  watchNativeLinks(): void {
    if (!this.off && !this.staticScripts.has("native")) {
      this.writeStatic("native", nativeRules());
    }
  }

  /**
   * The student is about to open `href`: prerender it (up to MAX_INTENTS
   * concurrent LRU slots, each in its own script element so adding or
   * re-hovering one URL never cancels another).
   */
  intend(href: string): boolean {
    const target = this.off ? null : preloadTarget(href, this.origin);
    if (!target) return false;
    const here = preloadTarget(this.doc.location.href, this.origin);
    if (target.url === this.doc.location.href || samePreloadPage(target, here)) return false;

    const existing = this.intentScripts.get(target.url);
    if (existing) {
      // Refresh LRU position without touching the DOM.
      this.intentScripts.delete(target.url);
      this.intentScripts.set(target.url, existing);
      return false;
    }

    while (this.intentScripts.size >= MAX_INTENTS) {
      const oldest = this.intentScripts.keys().next().value;
      if (!oldest) break;
      this.intentScripts.get(oldest)?.remove();
      this.intentScripts.delete(oldest);
    }

    const script = this.appendScript(listRules("prerender", [target.url]));
    this.intentScripts.set(target.url, script);
    this.log?.("intent-prerender", { page: target.page, activeIntents: this.intentScripts.size });
    return true;
  }

  /** Likely next pages: optional top prerender + HTML-only prefetches. */
  guess(input: GuessInput): void {
    if (this.off) return;
    const rawPrerender = Array.isArray(input) ? [] : (input.prerender ?? []);
    const rawPrefetch = Array.isArray(input) ? input : (input.prefetch ?? []);
    const here = preloadTarget(this.doc.location.href, this.origin);
    const keep = (hrefs: string[], limit: number, exclude: Set<string>): string[] => {
      const out: string[] = [];
      for (const href of hrefs) {
        const target = preloadTarget(href, this.origin);
        if (!target || target.url === this.doc.location.href || samePreloadPage(target, here)) continue;
        if (exclude.has(target.url)) continue;
        exclude.add(target.url);
        out.push(target.url);
        if (out.length >= limit) break;
      }
      return out;
    };

    const seen = new Set<string>();
    const prerenders = keep(rawPrerender, MAX_GUESS_PRERENDERS, seen);
    const prefetches = keep(rawPrefetch, MAX_GUESS_PREFETCHES, seen);

    if (prerenders.join("\n") !== this.guessPrerenders.join("\n")) {
      this.guessPrerenders = prerenders;
      if (prerenders.length) this.writeStatic("guess-prerender", listRules("prerender", prerenders));
      else this.removeStatic("guess-prerender");
    }
    if (prefetches.join("\n") !== this.guessPrefetches.join("\n")) {
      this.guessPrefetches = prefetches;
      if (prefetches.length) this.writeStatic("guess-prefetch", listRules("prefetch", prefetches));
      else this.removeStatic("guess-prefetch");
    }
  }

  /** Withdraw everything (Brightspace asked CourseView to slow down, or the setting was turned off). */
  clear(): void {
    this.guessPrerenders = [];
    this.guessPrefetches = [];
    for (const kind of [...this.staticScripts.keys()]) this.removeStatic(kind);
    for (const script of this.intentScripts.values()) script.remove();
    this.intentScripts.clear();
  }

  stop(): void {
    this.clear();
    this.off = true;
    this.recentlyWrote = false;
    this.doc.defaultView?.clearTimeout(this.cspWindowTimer);
    this.cspWindowTimer = 0;
    this.doc.removeEventListener("securitypolicyviolation", this.onViolation);
  }

  private writeStatic(kind: StaticKind, rules: object): void {
    this.removeStatic(kind);
    this.staticScripts.set(kind, this.appendScript(rules));
  }

  private removeStatic(kind: StaticKind): void {
    this.staticScripts.get(kind)?.remove();
    this.staticScripts.delete(kind);
  }

  private appendScript(rules: object): HTMLScriptElement {
    const script = this.doc.createElement("script");
    script.type = "speculationrules";
    script.setAttribute(OWNED, "");
    script.textContent = JSON.stringify(rules);
    this.recentlyWrote = true;
    this.doc.defaultView?.clearTimeout(this.cspWindowTimer);
    (this.doc.head ?? this.doc.documentElement).append(script);
    // Keep the CSP attribution window open through the queued violation task.
    this.cspWindowTimer = this.doc.defaultView?.setTimeout(() => {
      this.recentlyWrote = false;
      this.cspWindowTimer = 0;
    }, 0) ?? 0;
    return script;
  }
}
