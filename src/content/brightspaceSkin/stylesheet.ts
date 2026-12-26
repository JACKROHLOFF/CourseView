import { presetSpringCurve, springTransitionLiteral } from "@/lib/motion";
import skinCss from "./skin.css?raw";
import type { BrightspaceSkinColors } from "@/lib/theme";
import { LOGO_KEY_FILTER_ID } from "./logoKey";
import type { SkinSurface, SkinTreatment } from "./surfaces";
import { D2L_MINERAL_STOCK, d2lMineralTokens, d2lThemeTokens, skinVariables } from "./tokens";

import { SKIN_LAYER } from "./constants";
export { SKIN_LAYER } from "./constants";
export const SKIN_SCOPE = "html[data-cp-skin]";

/**
 * Every declaration the skin generates is `!important`, and that is the
 * point of the layer, not a smell.
 *
 * Cascade layers invert for `!important`: a *normal* layered declaration
 * loses to every unlayered author rule (all of D2L's CSS, including its
 * global `html, body, div, … { background: transparent; border: 0 }` reset),
 * while an *important* layered declaration beats every unlayered one,
 * important or not. The first version kept the layer but capped
 * `!important` at 12, so on the live site most of the skin (backdrop, card
 * glass, radii, shadows) silently lost. Measured on the saved pages.
 *
 * Safety comes from the allow-list and the `html[data-cp-skin]` scope: the
 * rules only exist for listed selectors and vanish with the attribute.
 */
type Block = Record<string, string>;

function declarations(block: Block, indent = "    "): string {
  return Object.entries(block)
    .map(([property, value]) => `${indent}${property}: ${value.replace(/\s*!important$/, "")} !important;`)
    .join("\n");
}

function scoped(selectors: string[], scope = SKIN_SCOPE): string {
  // `html` is the scope element itself; everything else is a descendant.
  const inner = selectors.filter((selector) => selector !== "html");
  const parts: string[] = [];
  if (selectors.includes("html")) {
    parts.push(scope);
  }
  if (inner.length) {
    parts.push(`${scope} :is(${inner.join(", ")})`);
  }
  return parts.join(",\n  ");
}

function rule(selector: string, block: Block): string {
  return `  ${selector} {\n${declarations(block)}\n  }`;
}

function glassLayer(surface: string): Block {
  return {
    content: '""',
    position: "absolute",
    inset: "0",
    "z-index": "-1",
    "pointer-events": "none",
    "border-radius": "inherit",
    background: surface,
    "box-shadow": "var(--cp-skin-highlight)",
    "-webkit-backdrop-filter": "var(--cp-skin-filter)",
    "backdrop-filter": "var(--cp-skin-filter)",
  };
}

/**
 * Treatments that exist only to carry the palette's color. With
 * Brightspace's own colors they are skipped, so the school's band, D2L's
 * link blue, and its progress and filter colors stay as they are.
 */
const PALETTE_ONLY: ReadonlySet<SkinTreatment> = new Set(["band", "link", "meter", "segment"]);

