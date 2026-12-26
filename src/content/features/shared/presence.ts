import { useEffect, useRef, useState, type RefObject } from "react";
import { FALL, prefersReducedMotion } from "@/lib/motion";

export type PresenceState = "open" | "closing";

/** A little longer than FALL, in case `animationend` never arrives. */
const FALLBACK_MS = FALL.durationMs + 80;

/**
 * Keeps an element mounted through its exit, so a menu or panel can fall
 * away instead of vanishing.
 *
 * While `open` is true the element is present in the "open" state, and
 * its entrance runs on mount as before. When `open` turns false it stays
 * present in the "closing" state: CSS gives `[data-presence="closing"]`
 * the shared FALL exit (see src/styles/disclosure.css) and turns off
 * pointer events, and the caller should make it `inert`. It unmounts when
 * that animation ends, or after a fallback timer. Reduced motion skips the
 * exit entirely. Reopening during the exit cancels it.
 */
export function usePresence(open: boolean, ref: RefObject<HTMLElement | null>): {
  present: boolean;
  state: PresenceState;
} {
  const [present, setPresent] = useState(open);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setPresent(true);
      return undefined;
    }
    if (!wasOpen.current) {
      return undefined;
    }
    wasOpen.current = false;
    const element = ref.current;
    // No exit to wait for: reduced motion, or no exit animation styled here.
    const name = element ? element.ownerDocument.defaultView?.getComputedStyle(element).animationName : "";
    if (!element || prefersReducedMotion() || !name || name === "none") {
      setPresent(false);
      return undefined;
    }
    const done = () => setPresent(false);
    const onEnd = (event: AnimationEvent) => {
      if (event.target === element) done();
    };
    element.addEventListener("animationend", onEnd);
    const timer = window.setTimeout(done, FALLBACK_MS);
    return () => {
      element.removeEventListener("animationend", onEnd);
      window.clearTimeout(timer);
    };
  }, [open, ref]);

  return { present: open || present, state: open ? "open" : "closing" };
}
