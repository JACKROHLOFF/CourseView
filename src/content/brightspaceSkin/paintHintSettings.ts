import type { AppearanceSettings } from "@/lib/config";
import { skinColorsFor } from "./tokens";
import { writePaintHint, type PaintHint } from "./paintHint";

let cachedKey = "";
let cachedHint: PaintHint | null = null;

export function paintHintFor(appearance: AppearanceSettings): PaintHint | null {
  if (appearance.brightspace?.enabled !== true) {
    return null;
  }
  return {
    v: 1,
    // Brightspace can have its own tone; the hint only needs the outcome.
    mode: appearance.brightspace.tone === "light" || appearance.brightspace.tone === "dark"
      ? appearance.brightspace.tone
      : appearance.mode,
    light: skinColorsFor("light", appearance.palette, appearance.brightspace.colors).pageBackground,
    dark: skinColorsFor("dark", appearance.palette, appearance.brightspace.colors).pageBackground,
  };
}

/** Stored colors are computed only by the full document_end controller. */
export function syncPaintHint(appearance: AppearanceSettings, doc: Document = document): void {
  const key = JSON.stringify([
    appearance.brightspace?.enabled, appearance.mode, appearance.brightspace?.tone,
    appearance.palette, appearance.brightspace?.colors,
  ]);
  if (key !== cachedKey) {
    cachedHint = paintHintFor(appearance);
    cachedKey = key;
  }
  writePaintHint(cachedHint, doc);
}
