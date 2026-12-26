import type { AppearanceMode } from "@/lib/config";
import type { ThemeTone } from "@/lib/theme";
import { SKIN_LAYER } from "./constants";

/**
 * A first-paint hint for the skin.
 *
 * The skin's settings live in chrome.storage, which can only be read
 * asynchronously, so a page could paint once in stock white before the skin
 * arrived. This keeps three values in Brightspace's own localStorage (which
 * a content script can read synchronously at document_start): the appearance
 * mode and the page color for each tone. Nothing else is ever written there,
 * and the key is removed when the skin is turned off.
 *
 * The hint only paints the page background and sets `color-scheme`. The full
 * stylesheet replaces it as soon as the real settings arrive.
 */
export const PAINT_HINT_KEY = "courseview:paint";
export const PAINT_HINT_STYLE_ID = "courseview-skin-hint";

export type PaintHint = {
  v: 1;
  mode: AppearanceMode;
  light: string;
  dark: string;
};

const HEX = /^#[0-9a-f]{6}$/i;

function storageOf(doc: Document): Storage | null {
  try {
    return doc.defaultView?.localStorage ?? null;
  } catch {
    // Blocked storage (privacy settings): the skin just starts a moment later.
    return null;
  }
}

export function readPaintHint(doc: Document = document): PaintHint | null {
  try {
    const raw = storageOf(doc)?.getItem(PAINT_HINT_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<PaintHint>) : null;
    if (
      value?.v === 1 &&
      (value.mode === "auto" || value.mode === "light" || value.mode === "dark") &&
      typeof value.light === "string" && HEX.test(value.light) &&
      typeof value.dark === "string" && HEX.test(value.dark)
    ) {
      return { v: 1, mode: value.mode, light: value.light, dark: value.dark };
    }
  } catch {
    // Not ours, or damaged: ignore it.
  }
  return null;
}

/** Keeps the stored hint in step with the settings; removes it when the skin is off. */
export function writePaintHint(hint: PaintHint | null, doc: Document = document): void {
  const storage = storageOf(doc);
  if (!storage) {
    return;
  }
  try {
    if (!hint) {
      storage.removeItem(PAINT_HINT_KEY);
      return;
    }
    const next = JSON.stringify(hint);
    if (storage.getItem(PAINT_HINT_KEY) !== next) {
      storage.setItem(PAINT_HINT_KEY, next);
    }
  } catch {
    // Full or blocked storage: no hint, nothing else changes.
  }
}

export function paintHintTone(hint: PaintHint, prefersDark: boolean): ThemeTone {
  return hint.mode === "auto" ? (prefersDark ? "dark" : "light") : hint.mode;
}

/**
 * Paints the hinted page color. `clearBody` also clears Brightspace's white
 * body so the color shows; pass false where the skin leaves the body stock.
 */
export function applyPaintHint(
  doc: Document,
  hint: PaintHint,
  prefersDark: boolean,
  clearBody: boolean,
): HTMLStyleElement | null {
  const html = doc.documentElement;
  if (!html || doc.getElementById(PAINT_HINT_STYLE_ID)) {
    return null;
  }
  const tone = paintHintTone(hint, prefersDark);
  const style = doc.createElement("style");
  style.id = PAINT_HINT_STYLE_ID;
  style.textContent = `@layer ${SKIN_LAYER} {
  html { background-color: ${hint[tone]} !important; color-scheme: ${tone} !important; }${clearBody
    ? "\n  body { background-color: transparent !important; }"
    : ""}
}`;
  (doc.head ?? html).appendChild(style);
  return style;
}

export function removePaintHint(doc: Document = document): void {
  doc.getElementById(PAINT_HINT_STYLE_ID)?.remove();
}
