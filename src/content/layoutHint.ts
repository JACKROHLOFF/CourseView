/**
 * Space reservation for the CourseView panel, so Brightspace's content does
 * not jump down when the strip or dashboard arrives after first paint.
 *
 * The panel mounts at document_end, after Brightspace has already painted
 * its main column. The document_start script reads the height the panel had
 * the last time this kind of page was shown at this width (kept in
 * Brightspace's localStorage, like the paint hint) and holds that space open
 * with a pseudo-element where the panel will go. When the panel mounts it
 * takes the space over in the same frame, so nothing moves. A wrong guess
 * costs one small correction instead of the full panel height.
 *
 * Dependency-free on purpose: the document_start entry imports it.
 */
export const LAYOUT_HINT_KEY = "courseview:layout";
export const LAYOUT_HINT_STYLE_ID = "courseview-layout-hint";
/** Set on <html> once the panel's host owns the space. */
export const PANEL_MOUNTED_ATTRIBUTE = "data-cp-panel-mounted";

/**
 * The panel's container (matching `findNativeInsertionParent` priority):
 * `.d2l-page-main-padding` on most pages, and `.d2l-page-main` on pages
 * without it (such as Content Home).
 */
const RESERVED_PARENT = ":is(.d2l-page-main-padding, .d2l-page-main:not(:has(.d2l-page-main-padding)))";
const MAX_SLOTS = 24;
const MAX_HEIGHT = 1600;

export type PanelSpace = { h: number; mb: number };
type LayoutHint = { v: 1; slots: Record<string, PanelSpace & { t: number }> };

function storageOf(win: Window): Storage | null {
  try {
    return win.localStorage;
  } catch {
    return null;
  }
}

/**
 * Which panel a page shows and how wide it is. Course pages show the strip,
 * everything else the dashboard; a 160px width bucket keeps wrapped and
 * unwrapped layouts apart. Calendar event details insert elsewhere: no slot.
 */
export function panelSlot(href: string, width: number): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const path = url.pathname.toLowerCase();
  if (!path.startsWith("/d2l/") || /\/d2l\/le\/calendar\/[^/]+\/event\/[^/]+\/detailsview\/?$/.test(path)) {
    return null;
  }
  const course =
    url.searchParams.has("ou") ||
    /\/d2l\/home\/\d+|\/d2l\/le\/content\/\d+|\/d2l\/le\/calendar\/\d+|\/d2l\/le\/userprogress\/\d+\/\d+|\/d2l\/le\/(?:\d+(?:\.\d+)*\/)?\d+\/discussions/.test(path);
  return `${course ? "course" : "page"}:${Math.max(1, Math.round(width / 160))}`;
}

function readHint(win: Window): LayoutHint | null {
  try {
    const raw = storageOf(win)?.getItem(LAYOUT_HINT_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<LayoutHint>) : null;
    return value?.v === 1 && value.slots && typeof value.slots === "object" ? (value as LayoutHint) : null;
  } catch {
    return null;
  }
}

function valid(space: unknown): space is PanelSpace {
  const value = space as PanelSpace | null;
  return Boolean(value) &&
    Number.isFinite(value!.h) && value!.h >= 0 && value!.h <= MAX_HEIGHT &&
    Number.isFinite(value!.mb) && value!.mb >= 0 && value!.mb <= 64;
}

export function readPanelSpace(slot: string, win: Window = window): PanelSpace | null {
  const space = readHint(win)?.slots[slot];
  return valid(space) && space.h > 0 ? { h: space.h, mb: space.mb } : null;
}

/** Remembers the panel's settled size for this slot (no-op when unchanged). */
export function writePanelSpace(slot: string, space: PanelSpace, win: Window = window): void {
  const storage = storageOf(win);
  if (!storage || !valid(space)) {
    return;
  }
  const rounded = { h: Math.round(space.h), mb: Math.round(space.mb) };
  const hint = readHint(win) ?? { v: 1 as const, slots: {} };
  const previous = hint.slots[slot];
  if (previous && previous.h === rounded.h && previous.mb === rounded.mb) {
    return;
  }
  hint.slots[slot] = { ...rounded, t: Date.now() };
  const slots = Object.entries(hint.slots).sort((a, b) => (b[1].t ?? 0) - (a[1].t ?? 0)).slice(0, MAX_SLOTS);
  try {
    storage.setItem(LAYOUT_HINT_KEY, JSON.stringify({ v: 1, slots: Object.fromEntries(slots) }));
  } catch {
    // Full or blocked storage: the next load just reserves nothing.
  }
}

export function layoutHintCss(space: PanelSpace): string {
  return `html:not([${PANEL_MOUNTED_ATTRIBUTE}]) ${RESERVED_PARENT}::before {
  content: "";
  display: block;
  block-size: ${Math.round(space.h)}px;
  margin-block-end: ${Math.round(space.mb)}px;
}`;
}

/** document_start: hold the panel's last known space open. */
export function applyLayoutHint(doc: Document = document): HTMLStyleElement | null {
  const win = doc.defaultView;
  const html = doc.documentElement;
  if (!win || !html || doc.getElementById(LAYOUT_HINT_STYLE_ID)) {
    return null;
  }
  const slot = panelSlot(win.location.href, win.innerWidth);
  const space = slot ? readPanelSpace(slot, win) : null;
  if (!space) {
    return null;
  }
  const style = doc.createElement("style");
  style.id = LAYOUT_HINT_STYLE_ID;
  style.textContent = layoutHintCss(space);
  (doc.head ?? html).appendChild(style);
  return style;
}

/** The host owns the space now; the reservation can go. */
export function releaseLayoutHint(doc: Document = document): void {
  doc.documentElement?.setAttribute(PANEL_MOUNTED_ATTRIBUTE, "");
  doc.getElementById(LAYOUT_HINT_STYLE_ID)?.remove();
}