function treatmentRules(treatment: SkinTreatment, selectors: string[], nativeColors = false): string[] {
  const target = scoped(selectors);
  const each = (suffix: string): string =>
    selectors.map((selector) => `${SKIN_SCOPE} ${selector}${suffix}`).join(",\n  ");
  switch (treatment) {
    case "backdrop": {
      // The palette's backdrop stays put while the page scrolls. It lives on
      // a fixed layer behind the page rather than as a fixed background:
      // a fixed background makes Chrome repaint (and every glass surface
      // re-blur) on each scroll frame; a fixed layer is composited once.
      const layer = selectors.map((selector) => selector === "html" ? `${SKIN_SCOPE}::before` : `${SKIN_SCOPE} ${selector}::before`).join(",\n  ");
      return [
        rule(target, {
          "background-color": "var(--cp-skin-page)",
          "background-image": "none",
        }),
        rule(layer, {
          content: '""',
          position: "fixed",
          inset: "0",
          "z-index": "-1",
          "pointer-events": "none",
          "background-image": "var(--cp-skin-backdrop)",
        }),
      ];
    }
    case "component":
      return [];
    case "calendar-frame":
      // The real desktop calendar has two separate full-height sidebar
      // layers, each with an inset shadow. Clear paint, keeping its float,
      // absolute positioning, dimensions, and native event gutter intact.
      return [rule(target, {
        "background-color": "transparent",
        "background-image": "none",
        "border-color": "transparent",
        "box-shadow": "none",
      })];
    case "calendar-card":
      return [rule(target, {
        "background-color": "var(--cp-skin-reading-surface)",
        "border-color": "var(--cp-skin-border)",
        "border-radius": "var(--cp-skin-radius-card)",
        "box-shadow": "var(--cp-skin-shadow)",
      })];
    case "help-frame":
    case "clear":
      return [rule(target, {
        "background-color": "transparent",
        "background-image": "none",
      })];
    case "page":
      return [rule(target, {
        "background-color": "transparent",
        "background-image": "none",
        color: "var(--cp-skin-text)",
      })];
    case "text":
      return [rule(target, { color: "var(--cp-skin-text)" })];
    case "nav":
      return [
        rule(target, {
          // position/isolation give the ::before glass a box and keep it
          // behind the nav's content. Neither is a containing block for
          // position: fixed descendants (blur would be; it stays on ::before).
          position: "relative",
          isolation: "isolate",
          "background-color": "transparent",
          "background-image": "none",
          // Keep the native border width/style: adding an edge after first
          // paint changes the height of the navigation and the page below.
          "border-bottom-color": "var(--cp-skin-border)",
          // D2L's thin branding line (d2l-labs-navigation-band reads this
          // from <html>); a descendant declaration wins by inheritance.
          ...(nativeColors ? {} : { "--d2l-branding-primary-color": "var(--cp-skin-accent-line)" }),
        }),
        rule(each("::before"), glassLayer("var(--cp-skin-nav-surface)")),
      ];
    case "band":
      return [rule(target, {
        "background-color": "var(--cp-skin-band-surface)",
        "border-color": "transparent",
        // The band's links, group buttons, and icons read these (D2L picks
        // one of the first two by the school's light/dark foreground class).
        "--d2l-legacy-nav-branding-light-foreground-color": "var(--cp-skin-on-band)",
        "--d2l-legacy-nav-branding-dark-foreground-color": "var(--cp-skin-on-band)",
        "--d2l-color-ferrite": "var(--cp-skin-on-band)",
        color: "var(--cp-skin-on-band)",
      })];
    case "banner":
      // Size and clip the photo without making a containing block for the
      // d2l-dialog-fullscreen that lives inside the banner overlay.
      return [
        rule(target, {
          // Honor the available content width, including native margins,
          // even when the banner supplies an explicit width.
          "box-sizing": "border-box",
          "inline-size": "auto",
          "min-inline-size": "0",
          "max-inline-size": "100%",
          "border-radius": "var(--cp-skin-radius-card)",
          overflow: "hidden",
          "box-shadow": "var(--cp-skin-shadow)",
        }),
        rule(each(" > .d2l-course-banner"), {
          "box-sizing": "border-box",
          "min-inline-size": "0",
          "max-inline-size": "100%",
        }),
        rule(each(" > .d2l-course-banner > .d2l-course-banner-image"), {
          "box-sizing": "border-box",
          "inline-size": "100%",
          "block-size": "100%",
          "min-inline-size": "0",
          "max-inline-size": "100%",
          "min-block-size": "0",
          "object-fit": "cover",
        }),
      ];
    case "logo": {
      const key = `url(#${LOGO_KEY_FILTER_ID})`;
      return [
        rule(target, { filter: key }),
        // Turn the keyed artwork white in dark tone while preserving its alpha.
        rule(scoped(selectors, `${SKIN_SCOPE}[data-cp-tone="dark"]`), { filter: `${key} brightness(0) invert(1)` }),
      ];
    }
    case "link":
      return [rule(`${SKIN_SCOPE} :is(${selectors.join(", ")}):is(:link, :visited)`, {
        color: "var(--cp-skin-link)",
      })];
    case "announcement":
      // Brightspace's own colors: its link blue already suits its dark mode.
      return nativeColors ? [] : [rule(target, {
        "--d2l-color-celestine": "var(--cp-skin-link)",
        "--d2l-color-celestine-minus-1": "var(--d2l-theme-text-color-interactive-hover)",
      })];
    case "ink":
      return [rule(target, {
        color: "var(--cp-skin-text)",
      })];
    case "row-selected":
      return [rule(target, { "background-color": "var(--d2l-theme-background-color-interactive-secondary-default)" })];
    case "row-hover": {
      const active = ":is(:hover, :focus-within, .d2l-list-item-action-hover, .d2l-list-item-action-focus)";
      return [
        // The hover fill fades in and out instead of switching.
        rule(`${target},\n  ${each(" > .d2l-datalist-item-content")}`, {
          transition: springTransitionLiteral("background-color", "fade"),
        }),
        rule(`${each(active)},\n  ${each(`${active} > .d2l-datalist-item-content`)}`, {
          "background-color": "var(--d2l-theme-background-color-interactive-secondary-hover)",
        }),
        rule(each(".d2l-list-item-action-focus"), { "outline-color": "var(--d2l-theme-border-color-focus)" }),
      ];
    }
    case "secondary-action":
      // Keep the stock button's default, pressed, hover, and disabled rules;
      // give those rules readable colors on the dark sheet.
      return [rule(target, {
        "color-scheme": "dark",
        "--d2l-color-gypsum": "var(--d2l-theme-background-color-interactive-secondary-default)",
        "--d2l-color-mica": "var(--d2l-theme-background-color-interactive-secondary-hover)",
        "--d2l-color-ferrite": "var(--cp-skin-text)",
        "--d2l-color-celestine": "var(--d2l-theme-border-color-focus)",
      })];
    case "select":
      return [
        rule(target, {
          "color-scheme": "dark",
          "background-color": "var(--d2l-theme-background-color-interactive-faint-default)",
          "border-color": "var(--d2l-theme-border-color-standard)",
          color: "var(--cp-skin-text)",
        }),
        rule(each(":focus-visible"), { "border-color": "var(--d2l-theme-border-color-focus)" }),
      ];
    case "input":
      return [
        rule(target, {
          "color-scheme": "dark",
          "background-color": "var(--d2l-theme-background-color-interactive-faint-default)",
          "border-color": "var(--d2l-theme-border-color-standard)",
          color: "var(--cp-skin-text)",
        }),
        rule(each("::placeholder"), { color: "var(--d2l-theme-text-color-static-faint)" }),
        rule(each(":focus-visible"), { "border-color": "var(--d2l-theme-border-color-focus)" }),
      ];
    case "segment":
      return [
        rule(target, {
          transition: ["background-color", "border-color", "color"].map((property) => springTransitionLiteral(property, "fade")).join(", "),
        }),
        rule(each(':not([aria-disabled="true"]):is(:hover, :focus-visible)'), {
          "background-color": "var(--d2l-theme-background-color-interactive-secondary-hover)",
        }),
        rule(each(':is(.d2l-button-filter-selected, [aria-pressed="true"])'), {
          "background-color": "var(--d2l-theme-background-color-interactive-primary-default)",
          "border-color": "var(--d2l-theme-background-color-interactive-primary-default)",
          color: "var(--cp-skin-on-accent)",
        }),
        rule(each(":focus-visible"), {
          outline: "2px solid var(--d2l-theme-border-color-focus)",
          "outline-offset": "2px",
        }),
      ];
    case "card":
      return [
        rule(target, {
          position: "relative",
          isolation: "isolate",
          "background-color": "transparent",
          "background-image": "none",
          "border-color": "transparent",
          "border-radius": "var(--cp-skin-radius-card)",
          "box-shadow": "var(--cp-skin-shadow)",
          // The shadow deepens as the card rises toward the light, on the
          // same settle spring CourseView's own cards use.
          transition: springTransitionLiteral("box-shadow", "settle"),
        }),
        rule(each("::before"), glassLayer("var(--cp-skin-surface)")),
        rule(each("::after"), {
          content: '""',
          position: "absolute",
          inset: "0",
          "z-index": "-1",
          "pointer-events": "none",
          "border-radius": "inherit",
          padding: "1px",
          background: "var(--cp-skin-rim)",
          "-webkit-mask": "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
          "-webkit-mask-composite": "xor",
          "mask-composite": "exclude",
        }),
        // Hover "lift" is a deeper shadow, never a transform: a transform
        // would become the containing block for fixed descendants.
        rule(each(":hover"), {
          "box-shadow": "var(--cp-skin-shadow), 0 14px 36px rgba(0, 0, 0, 0.14)",
        }),
      ];
    case "stock":
      // Comes last, so it wins over the dark-tone gray remap of an ancestor
      // surface. Light scheme keeps UA-drawn parts of the control legible
      // against D2L's light control backgrounds.
      return [rule(target, { "color-scheme": "light", ...D2L_MINERAL_STOCK })];
    case "sheet":
      // Skin activation can happen after the page has painted. Keep D2L's
      // own spacing so changing the reading surface never moves its content.
      return [rule(target, {
        "background-color": "var(--cp-skin-reading-surface)",
        "border-radius": "var(--cp-skin-radius-card)",
        "box-shadow": "var(--cp-skin-shadow)",
      })];
    case "paper":
      return [rule(target, {
        "background-color": "var(--cp-skin-solid)",
        "border-radius": "var(--cp-skin-radius-card)",
        "box-shadow": "var(--cp-skin-shadow)",
      })];
    case "menu":
      // An opened menu: one opaque sheet in the skin's colors.
      return [rule(target, {
        "background-color": "var(--cp-skin-solid)",
        color: "var(--cp-skin-text)",
      })];
    case "menu-item":
      return [rule(target, {
        "background-color": "transparent",
        color: "var(--cp-skin-text)",
      })];
    case "reading":
      return [rule(target, {
        "background-color": "var(--cp-skin-reading-surface)",
        "border-radius": "var(--cp-skin-radius-reading)",
      })];
    case "float":
      return [rule(target, {
        "border-radius": "var(--cp-skin-radius-card)",
        "box-shadow": "var(--cp-skin-shadow)",
      })];
    case "pane-start":
      return [rule(target, {
        "background-image": "none",
        "border-radius": "var(--cp-skin-radius-card) 0 0 var(--cp-skin-radius-card)",
        "border-right-color": "var(--cp-skin-border)",
      })];
    case "pane-end":
      return [rule(target, {
        "background-image": "none",
        "border-radius": "0 var(--cp-skin-radius-card) var(--cp-skin-radius-card) 0",
      })];
    case "tree-row": {
      const anchor = " > a.d2l-le-TreeAccordionItem-anchor";
      return [
        // D2L's notch pointed at the main panel; a floating pill needs none.
        rule(each(`${anchor}::after`), { display: "none" }),
        rule(each(`${anchor}::before`), {
          content: '" "',
          position: "absolute",
          top: "3px",
          bottom: "3px",
          left: "-10px",
          right: "-20px",
          width: "auto",
          height: "auto",
          "border-radius": "12px",
          "background-image": "none",
          "background-color": "transparent",
          transition: springTransitionLiteral("background-color", "fade"),
        }),
        // Neutral fills: the row you are on is marked, not lit up.
        rule(each(`${anchor}:is(:hover, :focus-visible)::before`), {
          "background-color": "color-mix(in srgb, var(--cp-skin-text) 6%, transparent)",
        }),
        rule(each(`.d2l-le-TreeAccordionItem-Selected${anchor}::before`), {
          "background-color": "color-mix(in srgb, var(--cp-skin-text) 10%, transparent)",
        }),
        // D2L turns the hovered label stock blue and underlines it; the pill
        // behind the row already shows the hover.
        rule(each(`${anchor}:is(:hover, :focus) :is(.d2l-inline .d2l-textblock:first-child, .d2l-tree-browser-icon)`), {
          color: "var(--cp-skin-text)",
          "text-decoration": "none",
        }),
      ];
    }
    case "list-row":
      return [
        // A rounded row bends D2L's divider into a broken outline, so the
        // divider goes and the hover pill (grown 6px past the text) stays.
        rule(target, {
          "border-radius": "12px",
          "border-color": "transparent",
          transition: `${springTransitionLiteral("background-color", "fade")}, ${springTransitionLiteral("box-shadow", "settle")}`,
        }),
        rule(each(":is(:hover, :focus-within)"), {
          "background-color": "color-mix(in srgb, var(--cp-skin-text) 5%, transparent)",
          "box-shadow": "0 0 0 6px color-mix(in srgb, var(--cp-skin-text) 5%, transparent)",
        }),
      ];
    case "meter":
      // Presentation attributes lose to any CSS rule, so the drawn track and
      // bar can be recolored without touching the SVG.
      return [
        rule(each(' path[fill="#ffffff"]'), {
          fill: "color-mix(in srgb, var(--cp-skin-text) 10%, transparent)",
          stroke: "transparent",
        }),
        rule(each(' path:not([fill="#ffffff"]):not([fill="none"])'), {
          fill: "var(--cp-skin-link)",
          stroke: "transparent",
        }),
      ];
  }
}

