import { applyLayoutHint } from "../layoutHint";
import { installPageMotion } from "../pageMotion";
import { applyPaintHint, readPaintHint } from "./paintHint";

// This classic document_start entry deliberately has no theme, settings, or
// component dependencies. The document_end controller takes over the hint.
if (window.top === window.self) {
  const hint = readPaintHint();
  if (hint) {
    let prefersDark = false;
    try {
      prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    } catch {
      // Keep the same light fallback as the full controller.
    }
    applyPaintHint(document, hint, prefersDark, true);
    // The hint is present only while the skin is on: so is the page crossfade.
    installPageMotion(document);
  }
  // Hold the CourseView panel's space open before Brightspace first paints.
  applyLayoutHint(document);
}
