import { useCallback, useEffect, useRef } from "react";
import { animateSpring, SPRINGS, type SpringAnimation } from "@/lib/motion";
import {
  buildDisplacementMap,
  displacementFilterId,
  type DisplacementMapSpec,
} from "@/lib/liquidGlassMap";

/**
 * Refraction accents for small, fixed-size controls (icon buttons, the tab
 * thumb, the palette field). Uses an SVG displacement filter as a CSS
 * backdrop-filter, which Chromium applies to whatever is already painted
 * behind the element. Nothing on the page is captured, copied, or read.
 *
 * `url(#id)` does not cross shadow boundaries, so the filter defs live inside
 * each CourseView shadow root.
 */

/** Matches the reference parameters (refraction 0.69). */
const REFRACTION = 0.69;
const DEFS_ATTR = "data-courseview-glass-defs";
const SVG_NS = "http://www.w3.org/2000/svg";

const mapUrls = new Map<string, Promise<string | null>>();

function canRefract(): boolean {
  if (typeof OffscreenCanvas === "undefined" || typeof window === "undefined") {
    return false;
  }
  try {
    return !window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches;
  } catch {
    return true;
  }
}

function mapDataUrl(spec: DisplacementMapSpec): Promise<string | null> {
  const id = displacementFilterId(spec);
  const cached = mapUrls.get(id);
  if (cached) {
    return cached;
  }
  const pending = (async () => {
    try {
      const width = Math.round(spec.width);
      const height = Math.round(spec.height);
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) {
        return null;
      }
      const pixels = buildDisplacementMap(spec);
      const image = context.createImageData(width, height);
      image.data.set(pixels);
      context.putImageData(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  })();
  mapUrls.set(id, pending);
  return pending;
}

function defsFor(root: ShadowRoot): SVGDefsElement {
  let svg = root.querySelector<SVGSVGElement>(`svg[${DEFS_ATTR}]`);
  if (!svg) {
    svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute(DEFS_ATTR, "");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
    svg.appendChild(document.createElementNS(SVG_NS, "defs"));
    root.appendChild(svg);
  }
  return svg.querySelector("defs") as SVGDefsElement;
}

async function ensureFilter(root: ShadowRoot, spec: DisplacementMapSpec): Promise<string | null> {
  const id = displacementFilterId(spec);
  const defs = defsFor(root);
  if (defs.querySelector(`#${id}`)) {
    return id;
  }
  const url = await mapDataUrl(spec);
  if (!url) {
    return null;
  }
  if (defs.querySelector(`#${id}`)) {
    return id;
  }
  const width = String(Math.round(spec.width));
  const height = String(Math.round(spec.height));
  const filter = document.createElementNS(SVG_NS, "filter");
  filter.id = id;
  filter.setAttribute("x", "0");
  filter.setAttribute("y", "0");
  filter.setAttribute("width", "100%");
  filter.setAttribute("height", "100%");
  filter.setAttribute("color-interpolation-filters", "sRGB");
  const image = document.createElementNS(SVG_NS, "feImage");
  image.setAttribute("href", url);
  image.setAttribute("x", "0");
  image.setAttribute("y", "0");
  image.setAttribute("width", width);
  image.setAttribute("height", height);
  image.setAttribute("result", "map");
  const displace = document.createElementNS(SVG_NS, "feDisplacementMap");
  displace.setAttribute("in", "SourceGraphic");
  displace.setAttribute("in2", "map");
  displace.setAttribute("scale", String(Math.round(spec.bezel * REFRACTION * 2)));
  displace.setAttribute("xChannelSelector", "R");
  displace.setAttribute("yChannelSelector", "G");
  filter.append(image, displace);
  defs.appendChild(filter);
  return id;
}

/**
 * Points `element` at a refraction filter sized to it. Safe to call again
 * after a size change; maps are cached per size.
 */
export async function applyRefraction(
  element: HTMLElement,
  size: { width: number; height: number; radius: number },
): Promise<void> {
  if (!canRefract() || size.width < 8 || size.height < 8) {
    return;
  }
  const root = element.getRootNode();
  if (!(root instanceof ShadowRoot)) {
    return;
  }
  if ((root.host as HTMLElement).dataset?.cpMaterial === "solid") {
    element.style.removeProperty("--cp-refraction-filter");
    return;
  }
  const spec: DisplacementMapSpec = {
    width: size.width,
    height: size.height,
    radius: size.radius,
    bezel: Math.max(4, Math.min(size.width, size.height) * 0.32),
  };
  const id = await ensureFilter(root, spec);
  if (id && element.isConnected) {
    element.style.setProperty("--cp-refraction-filter", `url(#${id})`);
  }
}

/** Ref callback for a fixed-size control. */
export function useRefraction<T extends HTMLElement>(radius: number | "pill" = 10) {
  const elementRef = useRef<T | null>(null);

  const refresh = useCallback(() => {
    const element = elementRef.current;
    if (!element) {
      return;
    }
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    void applyRefraction(element, {
      width,
      height,
      radius: radius === "pill" ? Math.min(width, height) / 2 : radius,
    });
  }, [radius]);

  useEffect(() => {
    const element = elementRef.current;
    if (!element || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(refresh);
    observer.observe(element);
    return () => observer.disconnect();
  }, [refresh]);

  return useCallback(
    (element: T | null) => {
      elementRef.current = element;
      if (element) {
        refresh();
      }
    },
    [refresh],
  );
}

/**
 * Light that follows the pointer across a glass shell. The shell's rim
 * brightens near the cursor (`--cp-lx`, `--cp-ly`, `--cp-la`), easing after
 * the pointer with a little inertia and fading out when it leaves. Any
 * `[data-cp-glow]` capsule inside gets its own `--cp-mx` / `--cp-my` for a
 * soft specular spot. Only CourseView's own elements are touched.
 */
export function useGlassLight<T extends HTMLElement>() {
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback((element: T | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!element || typeof window === "undefined") {
      return;
    }

    const view = element.ownerDocument.defaultView ?? window;
    const reduced = view.matchMedia?.("(prefers-reduced-motion: reduce)");
    let motionX: SpringAnimation | null = null;
    let motionY: SpringAnimation | null = null;
    let motionAlpha: SpringAnimation | null = null;
    let x = 0;
    let y = 0;
    let alpha = 0;
    let targetAlpha = 0;
    let placed = false;

    const reset = () => {
      motionX?.stop();
      motionY?.stop();
      motionAlpha?.stop();
      motionX = motionY = motionAlpha = null;
      placed = false;
      alpha = targetAlpha = 0;
      element.style.setProperty("--cp-la", "0");
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch" || reduced?.matches) {
        return;
      }
      const rect = element.getBoundingClientRect();
      const targetX = event.clientX - rect.left;
      const targetY = event.clientY - rect.top;
      if (!placed) {
        x = targetX;
        y = targetY;
        placed = true;
        element.style.setProperty("--cp-lx", `${x.toFixed(1)}px`);
        element.style.setProperty("--cp-ly", `${y.toFixed(1)}px`);
      } else {
        if (motionX) {
          motionX.setTarget(targetX);
        } else {
          motionX = animateSpring({ from: x, to: targetX, spring: SPRINGS.glide, view, onFrame: (value) => {
            x = value;
            element.style.setProperty("--cp-lx", `${x.toFixed(1)}px`);
          } });
        }
        if (motionY) {
          motionY.setTarget(targetY);
        } else {
          motionY = animateSpring({ from: y, to: targetY, spring: SPRINGS.glide, view, onFrame: (value) => {
            y = value;
            element.style.setProperty("--cp-ly", `${y.toFixed(1)}px`);
          } });
        }
      }
      targetAlpha = 1;
      if (motionAlpha) {
        motionAlpha.setTarget(1);
      } else {
        motionAlpha = animateSpring({ from: alpha, to: 1, spring: SPRINGS.glide, view, onFrame: (value) => {
          alpha = value;
          element.style.setProperty("--cp-la", alpha.toFixed(3));
        }, onRest: () => {
          if (targetAlpha === 0) {
            reset();
          }
        } });
      }

      const capsule = (event.target as Element | null)?.closest?.<HTMLElement>("[data-cp-glow]");
      if (capsule && element.contains(capsule)) {
        const box = capsule.getBoundingClientRect();
        capsule.style.setProperty("--cp-mx", `${(event.clientX - box.left).toFixed(0)}px`);
        capsule.style.setProperty("--cp-my", `${(event.clientY - box.top).toFixed(0)}px`);
      }
    };
    const onLeave = () => {
      targetAlpha = 0;
      motionAlpha?.setTarget(0);
    };
    const onMotionChange = () => { if (reduced?.matches) reset(); };

    element.addEventListener("pointermove", onMove, { passive: true });
    element.addEventListener("pointerleave", onLeave, { passive: true });
    reduced?.addEventListener?.("change", onMotionChange);
    cleanupRef.current = () => {
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerleave", onLeave);
      reduced?.removeEventListener?.("change", onMotionChange);
      reset();
    };
  }, []);
}