export const TREATMENT_ORDER: SkinTreatment[] = [
  "backdrop",
  "clear",
  "calendar-frame",
  "help-frame",
  "page",
  "text",
  "nav",
  "card",
  "banner",
  "logo",
  "reading",
  "sheet",
  "calendar-card",
  "paper",
  "menu",
  "menu-item",
  "float",
  "pane-start",
  "pane-end",
  "tree-row",
  "list-row",
  "meter",
  "link",
  "announcement",
  "ink",
  "row-selected",
  "row-hover",
  "segment",
];

export function buildSkinStylesheet(
  surfaces: readonly SkinSurface[],
  colors: BrightspaceSkinColors,
): string {
  const byTreatment = new Map<SkinTreatment, string[]>();
  for (const surface of surfaces) {
    const list = byTreatment.get(surface.treatment) ?? [];
    list.push(surface.selector);
    byTreatment.set(surface.treatment, list);
  }

  const nativeColors = colors.source === "brightspace";
  const out: string[] = [];
  // Tokens go on listed elements (normally <body>): everything D2L renders
  // inside, including portalled dropdowns and dialogs, inherits them, and
  // D2L declares them on <html> only, so these win by inheritance. On
  // frame-only pages they go on the navbar alone.
  const tokenSelectors = surfaces.filter((surface) => surface.tokens).map((surface) => surface.selector);
  if (tokenSelectors.length) {
    out.push(rule(scoped(tokenSelectors), {
      ...skinVariables(colors),
      // Brightspace's own colors: its tokens stand (its dark set comes from
      // data-color-mode="dark", which the skin sets on owned pages).
      ...(nativeColors ? {} : d2lThemeTokens(colors)),
    }));
  }
  // The skin variables are also needed on <html> for the backdrop.
  out.push(rule(SKIN_SCOPE, skinVariables(colors)));

  for (const treatment of TREATMENT_ORDER) {
    const selectors = byTreatment.get(treatment);
    if (selectors?.length && !(nativeColors && PALETTE_ONLY.has(treatment))) {
      out.push(...treatmentRules(treatment, selectors, nativeColors));
    }
  }

  // Dark tone: D2L's legacy chrome uses mineral grays for text and borders.
  // Remap them by role inside listed surfaces only, never page-wide.
  const mineral = d2lMineralTokens(colors);
  const mineralSelectors = surfaces
    .filter((surface) => ["page", "text", "nav", "card", "reading", "sheet", "calendar-card", "paper", "menu"].includes(surface.treatment))
    .map((surface) => surface.selector);
  if (Object.keys(mineral).length && mineralSelectors.length) {
    out.push(rule(`${SKIN_SCOPE}[data-cp-tone="dark"] :is(${mineralSelectors.join(", ")})`, mineral));
  }

  // The link band re-declares ferrite inside the navbar, so it follows the remap.
  const band = byTreatment.get("band");
  if (band?.length && !nativeColors) {
    out.push(...treatmentRules("band", band));
  }

  // Stock controls go after the mineral remap so they win at equal layer.
  const stock = byTreatment.get("stock");
  if (stock?.length) {
    out.push(...treatmentRules("stock", stock));
  }
  for (const treatment of ["secondary-action", "select", "input"] as const) {
    const selectors = byTreatment.get(treatment);
    if (selectors?.length) {
      out.push(...treatmentRules(treatment, selectors));
    }
  }

  // Reduced motion: nothing moves or grows; color still fades.
  const moving = [...(byTreatment.get("card") ?? []), ...(byTreatment.get("list-row") ?? [])];
  const reducedMotion = moving.length
    ? `\n  @media (prefers-reduced-motion: reduce) {\n  ${rule(scoped(moving), { transition: springTransitionLiteral("background-color", "fade") })}\n  }`
    : "";

  // An area left stock must also retain its original control motion. The
  // navbar can still be themed independently of the page below it.
  const pageOwned = surfaces.some((surface) => surface.tokens && surface.selector.startsWith("body"));
  const motionRoots = surfaces.filter((surface) => surface.tokens).map((surface) => surface.selector);
  if (motionRoots.length) {
    out.push(...nativeMotionRules(
      pageOwned ? SKIN_SCOPE : scoped(motionRoots),
      !byTreatment.has("paper"),
    ));
  }

  return `${skinCss}\n@layer ${SKIN_LAYER} {\n${out.join("\n")}${reducedMotion}\n}\n`;
}

