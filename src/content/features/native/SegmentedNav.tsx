import clsx from "clsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { applyRefraction } from "@/content/liquidGlass";
import { intentProps, isSameTabClick } from "@/content/navigationIntent";

export type Segment = {
  key: string;
  label: string;
  href: string;
  active: boolean;
  ariaLabel?: string;
};

type ThumbBox = {
  left: number;
  right: number;
  width: number;
  height: number;
  top: number;
  /** Which way the thumb last travelled, so its leading edge can move first. */
  direction: "left" | "right" | "none";
};

/** How long the thumb rests on a tab after the pointer leaves before gliding home. */
const SETTLE_DELAY_MS = 420;
/** Keyboard focus leaving the group returns the thumb sooner. */
const BLUR_SETTLE_DELAY_MS = 120;
const intent = intentProps;

/**
 * Brightspace page tabs as a Liquid Glass segmented control. The glass thumb
 * sits on the current page and flows to whichever tab is hovered or focused:
 * its leading edge moves first and the trailing edge catches up, like a drop
 * being pulled along. When the pointer leaves it lingers a moment, then
 * glides home. Arrow keys, Home, and End move between tabs.
 */
export function SegmentedNav({ segments, label }: { segments: Segment[]; label: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLAnchorElement>());
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  // The tab that was clicked: the thumb stays on it while the page loads,
  // so the click is acknowledged at once instead of gliding back.
  const [goingKey, setGoingKey] = useState<string | null>(null);
  const [thumb, setThumb] = useState<ThumbBox | null>(null);
  const settleTimer = useRef<number | null>(null);
  const activeKey = segments.find((segment) => segment.active)?.key ?? null;
  const targetKey = goingKey ?? previewKey ?? activeKey;

  const cancelSettle = useCallback(() => {
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
  }, []);
  const preview = useCallback((key: string) => {
    cancelSettle();
    setPreviewKey(key);
  }, [cancelSettle]);
  const settle = useCallback((delay: number) => {
    cancelSettle();
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      setPreviewKey(null);
    }, delay);
  }, [cancelSettle]);

  useEffect(() => cancelSettle, [cancelSettle]);

  // Back to this page from the back/forward cache: the thumb goes home.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setGoingKey(null);
        setPreviewKey(null);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const measure = useCallback(() => {
    const item = targetKey ? itemRefs.current.get(targetKey) : null;
    if (!item) {
      setThumb(null);
      return;
    }
    const rootWidth = rootRef.current?.clientWidth ?? item.offsetLeft + item.offsetWidth;
    const next = {
      left: item.offsetLeft,
      right: Math.max(0, rootWidth - item.offsetLeft - item.offsetWidth),
      top: item.offsetTop,
      width: item.offsetWidth,
      height: item.offsetHeight,
    };
    setThumb((current) =>
      current &&
      current.left === next.left &&
      current.right === next.right &&
      current.top === next.top &&
      current.height === next.height
        ? current
        : {
            ...next,
            direction: !current || current.left === next.left
              ? "none"
              : next.left > current.left ? "right" : "left",
          },
    );
  }, [targetKey]);

  useLayoutEffect(() => {
    measure();
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [measure, segments]);

  useLayoutEffect(() => {
    if (thumb && thumbRef.current) {
      void applyRefraction(thumbRef.current, {
        width: thumb.width,
        height: thumb.height,
        radius: Math.min(thumb.height / 2, 10),
      });
    }
  }, [thumb]);

  const focusSegment = (index: number) => {
    const segment = segments[(index + segments.length) % segments.length];
    if (segment) {
      itemRefs.current.get(segment.key)?.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className={clsx("cp-segmented", !goingKey && previewKey && previewKey !== activeKey && "is-previewing")}
      role="group"
      aria-label={label}
      onPointerLeave={() => settle(SETTLE_DELAY_MS)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          settle(BLUR_SETTLE_DELAY_MS);
        }
      }}
    >
      {thumb && (
        <span
          ref={thumbRef}
          className="cp-segmented-thumb"
          aria-hidden="true"
          data-dir={thumb.direction}
          style={{
            left: `${thumb.left}px`,
            right: `${thumb.right}px`,
            top: `${thumb.top}px`,
            height: `${thumb.height}px`,
          }}
        />
      )}
      {segments.map((segment, index) => {
        const segIntent = segment.active ? null : intent(segment.href);
        return (
        <a
          key={segment.key}
          ref={(element) => {
            if (element) itemRefs.current.set(segment.key, element);
            else itemRefs.current.delete(segment.key);
          }}
          className={clsx("cp-segment", segment.active && "is-active")}
          href={segment.href}
          aria-current={segment.active ? "page" : undefined}
          aria-label={segment.ariaLabel}
          onPointerLeave={segIntent?.onPointerLeave}
          onPointerDown={segIntent?.onPointerDown}
          onPointerEnter={() => {
            preview(segment.key);
            segIntent?.onPointerEnter();
          }}
          onFocus={() => {
            preview(segment.key);
            segIntent?.onFocus();
          }}
          onClick={(event) => {
            if (!segment.active && isSameTabClick(event)) setGoingKey(segment.key);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowDown") {
              event.preventDefault();
              focusSegment(index + 1);
            } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
              event.preventDefault();
              focusSegment(index - 1);
            } else if (event.key === "Home") {
              event.preventDefault();
              focusSegment(0);
            } else if (event.key === "End") {
              event.preventDefault();
              focusSegment(segments.length - 1);
            }
          }}
        >
          {segment.label}
        </a>
        );
      })}
    </div>
  );
}
