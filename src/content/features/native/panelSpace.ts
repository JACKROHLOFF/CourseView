import { useEffect, useLayoutEffect, useRef } from "react";
import { isPrerendering, whenActivated } from "@/lib/pageLifecycle";
import { panelSlot, readPanelSpace, releaseLayoutHint, writePanelSpace } from "../../layoutHint";

/** Longest the host keeps the reserved height while data is still loading. */
const HOLD_LIMIT_MS = 4000;
const SAVE_DELAY_MS = 600;

const slotNow = () => panelSlot(window.location.href, window.innerWidth);
const hostOf = (mount: HTMLElement | null) => (mount ? document.getElementById("courseview-native-root") : null);

/**
 * Takes over the space the document_start reservation held open, and
 * remembers the panel's settled size for the next load of this kind of page.
 *
 * In the same frame the panel first renders (a layout effect, before paint),
 * the host gets the reserved height as a min-height and the reservation is
 * removed, so the column does not move. The host keeps that floor while the
 * first data is loading (a loading skeleton can be shorter than the content
 * that replaces it), then lets go.
 */
export function usePanelSpace(mount: HTMLElement | null, loading: boolean): void {
  const scheduleSave = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const host = hostOf(mount);
    if (!host) {
      return;
    }
    const slot = slotNow();
    const reserved = slot ? readPanelSpace(slot) : null;
    if (reserved && host.dataset.cpHold === undefined && !host.dataset.cpHeld) {
      host.style.minHeight = `${reserved.h}px`;
      host.dataset.cpHold = "";
    }
    releaseLayoutHint();
  }, [mount]);

  useEffect(() => {
    const host = hostOf(mount);
    if (!host || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    let timer = 0;
    const save = () => {
      timer = 0;
      const slot = slotNow();
      if (!slot || isPrerendering(document) || host.dataset.cpHold !== undefined || !host.isConnected) return;
      const section = host.shadowRoot?.querySelector<HTMLElement>(".courseview-native");
      const h = section ? host.getBoundingClientRect().height : 0;
      const mb = section ? Number.parseFloat(getComputedStyle(section).marginBottom) || 0 : 0;
      writePanelSpace(slot, { h, mb });
    };
    scheduleSave.current = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(save, SAVE_DELAY_MS);
    };
    let active = true;
    if (isPrerendering(document)) {
      void whenActivated(document).then(() => {
        if (active) scheduleSave.current();
      });
    }
    const observer = new ResizeObserver(() => scheduleSave.current());
    observer.observe(host);
    return () => {
      active = false;
      observer.disconnect();
      window.clearTimeout(timer);
      scheduleSave.current = () => {};
    };
  }, [mount]);

  useEffect(() => {
    const host = hostOf(mount);
    if (!host || host.dataset.cpHold === undefined) {
      return undefined;
    }
    const release = () => {
      if (host.dataset.cpHold === undefined) return;
      delete host.dataset.cpHold;
      // Held once per page: a later remount does not re-reserve stale space.
      host.dataset.cpHeld = "";
      host.style.removeProperty("min-height");
      scheduleSave.current();
    };
    if (!loading) {
      release();
      return undefined;
    }
    const timer = window.setTimeout(release, HOLD_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [mount, loading]);
}
