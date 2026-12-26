import { FADE, prefersReducedMotion } from "./motion";

export const THEME_TRANSITION_MS = 320;
export const THEME_TRANSITION_STYLE_ID = "courseview-theme-transition";
const ACTIVE = "data-cp-theme-changing";
const REVEALING = "data-cp-theme-revealing";
type Transition = { finished: Promise<void>; ready?: Promise<void>; updateCallbackDone?: Promise<void>; skipTransition(): void };
type ThemeDocument = Document & { startViewTransition?: (update: () => void) => Transition };
type State = { pending: Map<object, () => void>; frame: number; applying: boolean; transition?: Transition; style?: HTMLStyleElement };
const states = new WeakMap<Document, State>();
const COLOR_PROPERTY = /^(?:color|background(?:-color|-image)?|(?:border(?:-(?:top|right|bottom|left|inline(?:-start|-end)?|block(?:-start|-end)?))?|outline|text-decoration|column-rule)-color|fill|stroke|box-shadow|text-shadow)$/;

function animationRoots(doc: Document): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [doc];
  const view = doc.defaultView;
  if (!view) return roots;
  // Document.getAnimations excludes shadow trees. This one walk happens only
  // during a user-requested tone flip, never on load or while tuning sliders.
  for (let index = 0; index < roots.length; index++) {
    const root = roots[index];
    const walker = doc.createTreeWalker(root, view.NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const shadow = (node as Element).shadowRoot;
      if (shadow) roots.push(shadow);
    }
  }
  return roots;
}

function animationsIn(roots: Array<Document | ShadowRoot>): Set<Animation> {
  return new Set(roots.flatMap(root => root.getAnimations?.() ?? []));
}

/** Settle only new palette transitions; existing hover and physical motion keep running. */
function finishPaletteTransitions(roots: Array<Document | ShadowRoot>, previous: Set<Animation>): void {
  const animations = animationsIn(roots);
  for (const animation of animations) {
    if (previous.has(animation)) continue;
    const property = (animation as CSSTransition).transitionProperty;
    if (typeof property === "string" && COLOR_PROPERTY.test(property)) {
      try { animation.finish(); } catch { /* A detached or cancelled effect needs no settling. */ }
    }
  }
}

function clean(doc: Document, state: State): void {
  if (state.transition || state.pending.size || state.frame) return;
  state.style?.remove(); state.style = undefined;
  doc.documentElement.removeAttribute(ACTIVE);
  doc.documentElement.removeAttribute(REVEALING);
}

function install(doc: Document, state: State): void {
  if (!state.style) {
    const style = doc.createElement("style");
    style.id = THEME_TRANSITION_STYLE_ID;
    style.textContent = `
@keyframes cp-theme-hide { from { opacity: 1; } to { opacity: 0; } }
:root[${ACTIVE}][${REVEALING}] { view-transition-name: none !important; }
:root[${ACTIVE}]::view-transition,
:root[${ACTIVE}]::view-transition-group(root),
:root[${ACTIVE}]::view-transition-image-pair(root),
:root[${ACTIVE}]::view-transition-old(root),
:root[${ACTIVE}]::view-transition-new(root) { pointer-events: none !important; }
:root[${ACTIVE}]::view-transition-group(root) { animation: none !important; }
:root[${ACTIVE}]::view-transition-new(root) { animation: none !important; }
:root[${ACTIVE}]::view-transition-old(root) {
  animation: cp-theme-hide ${THEME_TRANSITION_MS}ms ${FADE.easing} both !important;
  mix-blend-mode: normal !important;
}
@media (prefers-reduced-motion: reduce) {
  :root[${ACTIVE}]::view-transition-old(root) { animation: none !important; }
}`;
    (doc.head ?? doc.documentElement).appendChild(style);
    state.style = style;
  }
  doc.documentElement.setAttribute(ACTIVE, "");
}

function flush(doc: Document, state: State): void {
  const updates = [...state.pending.values()]; state.pending.clear();
  state.applying = true;
  try { for (const update of updates) update(); }
  finally { state.applying = false; }
}

function begin(doc: Document, state: State): void {
  state.frame = 0;
  if (!state.pending.size) { clean(doc, state); return; }
  state.transition?.skipTransition();
  doc.documentElement.removeAttribute(REVEALING);
  install(doc, state);
  try {
    const transition = (doc as ThemeDocument).startViewTransition!(() => {
      const roots = animationRoots(doc);
      const previous = animationsIn(roots);
      flush(doc, state);
      finishPaletteTransitions(roots, previous);
      // Capture the old page only. The new DOM stays live and hit-testable;
      // capturing the new root makes Chromium route clicks to <html>.
      doc.documentElement.setAttribute(REVEALING, "");
    });
    state.transition = transition;
    void transition.ready?.catch(() => undefined);
    void transition.updateCallbackDone?.catch(() => undefined);
    void transition.finished.catch(() => undefined).finally(() => {
      if (state.transition !== transition) return;
      state.transition = undefined;
      // Capture can abort before invoking its update callback. The latest
      // requested appearance still has to be applied and released.
      if (state.pending.size && !state.frame) flush(doc, state);
      clean(doc, state);
    });
  } catch {
    // Unsupported capture states must never prevent the requested tone change.
    state.transition = undefined;
    flush(doc, state); clean(doc, state);
  }
}

/** Batch one tone change across the page, open components, and React-owned hosts. */
export function updateTheme(doc: Document, owner: object, update: () => void, animate: boolean): void {
  const state = states.get(doc);
  if (state?.applying) { update(); return; }
  const supported = Boolean(doc.defaultView?.requestAnimationFrame) && typeof (doc as ThemeDocument).startViewTransition === "function" &&
    !prefersReducedMotion(doc.defaultView ?? undefined) && doc.visibilityState !== "hidden";
  if (!supported) {
    if (state) {
      if (state.frame) doc.defaultView?.cancelAnimationFrame(state.frame);
      state.frame = 0; state.transition?.skipTransition();
      if (state.pending.size) flush(doc, state);
    }
    update();
    if (state) clean(doc, state);
    return;
  }
  if (!animate && !state?.pending.size) { update(); return; }
  const current: State = state ?? { pending: new Map(), frame: 0, applying: false };
  states.set(doc, current);
  current.pending.set(owner, update);
  if (current.frame) return;
  // Leave a render opportunity for settings effects and newly mounted editor
  // hosts, then capture all their final token writes in the same transaction.
  current.frame = doc.defaultView!.requestAnimationFrame(() => {
    current.frame = doc.defaultView!.requestAnimationFrame(() => begin(doc, current));
  });
}

export function cancelThemeUpdate(doc: Document, owner: object): void {
  const state = states.get(doc);
  if (!state) return;
  state.pending.delete(owner);
  if (!state.pending.size && state.frame) { doc.defaultView?.cancelAnimationFrame(state.frame); state.frame = 0; }
  clean(doc, state);
}
