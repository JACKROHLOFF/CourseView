/**
 * When a page is really in front of the student, and when Brightspace's own
 * load is done.
 *
 * Chrome can prerender a Brightspace page the student is about to open (see
 * src/content/instantPages). Content scripts run there too, which is what
 * makes the page appear finished the moment it opens, but nothing that
 * talks to Brightspace or counts as a visit should start until the page is
 * actually shown. CourseView's own background work also waits for the
 * page's `load` and a moment of idle time, so it never competes with
 * Brightspace's own first load.
 */
type PrerenderingDocument = Document & { prerendering?: boolean };

export function isPrerendering(doc: Document = document): boolean {
  return (doc as PrerenderingDocument).prerendering === true;
}

/** True when this page was loaded ahead of the click and activated from prerender. */
export function wasPrerendered(doc: Document = document): boolean {
  const entry = doc.defaultView?.performance?.getEntriesByType?.("navigation")?.[0] as
    | (PerformanceNavigationTiming & { activationStart?: number })
    | undefined;
  return typeof entry?.activationStart === "number" && entry.activationStart > 0;
}

/**
 * Schedules a coalesced DOM/style pass. Chrome pauses `requestAnimationFrame`
 * while `document.prerendering` is true; falling back to a short timer during
 * prerendering ensures the skin and CourseView panel finish rendering before
 * activation instead of popping in after the click.
 */
export function schedulePaint(doc: Document, callback: () => void): () => void {
  const win = doc.defaultView;
  if (!win) {
    const id = setTimeout(callback, 16);
    return () => clearTimeout(id);
  }
  if (!isPrerendering(doc) && typeof win.requestAnimationFrame === "function") {
    const id = win.requestAnimationFrame(() => callback());
    return () => win.cancelAnimationFrame(id);
  }
  const id = win.setTimeout(callback, 16);
  return () => win.clearTimeout(id);
}

/** Resolves once the page is shown (immediately when it was never prerendered). */
export function whenActivated(doc: Document = document): Promise<void> {
  if (!isPrerendering(doc)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    doc.addEventListener("prerenderingchange", () => resolve(), { once: true });
  });
}

const IDLE_TIMEOUT_MS = 1500;

/** Resolves after activation, the window's `load`, and one idle period. */
export async function whenPageSettled(doc: Document = document): Promise<void> {
  await whenActivated(doc);
  const win = doc.defaultView;
  if (!win) {
    return;
  }
  if (doc.readyState !== "complete") {
    await new Promise<void>((resolve) => win.addEventListener("load", () => resolve(), { once: true }));
  }
  if (typeof win.requestIdleCallback === "function") {
    await new Promise<void>((resolve) => win.requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS }));
  }
}