/**
 * Brightspace's own motion, retimed to CourseView's springs, from the
 * outside and in CSS only (no observers, no per-element work):
 * - D2L's expanders and collapsible panels read their timing from custom
 *   properties set on their host, which a document rule on the host beats.
 * - Buttons press in on the press spring and spring back on settle. Only
 *   leaf controls get `scale` (a containing block), only while pressed,
 *   and never with reduced motion.
 */
export const PRESSABLE = ":is(d2l-button, d2l-button-subtle, d2l-button-icon, button.d2l-button, d2l-labs-navigation-button-icon, d2l-labs-navigation-dropdown-button-icon)";
/** Brightspace's navigation band links: their hover color fades rather than switching. */
export const NAV_LINKS = "a.d2l-navigation-s-link";
export const MOTION_HOSTS = ":is(d2l-expand-collapse-content, d2l-collapsible-panel, d2l-list-item-expand-collapse)";

function nativeMotionRules(scope: string, press = true): string[] {
  const glide = presetSpringCurve("glide");
  return [
    `@media (prefers-reduced-motion: no-preference) {\n  ${[
      rule(`${scope} ${MOTION_HOSTS}`, {
        "--d2l-expand-collapse-content-transition-duration": `${glide.durationMs}ms`,
        "--d2l-expand-collapse-content-transition-function": glide.easing,
        "--d2l-collapsible-panel-transition-time": `${glide.durationMs}ms`,
      }),
      rule(`${scope} ${NAV_LINKS}`, {
        transition: ["color", "background-color", "border-color"].map((property) => springTransitionLiteral(property, "fade")).join(", "),
      }),
      ...(press ? [
        rule(`${scope} ${PRESSABLE}`, { transition: springTransitionLiteral("scale", "settle") }),
        rule(`${scope} ${PRESSABLE}:active`, { scale: "0.97", transition: springTransitionLiteral("scale", "press") }),
      ] : []),
    ].join("\n  ")}\n  }`,
  ];
}
