/**
 * "The student is about to open this link." CourseView's own links (the
 * course bar, the course switcher, dashboard cards) live in a shadow root,
 * where Chrome's document-level speculation rules may not see them, so they
 * report intent here: a short hover, keyboard focus, or the press itself.
 *
 * Nothing happens unless a handler is registered. The main build's
 * src/content/instantPages registers one; the Store build has none, so
 * these calls are inert there.
 */
type IntentHandler = (href: string, strength: "hover" | "press") => void;

let handler: IntentHandler | null = null;

export function registerNavigationIntent(next: IntentHandler | null): void {
  handler = next;
}

export function intendNavigation(href: string, strength: "hover" | "press" = "hover"): void {
  handler?.(href, strength);
}

export const DWELL_MS = 65;
// One pointer, one dwell: shared so a re-render between enter and leave
// still cancels the pending intent.
let timer = 0;
const cancel = () => {
  window.clearTimeout(timer);
  timer = 0;
};

/**
 * Pointer and focus props for a link that should report intent. A pointer
 * resting on the link for 65ms counts; sweeping past it does not.
 */
export function intentProps(href: string) {
  return {
    onPointerEnter: () => {
      cancel();
      timer = window.setTimeout(() => {
        timer = 0;
        intendNavigation(href, "hover");
      }, DWELL_MS);
    },
    onPointerLeave: cancel,
    onFocus: () => intendNavigation(href, "hover"),
    onPointerDown: (event: { button: number }) => {
      cancel();
      if (event.button === 0) intendNavigation(href, "press");
    },
  };
}

/** A plain left click that navigates this tab (not a new tab or download). */
export function isSameTabClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented;
}
