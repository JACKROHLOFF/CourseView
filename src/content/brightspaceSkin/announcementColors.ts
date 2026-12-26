import { compositeOver, contrastBetween, ensureReadableOn, skinSurfaceComposites, type BrightspaceSkinColors } from "@/lib/theme";
import type { Unstyled } from "./surfaces";

type Ink = { backgrounds: string[]; color: string };
const cached = new WeakMap<ShadowRoot, { contentKey: string; paletteKey: string; css: string }>();

function contentKeyFor(html: string): string {
  let hash = 2166136261;
  for (let index = 0; index < html.length; index += 1) {
    hash = Math.imul(hash ^ html.charCodeAt(index), 16777619);
  }
  return `${html.length}:${hash >>> 0}`;
}

/** Recolor authored ink only. In particular, keep highlights and their local contrast. */
export function announcementColors(root: ShadowRoot, colors: BrightspaceSkinColors, unstyled: Unstyled = (read) => read()): string {
  const rendered = root.querySelector(".d2l-html-block-rendered");
  const view = root.ownerDocument.defaultView;
  if (!rendered || !view) {
    return "";
  }
  const contentKey = contentKeyFor(rendered.innerHTML);
  const paletteKey = JSON.stringify(colors);
  const previous = cached.get(root);
  if (previous?.contentKey === contentKey && previous.paletteKey === paletteKey) {
    return previous.css;
  }
  // Only a real recompute reads computed colors, so only it turns the skin's styles off.
  const css = unstyled(() => recolor(rendered, view, colors));
  cached.set(root, { contentKey, paletteKey, css });
  return css;
}

function recolor(rendered: Element, view: Window & typeof globalThis, colors: BrightspaceSkinColors): string {
  const base: Ink = { backgrounds: skinSurfaceComposites(colors), color: colors.textStandard };
  const painted = new Map<Element, Ink>();
  const rules: string[] = [];
  for (const element of rendered.querySelectorAll("[style], font[color], [bgcolor], mark, a[href]")) {
    if (!(element instanceof view.HTMLElement)) {
      continue;
    }
    const link = element.matches("a[href]");
    const hasInk = Boolean(element.style.color || element.matches("font[color]"));
    const hasFill = Boolean(element.style.backgroundColor || element.matches("[bgcolor], mark"));
    if (!link && !hasInk && !hasFill) {
      continue;
    }
    let parent = element.parentElement;
    while (parent && parent !== rendered && !painted.has(parent)) {
      parent = parent.parentElement;
    }
    const inherited = (parent && painted.get(parent)) || base;
    const computed = view.getComputedStyle(element);
    const fill = hasFill ? readRgb(computed.backgroundColor) : null;
    const backgrounds = !fill || fill.alpha === 0 ? inherited.backgrounds : fill.alpha === 1
      ? [fill.hex]
      : inherited.backgrounds.map((background) => compositeOver(computed.backgroundColor, background));
    const tone = backgrounds.every((background) => contrastBetween("#ffffff", background) >= 4.5) ? "dark" : "light";
    // Brightspace's own colors: a plain link on the plain surface is already
    // D2L's dark-mode blue. Only authored ink and fills need checking.
    if (colors.source === "brightspace" && link && !hasInk && !hasFill && inherited === base) {
      continue;
    }
    const explicit = hasInk ? readRgb(computed.color) : null;
    const color = ensureReadableOn(explicit?.hex ?? (link ? colors.link : inherited.color), backgrounds, tone);
    painted.set(element, { backgrounds, color });
    if (hasInk && (!explicit || explicit.alpha === 0)) {
      continue;
    }
    const selector = elementSelector(rendered, element);
    rules.push(`${selector} { color: ${color} !important; }`);
    if (link && !explicit) {
      const hover = ensureReadableOn(colors.linkHover, backgrounds, tone);
      rules.push(`${selector}:is(:hover, :focus-visible) { color: ${hover} !important; }`);
    }
  }
  return rules.join("\n");
}

/** CSSOM normalizes ordinary named, hex and HSL colors to rgb(). */
function readRgb(value: string): { hex: string; alpha: number } | null {
  const rgb = value.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (!rgb) {
    return null;
  }
  const hex = rgb.slice(1, 4).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("");
  return { hex: `#${hex}`, alpha: Number(rgb[4] ?? 1) };
}

function elementSelector(rendered: Element, element: Element): string {
  const steps: string[] = [];
  for (let current = element; current !== rendered; current = current.parentElement!) {
    const position = Array.from(current.parentElement!.children).indexOf(current) + 1;
    steps.unshift(`:nth-child(${position})`);
  }
  return `.d2l-html-block-rendered > ${steps.join(" > ")}`;
}
