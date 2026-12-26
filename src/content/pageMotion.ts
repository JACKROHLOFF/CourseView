/**
 * A soft crossfade between Brightspace pages instead of the stock swap.
 *
 * Chrome's cross-document view transitions keep the old page on screen
 * until the new one can render, then fade between the two. Both pages have
 * to opt in, so the document_start script adds the rule on every page while
 * the Brightspace skin is on (the paint hint marks that). It is CSS only:
 * the old page stays fully interactive until it is replaced, and the
 * transition's overlay never takes pointer events.
 *
 * Exits are shorter than entrances, the same rule as the rest of the motion
 * system (src/lib/motion.ts: FALL out, the fade curve in). Reduced motion
 * keeps the stock swap. Reloads skip the fade.
 *
 * Dependency-free on purpose: the document_start entry imports it.
 */
export const PAGE_MOTION_STYLE_ID = "courseview-page-motion";
export const PAGE_TRANSITION_TYPE = "cp-page";

/** Kept in step with FALL and FADE in src/lib/motion.ts (asserted in tests). */
export const PAGE_OUT = { durationMs: 90, easing: "cubic-bezier(0.32, 0, 0.67, 0)" } as const;
export const PAGE_IN = { durationMs: 130, easing: "cubic-bezier(0.25, 0.1, 0.25, 1)" } as const;

export function pageMotionCss(): string {
  const active = `html:active-view-transition-type(${PAGE_TRANSITION_TYPE})`;
  const outDelayMs = Math.max(0, PAGE_IN.durationMs - PAGE_OUT.durationMs);
  return `@media (prefers-reduced-motion: no-preference) {
  @view-transition { navigation: auto; types: ${PAGE_TRANSITION_TYPE}; }
  ${active}::view-transition,
  ${active}::view-transition-group(root),
  ${active}::view-transition-image-pair(root),
  ${active}::view-transition-old(root),
  ${active}::view-transition-new(root) { pointer-events: none; }
  ${active}::view-transition-group(root) { animation-duration: ${PAGE_IN.durationMs}ms; }
  ${active}::view-transition-old(root),
  ${active}::view-transition-new(root) { mix-blend-mode: normal; }
  ${active}::view-transition-old(root) { animation: ${PAGE_OUT.durationMs}ms ${PAGE_OUT.easing} ${outDelayMs}ms both cp-page-out; }
  ${active}::view-transition-new(root) { animation: ${PAGE_IN.durationMs}ms ${PAGE_IN.easing} both cp-page-in; }
  @keyframes cp-page-out { to { opacity: 0; } }
  @keyframes cp-page-in { from { opacity: 0; } }
}`;
}

type RevealEvent = Event & { viewTransition?: { skipTransition(): void } | null };
type NavigationWithActivation = { activation?: { navigationType?: string } | null };

export function installPageMotion(doc: Document = document): HTMLStyleElement | null {
  const html = doc.documentElement;
  const win = doc.defaultView;
  if (!html || !win || doc.getElementById(PAGE_MOTION_STYLE_ID)) {
    return null;
  }
  const style = doc.createElement("style");
  style.id = PAGE_MOTION_STYLE_ID;
  style.textContent = pageMotionCss();
  (doc.head ?? html).appendChild(style);
  // Reloads are the same page again, and Back/Forward already carries the
  // browser's own traversal feel (including trackpad swipe on macOS): no fade.
  win.addEventListener("pagereveal", (event) => {
    const reveal = event as RevealEvent;
    const navigation = (win as Window & { navigation?: NavigationWithActivation }).navigation;
    const navType = navigation?.activation?.navigationType;
    if (reveal.viewTransition && (navType === "reload" || navType === "traverse")) {
      reveal.viewTransition.skipTransition();
    }
  });
  return style;
}
