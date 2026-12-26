import { FALL, presetSpringCurve, springTransitionLiteral } from "@/lib/motion";
import { UNSCOPED } from "./componentStyles";
import type { BrightspaceSkinAreas } from "@/lib/config";
import type { BrightspaceSkinColors, ThemeTone } from "@/lib/theme";
import { announcementColors } from "./announcementColors";
import type { SkinPageType } from "./pageType";

/**
 * The allow-list. Every Brightspace element the skin styles is named here,
 * with the page types it applies to and one specific selector. D2L updates
 * should be fixed by editing this file, nowhere else.
 *
 * Selectors and tags come from docs/theming-survey.md (Phase 0). Do not add
 * broad selectors (`table`, `[class*="widget"]`, `div[style*="white"]`).
 *
 * Treatments:
 * - backdrop: the palette gradient behind the whole page (only `html`).
 * - clear:    make an opaque wrapper or row transparent so the surface
 *             behind it shows. No other change.
 * - page:     the page body on surveyed page types: clear, and its text and
 *             legacy grays follow the tone (so text sitting on the backdrop
 *             stays readable in dark).
 * - text:     no background; text and legacy grays follow the skin's tone.
 * - nav:      real glass band (blur on a ::before layer, never on the host).
 *             Also recolors D2L's thin branding line to the palette.
 * - band:     the navbar's link band (D2L paints it the school's branding
 *             color): palette accent instead, translucent over the nav glass,
 *             with its text forced to the on-band color.
 * - card:     glass card with a rim and hover shadow (::before layer).
 * - banner:   rounds the course banner to match the cards. No filter.
 * - logo:     makes the bitmap's white transparent and renders the remaining
 *             artwork in white on dark headers.
 * - link:     Brightspace's own `a.d2l-link` text follows the palette.
 * - ink:      dark tone only: system text that D2L colors with a hard-coded
 *             dark hex (generated classes, so no token reaches it) takes the
 *             skin's text color.
 * - announcement: dark tone only, on d2l-html-block (instructor-written
 *             HTML). The block stays on the dark surface; its links follow
 *             the palette and only the ink it sets itself is adjusted for
 *             contrast, inside the rendered shadow root. Highlights stay.
 * - reading:  frosted reading surface at the strong tint (≥ 88%). No blur,
 *             no pseudo-element, no stacking context: these wrap tables and
 *             content that may hold dialogs.
 * - sheet:    a reading surface for a whole tool page (grades, assignments):
 *             the page's content column becomes one rounded sheet, so no
 *             text sits straight on the backdrop. Same no-blur rules.
 * - paper:    the sheet in the skin's opaque solid color, for pages read
 *             closely (quizzes): one flat sheet of paper over the backdrop.
 * - float:    lifts a two-panel layout off the backdrop as one rounded
 *             sheet: radius and shadow, keeping its native spacing. No overflow
 *             clipping (menus open out of it), no filter, no transform.
 * - pane-start / pane-end: the two halves of that sheet. Rounds the outer
 *             corners and drops D2L's cold sidebar gradient.
 * - tree-row: content sidebar rows. D2L draws the selected row as a gray
 *             gradient band with a notch; the skin redraws that same
 *             ::before as a rounded palette pill and adds a hover pill.
 * - list-row: rounded palette hover fill for rows in a listed datalist.
 * - stock:    keep a form control exactly as D2L draws it: light color
 *             scheme and D2L's own grays, even inside a dark listed surface.
 *             Light tone, and D2L's primary button in dark.
 * - row-hover / row-selected: palette fills for legacy datalist states.
 * - secondary-action / select / input / segment: dark tone: the control
 *             keeps D2L's shape and states and takes the skin's colors.
 * - component: styles in a listed open shadow root.
 * - help-frame: the one same-origin USC help widget.
 *
 * Rules the treatments keep (from the survey):
 * - Host `backdrop-filter`, `transform`, `filter`, `contain`, and
 *   `will-change` can break fixed dialogs by changing their containing block.
 *   Only the logo host uses a filter. Its tooltip is a top-layer popover.
 * - Glass blur lives only on `::before` of nav and card surfaces, which the
 *   survey confirmed are not ancestors of any dialog.
 * - Keep status colors and authored formatting. Only listed controls and
 *   the USC help iframe receive targeted overrides.
 */
export type SkinTreatment =
  | "backdrop"
  | "clear"
  | "calendar-frame"
  | "calendar-card"
  | "page"
  | "text"
  | "nav"
  | "band"
  | "card"
  | "banner"
  | "logo"
  | "link"
  | "ink"
  | "announcement"
  | "reading"
  | "sheet"
  | "paper"
  | "float"
  | "pane-start"
  | "pane-end"
  | "tree-row"
  | "list-row"
  | "meter"
  | "row-hover"
  | "row-selected"
  | "secondary-action"
  | "select"
  | "input"
  | "segment"
  | "component"
  | "help-frame"
  | "menu"
  | "menu-item"
  | "stock";

/**
 * Runs a read of the root with the skin's own injected styles switched off,
 * so computed colors are the authored ones. An injection calls it only for
 * work it cannot answer from its cache.
 */
export type Unstyled = <T>(read: () => T) => T;

export type SkinSurface = {
  /** Stable name used in the debug Skin report. */
  name: string;
  pages: readonly SkinPageType[] | "all";
  /** Limit to one tone (default: both). */
  tones?: readonly ThemeTone[];
  /**
   * A generic surface for pages nobody has measured: it may well not exist
   * on a given page, and that is not a sign of a D2L change.
   */
  bestEffort?: boolean;
  /** Written by the auto-fit pass (autoFit.ts), not part of the built-in list. */
  learned?: boolean;
  /**
   * D2L's --d2l-theme-* tokens are set on this element (and inherited by
   * everything inside, including portalled popups when it's <body>). When no
   * listed <body> carries tokens, the page is "frame only": D2L's own
   * data-color-mode is left as the student had it.
   */
  tokens?: boolean;
  /** A specific light-DOM selector. */
  selector: string;
  treatment: SkinTreatment;
  /** The custom element this surface is (or contains), for the Skin report. */
  tag?: string;
  /** Follow these tags through successive open shadow roots from the selector. */
  shadowPath?: readonly string[];
  /** A listed light-DOM container where this component can appear after load. */
  observeWithin?: string;
  /**
   * Optional shadow-root styles for `tag`. Only used when styling the host
   * from outside and tokens are not enough. Scoped with
   * `:host-context(html[data-cp-skin])` so it goes inert when the skin is off,
   * and removed by stop().
   */
  inject?: string | ((root: ShadowRoot, colors: BrightspaceSkinColors, unstyled?: Unstyled) => string);
};

const GRID = "table.d2l-table.d2l-grid";
const BODY = "body:is(.d2l-body, #d2l_body)";
const WIDGET = ".d2l-homepage .d2l-widget.d2l-tile";
const WIDGET_CONTENT = `${WIDGET} .d2l-widget-content-padding`;
const MY_COURSES = `${WIDGET} d2l-my-courses-v2.d2l-my-courses-widget`;
const COURSE_GRID = ["d2l-my-courses-container-v2", "d2l-my-courses-content-v2", "d2l-my-courses-card-grid-v2"] as const;
const MAIN = ".d2l-page-main";
const NEWS_BLOCK = ".d2l-htmlblock-untrusted > d2l-html-block";
const NEWS_HEADING = '.d2l-widget-header a.d2l-homepage-heading-link:is([href^="/d2l/lms/news/main.d2l"], [href^="https://brightspace.usc.edu/d2l/lms/news/main.d2l"])';
const NEWS_WIDGET_BLOCK = `${WIDGET}:has(${NEWS_HEADING}) ${NEWS_BLOCK}`;
const SHEET = `${MAIN} > .d2l-page-main-padding`;
const SPLIT_MAIN = ".d2l-box.d2l-box-h.d2l-twopanelselector-main";
const SPLIT_SIDE = ".d2l-box.d2l-box-h.d2l-twopanelselector-side";
const PROGRESS_ROW = `${SPLIT_SIDE} .d2l-datalist li.d2l-datalist-item`;
export const STUDENT_HELP_FRAME = `${WIDGET}.d2l-custom-widget .d2l-widget-iframe-wrapper > iframe.d2l-iframe[title="Brightspace Help for Students"]`;
/**
 * Page types measured in docs/theming-survey.md. The org home ("home") uses
 * the same homepage framework and widget tiles as the course home.
 */
const SURVEYED: readonly SkinPageType[] = ["home", "course-home", "grades", "assignments", "content"];
const HOMEPAGES: readonly SkinPageType[] = ["home", "course-home"];
const DARK_TOOLS: readonly SkinPageType[] = ["discussions", "progress", "announcements", "quizzes"];
/**
 * Everything the survey did not measure. In dark these pages are darkened
 * on a best-effort basis (body, sheet, tables, controls); what that misses
 * is picked up page by page by the auto-fit pass (autoFit.ts).
 */
/**
 * Pages that are "other" for page-specific work: the catch-all plus the tool
 * pages the 2026-11-25 capture classified (they get the generic surfaces
 * "other" gets, and their own few below).
 */
const OTHER: readonly SkinPageType[] = ["other", "calendar", "groups", "settings", "media", "discovery"];
// Legacy calendar columns already supply an inset event panel and native
// gutters; painting their outer padding too creates a second touching card.
const GENERIC_SHEET_TOOLS: readonly SkinPageType[] = ["discussions", "announcements", ...OTHER.filter(page => page !== "calendar")];
const UNSURVEYED: readonly SkinPageType[] = [...OTHER, ...DARK_TOOLS];
const TABLE_PAGES: readonly SkinPageType[] = ["grades", "assignments"];

/** The legacy grid's opaque white parts, cleared so the sheet shows through. */
function gridSurfaces(prefix: string, pages: readonly SkinPageType[], tones?: readonly ThemeTone[]): SkinSurface[] {
  const scope = tones ? { tones, bestEffort: true } : {};
  const clear = (name: string, selector: string, tag?: string): SkinSurface =>
    ({ name: `${prefix}${name}`, pages, ...scope, selector, treatment: "clear", ...(tag ? { tag } : {}) });
  return [
    clear("grid-wrapper", "d2l-table-wrapper.d2l-grid-wrapper", "d2l-table-wrapper"),
    clear("grid-body", `${GRID} > tbody`),
    clear("grid-header-cell", `${GRID} th.d_hch`),
    clear("grid-group-row", `${GRID} tr.d_ggl1`),
    { ...clear("grid-subgroup-cell", `${GRID} tr.d_ggl2 > td`), bestEffort: true },
    clear("grid-first-cell", `${GRID} td.d2l-table-cell-first`),
    { name: `${prefix}grid-link`, pages, ...scope, selector: `${GRID} a.d2l-link`, treatment: "link" },
  ];
}

const NAV_TOOLTIP = `
  d2l-tooltip:not([state="error"]) {
    --d2l-tooltip-background-color: var(--d2l-theme-background-color-floating) !important;
    --d2l-tooltip-border-color: var(--d2l-theme-border-color-standard) !important;
    --d2l-tooltip-outline-color: transparent !important;
  }
`;

// The spinning white wedges mask the arc as it moves. Match them to the
// disc so that the spinner keeps its shape and motion in either tone.
const WIDGET_SPINNER = `
  .outer-circle, .slice > path[fill="#FFF" i] {
    fill: var(--cp-skin-solid) !important;
  }
  .slice > path[fill="#E6EAF0" i] {
    fill: var(--d2l-theme-border-color-standard) !important;
  }
  .inner-circle {
    stroke: var(--cp-skin-link) !important;
  }
`;

const GLIDE = presetSpringCurve("glide");

/**
 * A Brightspace course tile answers the pointer like CourseView's own
 * cards: up a pixel on hover (settle), pressed in on press (press spring).
 * Independent `translate`/`scale`, so D2L's own transforms are untouched.
 */
const CARD_MOTION = `@media (prefers-reduced-motion: no-preference) {
        & { transition: ${springTransitionLiteral("translate", "settle")}, ${springTransitionLiteral("scale", "settle")} !important; }
        &[href]:hover { translate: 0 -1px !important; }
        &[href]:active {
          scale: 0.98 !important;
          transition: ${springTransitionLiteral("translate", "settle")}, ${springTransitionLiteral("scale", "press")} !important;
        }
      }`;
const DIALOG_MOTION = `${UNSCOPED}
  @media (prefers-reduced-motion: no-preference) {
  .d2l-dialog-outer {
    animation-duration: ${FALL.durationMs}ms !important;
    animation-timing-function: ${FALL.easing} !important;
  }
  :host([_state="showing"]) .d2l-dialog-outer {
    animation-duration: ${GLIDE.durationMs}ms !important;
    animation-timing-function: ${GLIDE.easing} !important;
  }
  }
`;

export const SKIN_SURFACES: readonly SkinSurface[] = [
  // Frame: every page, including "other".
  { name: "page-backdrop", pages: "all", selector: "html", treatment: "backdrop" },
  // The body goes transparent over the backdrop. On page types the survey
  // measured, its text follows the tone too. In dark that is true of every
  // page: a dark navbar over a stock white page read as a broken theme.
  { name: "page-body", pages: SURVEYED, selector: BODY, treatment: "page", tokens: true },
  { name: "tool-page-body", pages: UNSURVEYED, tones: ["dark"], selector: BODY, treatment: "page", tokens: true },
  { name: "page-body-frame", pages: [...OTHER, ...DARK_TOOLS], tones: ["light"], selector: BODY, treatment: "clear", tokens: true },
  { name: "navbar", pages: "all", selector: "nav.d2l-navigation-s", treatment: "nav", tag: "d2l-labs-navigation", tokens: true },
  // The link band is a light-DOM host that D2L paints with the school's
  // branding color through this class (measured on the saved pages).
  {
    name: "navbar-band",
    pages: "all",
    selector: "nav.d2l-navigation-s d2l-labs-navigation-main-footer.d2l-branding-navigation-background-color",
    treatment: "band",
    tag: "d2l-labs-navigation-main-footer",
  },
  { name: "navbar-logo", pages: "all", selector: "nav.d2l-navigation-s .d2l-navigation-s-logo", treatment: "logo" },
  ...["link-image", "button-icon", "dropdown-button-icon"].map((control): SkinSurface => {
    const tag = `d2l-labs-navigation-${control}`;
    return {
      name: `navbar-${control}-tooltip`, pages: "all", tones: ["dark"],
      selector: `nav.d2l-navigation-s ${tag}`, treatment: "component", tag, inject: NAV_TOOLTIP,
    };
  }),
  // Same reason as the body: only where the body itself follows the tone.
  { name: "page-header", pages: SURVEYED, selector: ".d2l-page-header", treatment: "text" },
  { name: "tool-page-header", pages: UNSURVEYED, tones: ["dark"], bestEffort: true, selector: ".d2l-page-header", treatment: "text" },

  // Instructor-written HTML (announcements, descriptions). In dark it stays
  // on the dark surface and only its own ink is adjusted for contrast.
  {
    name: "authored-html", pages: "all", tones: ["dark"], selector: "d2l-html-block",
    treatment: "announcement", tag: "d2l-html-block", inject: announcementColors,
  },

  // Course home: widget tiles are cards. The course banner (which holds
  // d2l-dialog-fullscreen) is not inside a tile and stays untouched.
  { name: "homepage-widget", pages: HOMEPAGES, selector: WIDGET, treatment: "card" },
  { name: "homepage-widget-link", pages: HOMEPAGES, selector: `${WIDGET} a.d2l-link`, treatment: "link" },
  {
    name: "homepage-work-to-do-skeleton", pages: HOMEPAGES,
    selector: `${WIDGET} d2l-w2d-work-to-do`, treatment: "component", tag: "d2l-w2d-work-to-do",
    shadowPath: ["d2l-w2d-collections"],
    inject: `.d2l-w2d-collection-fixed { background-color: var(--cp-skin-solid) !important; }`,
  },
  {
    name: "homepage-widget-spinner", pages: HOMEPAGES,
    selector: `${WIDGET_CONTENT} .d2l-loading > d2l-loading-spinner`,
    treatment: "component", tag: "d2l-loading-spinner", observeWithin: WIDGET_CONTENT, inject: WIDGET_SPINNER,
  },
  {
    name: "homepage-my-courses-spinner", pages: ["home"],
    selector: MY_COURSES, treatment: "component", tag: "d2l-my-courses-v2",
    shadowPath: [COURSE_GRID[0], "d2l-loading-spinner"], inject: WIDGET_SPINNER,
  },
  {
    name: "homepage-course-grid-spinner", pages: ["home"],
    selector: MY_COURSES, treatment: "component", tag: "d2l-my-courses-v2",
    shadowPath: [...COURSE_GRID, "d2l-loading-spinner"], inject: WIDGET_SPINNER,
  },
  // Both tones (color per tone in skin.css): in light, D2L's stock white
  // card sat on the tinted widget glass and read as unthemed.
  {
    name: "homepage-course-cards", pages: ["home"],
    selector: MY_COURSES, treatment: "component", tag: "d2l-my-courses-v2",
    shadowPath: [...COURSE_GRID, "d2l-my-courses-enrollment-card", "d2l-card"],
    inject: `
      background-color: var(--cp-skin-course-card) !important;
      &[href] .d2l-card-link-container-hover, &[href][_active] .d2l-card-content {
        color: var(--d2l-theme-text-color-interactive-hover) !important;
      }
      ${CARD_MOTION}
    `,
  },
  { name: "homepage-student-help", pages: ["home"], tones: ["dark"], selector: STUDENT_HELP_FRAME, treatment: "help-frame" },
  {
    name: "homepage-profile-placeholder", pages: HOMEPAGES, tones: ["dark"], bestEffort: true,
    selector: `${WIDGET} d2l-single-profile`, treatment: "component", tag: "d2l-single-profile",
    inject: `d2l-icon.d2l-profile-image {
      background-color: var(--cp-skin-solid) !important;
      border-color: var(--cp-skin-solid) !important;
    }`,
  },
  // Calendar and work-to-do rows color their dates with generated classes
  // (`.d2l_3_13_188 { color: #202122 }`), which no token or gray remap reaches.
  {
    name: "homepage-widget-list-text",
    pages: HOMEPAGES,
    tones: ["dark"],
    selector: `${WIDGET} .d2l-datalist-item .d2l-textblock`,
    treatment: "ink",
  },
  {
    name: "homepage-calendar-row", pages: HOMEPAGES, tones: ["dark"],
    selector: `${WIDGET} .d2l-datalist.vui-list > li.d2l-datalist-item.d2l-datalist-item-actionable`, treatment: "row-hover",
  },
  // The org home shows the same banner markup ("Welcome to Brightspace!").
  { name: "course-banner", pages: HOMEPAGES, selector: ".d2l-course-banner-container", treatment: "banner" },
  // The banner's own fill (stock #f9fbff) showed around and under the image.
  { name: "homepage-banner-fill", pages: HOMEPAGES, bestEffort: true, selector: ".d2l-course-banner-container, .d2l-course-banner-container > .d2l-course-banner", treatment: "clear" },
  // The image well behind each My Courses tile: stock #f9fbff on the card.
  {
    name: "homepage-course-card-image", pages: ["home"],
    selector: MY_COURSES, treatment: "component", tag: "d2l-my-courses-v2",
    shadowPath: [...COURSE_GRID, "d2l-my-courses-enrollment-card"],
    inject: `
      .d2l-enrollment-card-image-container, .d2l-organization-image {
        background-color: transparent !important;
      }
    `,
  },

  // Grades and assignments: the content column is one reading sheet (title,
  // summary, and table together); the stubborn white rows and cells inside
  // it go clear. Never per-row glass.
  { name: "tool-sheet", pages: TABLE_PAGES, selector: SHEET, treatment: "sheet" },
  ...gridSurfaces("", TABLE_PAGES),
  // The same legacy grid on every other page (classlist, quizzes, groups).
  ...gridSurfaces("tool-", UNSURVEYED, ["dark"]),
  // Legacy attachment links use the file wrapper without a d2l-link class.
  {
    name: "assignment-attachment-link", pages: ["assignments"], tones: ["dark"],
    selector: `${GRID} span.dfl > a[href]`, treatment: "link",
  },

  { name: "discussion-and-news-sheet", pages: GENERIC_SHEET_TOOLS, tones: ["dark"], selector: SHEET, treatment: "sheet" },
  // Light: the same pages' content column becomes one sheet too, so a tool
  // page reads as part of the same Brightspace as the home page's cards
  // instead of loose white panels on the backdrop.
  { name: "tool-sheet-light", pages: GENERIC_SHEET_TOOLS, tones: ["light"], bestEffort: true, selector: SHEET, treatment: "sheet" },
  // Quizzes (list, summary, attempt): the content column is one opaque
  // sheet in both tones, so questions never sit on the backdrop gradient.
  { name: "quiz-paper", pages: ["quizzes"], bestEffort: true, selector: SHEET, treatment: "paper" },
  { name: "tool-link", pages: UNSURVEYED, tones: ["dark"], selector: `${MAIN} a.d2l-link`, treatment: "link" },

  // The two-panel layout also carries unsurveyed tools, not only Class Progress.
  { name: "progress-main", pages: ["progress", "quizzes", ...OTHER], tones: ["dark"], selector: SPLIT_MAIN, treatment: "reading" },
  { name: "progress-sidebar", pages: ["progress", "quizzes", ...OTHER], tones: ["dark"], selector: SPLIT_SIDE, treatment: "reading" },
  { name: "progress-row", pages: ["progress"], tones: ["dark"], selector: PROGRESS_ROW, treatment: "clear" },
  {
    name: "progress-row-content", pages: ["progress"], tones: ["dark"],
    selector: `${PROGRESS_ROW} > .d2l-datalist-item-content`, treatment: "clear",
  },
  {
    name: "progress-report-list", pages: ["progress"], tones: ["dark"],
    selector: `${SPLIT_SIDE} .d2l-datalist-item-content-second > .d2l-datalist-nesteditem-nestedcontainer > div`,
    treatment: "clear",
  },
  {
    name: "progress-course-heading", pages: ["progress"], tones: ["dark"],
    selector: `${PROGRESS_ROW}:not(.d2l-datalist-item-actionable) > .d2l-datalist-item-content-first .d2l-textblock`,
    treatment: "ink",
  },
  {
    name: "progress-selected-row", pages: ["progress"], tones: ["dark"],
    selector: `${PROGRESS_ROW}.d2l-le-DataListItem-Selected > .d2l-datalist-item-content`, treatment: "row-selected",
  },
  {
    name: "progress-actionable-row", pages: ["progress"], tones: ["dark"],
    selector: `${PROGRESS_ROW}.d2l-datalist-item-actionable`, treatment: "row-hover",
  },

  // Content topic: the two-panel boxes are reading surfaces. The viewer
  // iframes inside them stay stock.
  { name: "content-main", pages: ["content"], selector: SPLIT_MAIN, treatment: "reading" },
  { name: "content-side", pages: ["content"], selector: SPLIT_SIDE, treatment: "reading" },
  // Together they float as one sheet, like the grades and assignments pages.
  { name: "content-sheet", pages: ["content"], selector: `${BODY} > .d2l-twopanelselector-wrapper`, treatment: "float" },
  { name: "content-side-pane", pages: ["content"], selector: SPLIT_SIDE, treatment: "pane-start" },
  { name: "content-main-pane", pages: ["content"], selector: SPLIT_MAIN, treatment: "pane-end" },
  {
    name: "content-module-body", pages: ["content"], tones: ["dark"],
    selector: `${SPLIT_MAIN} .d2l-datalist-item-content .d2l-collapsepane > .d2l-collapsepane-content`,
    treatment: "clear",
  },
  {
    name: "content-tree-row", pages: ["content"],
    selector: `${SPLIT_SIDE} li.d2l-le-TreeAccordionItem`, treatment: "tree-row",
  },
  {
    name: "content-topic-row", pages: ["content"],
    selector: `${SPLIT_MAIN} ul.d2l-datalist > li.d2l-datalist-item`, treatment: "list-row",
  },
  // D2L draws the module progress bar as an SVG with a hard white track.
  { name: "content-progress", pages: ["content"], selector: `${SPLIT_MAIN} .d2l-progresschart svg`, treatment: "meter" },
  {
    name: "content-schedule-segment", pages: ["content"], tones: ["dark"],
    selector: `${SPLIT_MAIN} .d2l-button-filter > ul > li > a.d2l-button-filter-item`, treatment: "segment",
  },

  // Form controls. Light: exactly as D2L draws them. Dark: D2L's shape and
  // states with the skin's colors, so no bright white control sits on a
  // dark sheet. The primary button keeps D2L's blue in both tones.
  // --- Everywhere: D2L components that carry their own white (capture 2026-11-25).
  // A panel's sticky header turns opaque when the panel scrolls under it.
  {
    name: "collapsible-panel", pages: "all", bestEffort: true,
    selector: "d2l-collapsible-panel", treatment: "component", tag: "d2l-collapsible-panel",
    inject: `
      .d2l-collapsible-panel-header { background-color: transparent !important; }
      .d2l-collapsible-panel.scrolled .d2l-collapsible-panel-header {
        background-color: color-mix(in srgb, var(--cp-skin-solid) 94%, transparent) !important;
      }
    `,
  },
  // The bar of buttons that sticks to the bottom of long forms.
  {
    name: "floating-buttons", pages: "all", bestEffort: true,
    selector: "d2l-floating-buttons", treatment: "component", tag: "d2l-floating-buttons",
    inject: `
      .d2l-floating-buttons-container {
        background-color: color-mix(in srgb, var(--cp-skin-solid) 92%, transparent) !important;
        border-top-color: var(--d2l-theme-border-color-standard) !important;
      }
    `,
  },
  { name: "page-footer", pages: "all", bestEffort: true, selector: "footer.d2l-footer", treatment: "clear" },
  // The navbar's menu at narrow widths opens as a white sheet.
  {
    name: "navbar-mobile-menu", pages: "all", bestEffort: true, tones: ["dark"],
    selector: "nav.d2l-navigation-s .d2l-navigation-s-mobile-menu-content", treatment: "menu",
  },
  {
    name: "navbar-mobile-menu-item", pages: "all", bestEffort: true, tones: ["dark"],
    selector: "nav.d2l-navigation-s .d2l-navigation-s-mobile-menu-content :is(d2l-menu-item, d2l-menu-item-link)", treatment: "menu-item",
  },

  // D2L's dialogs open and close with their own keyframes (200ms ease-out
  // in, 200ms ease-in out; 400ms for fullscreen). Same keyframes, retimed:
  // they arrive on the glide spring and leave quickly, accelerating away.
  ...(["d2l-dialog", "d2l-dialog-confirm", "d2l-dialog-fullscreen"] as const).map((tag): SkinSurface => ({
    name: `dialog-motion-${tag}`, pages: "all", bestEffort: true,
    selector: tag, treatment: "component", tag, inject: DIALOG_MOTION,
  })),

  // --- Calendar: page header, side column, and the month grid's day cells.
  { name: "tool-dark-header", pages: [...OTHER, ...DARK_TOOLS], bestEffort: true, selector: ".d2l-page-header.d2l-page-header-dark", treatment: "clear" },
  { name: "calendar-side", pages: ["calendar"], bestEffort: true, selector: ".d2l-column-flip-side", treatment: "calendar-frame" },
  { name: "calendar-side-bg", pages: ["calendar"], bestEffort: true, selector: ".d2l-column-side-bg", treatment: "calendar-frame" },
  { name: "calendar-sheet", pages: ["calendar"], bestEffort: true, selector: `${SHEET}:not(:has(> .d2l-panel))`, treatment: "sheet" },
  { name: "calendar-event-frame", pages: ["calendar"], bestEffort: true, selector: `${SHEET}:has(> .d2l-panel)`, treatment: "calendar-frame" },
  { name: "calendar-panel", pages: ["calendar"], bestEffort: true, selector: ".d2l-page-main-padding > .d2l-panel", treatment: "calendar-card" },
  { name: "calendar-tasks-card", pages: ["calendar"], bestEffort: true, selector: ".d2l-column-flip-side > .d2l-column-side-padding", treatment: "calendar-card" },
  {
    name: "calendar-month", pages: ["calendar", ...HOMEPAGES], bestEffort: true,
    selector: "d2l-calendar", treatment: "component", tag: "d2l-calendar",
    inject: `
      button.d2l-calendar-date:not([aria-selected="true"]):not(.d2l-calendar-date-selected) {
        background-color: transparent !important;
        color: var(--cp-skin-text) !important;
        transition: ${springTransitionLiteral("background-color", "fade")} !important;
      }
      button.d2l-calendar-date:not([aria-selected="true"]):not(.d2l-calendar-date-selected):hover {
        background-color: color-mix(in srgb, var(--cp-skin-text) 8%, transparent) !important;
      }
    `,
  },
  // Notification settings: the app banner above the form.
  { name: "settings-banner", pages: ["settings"], bestEffort: true, selector: ".d2l-pulseapp-banner", treatment: "reading" },
  ...["home-list-section", "home-all-section"].map((section): SkinSurface => ({
    name: `discovery-cards-${section}`, pages: ["discovery"], bestEffort: true,
    selector: "discovery-app", treatment: "component", tag: "discovery-app",
    shadowPath: ["discovery-home", section, "activity-card-list", "d2l-discover-activity-card", "d2l-card"],
    inject: "background-color: var(--cp-skin-reading-surface) !important;",
  })),
  // The content viewer's collapsible side pane.
  { name: "content-viewer-pane", bestEffort: true, pages: ["content"], tones: ["dark"], selector: ".d2l-page-collapsepane-content", treatment: "reading" },
  { name: "content-viewer-pane-inner", bestEffort: true, pages: ["content"], tones: ["dark"], selector: ".d2l-page-collapsepane-content-inner", treatment: "clear" },
  { name: "content-viewer-pane-handle", bestEffort: true, pages: ["content"], tones: ["dark"], selector: ".d2l-page-collapsepane-handle", treatment: "clear" },

  { name: "stock-button", pages: "all", tones: ["light"], selector: "button.d2l-button", treatment: "stock" },
  { name: "stock-select", pages: "all", tones: ["light"], selector: "select.d2l-select", treatment: "stock" },
  { name: "stock-input", pages: "all", tones: ["light"], selector: "input.d2l-input", treatment: "stock" },
  { name: "stock-primary-button", pages: "all", tones: ["dark"], selector: "button.d2l-button[primary]", treatment: "stock" },
  {
    name: "tool-secondary-action", pages: "all", tones: ["dark"],
    selector: "button.d2l-button:not([primary]):not(.d2l-offscreen)", treatment: "secondary-action",
  },
  { name: "tool-select", pages: "all", tones: ["dark"], selector: "select.d2l-select", treatment: "select" },
  {
    name: "tool-input", pages: "all", tones: ["dark"],
    selector: 'input.d2l-input:not([type="checkbox"]):not([type="radio"])', treatment: "input",
  },
];

/** At most this many blurred surfaces may be visible before a page auto-tints (plan §3.3). */
export const GLASS_SURFACE_BUDGET = 16;

/**
 * The part of Brightspace a surface belongs to, for the per-area switches.
 * Null is the page frame (backdrop, body, form controls, instructor
 * content), which is always styled while the skin is on.
 */
export function areaOf(surface: Pick<SkinSurface, "name">): keyof BrightspaceSkinAreas | null {
  const { name } = surface;
  if (name.startsWith("navbar")) {
    return "navbar";
  }
  if (name.startsWith("homepage-") || name === "course-banner") {
    return "cards";
  }
  if (name.startsWith("content-")) {
    return "content";
  }
  if (
    name === "tool-sheet" || name === "tool-sheet-light" || name === "discussion-and-news-sheet" || name === "quiz-paper" ||
    name === "assignment-attachment-link" ||
    name.startsWith("grid-") || name.startsWith("tool-grid-") || name.startsWith("progress-")
  ) {
    return "tables";
  }
  return null;
}

/** The page types each area switch is the main content of. */
const AREA_PAGES: Record<keyof BrightspaceSkinAreas, readonly SkinPageType[]> = {
  navbar: [],
  cards: HOMEPAGES,
  tables: [...TABLE_PAGES, ...DARK_TOOLS],
  content: ["content"],
};

/**
 * In dark, a page whose own area is switched off stays stock under the
 * navbar. A dark body around D2L's white tables, tiles, or panels would push
 * light text onto white, so the whole page keeps Brightspace's colors.
 */
export function pageLeftStock(
  pageType: SkinPageType,
  tone: ThemeTone | undefined,
  areas: BrightspaceSkinAreas | undefined,
): boolean {
  return tone === "dark" && areas !== undefined &&
    (Object.keys(AREA_PAGES) as (keyof BrightspaceSkinAreas)[])
      .some((area) => !areas[area] && AREA_PAGES[area].includes(pageType));
}

export function surfacesForPage(
  pageType: SkinPageType,
  surfaces: readonly SkinSurface[] = SKIN_SURFACES,
  tone?: ThemeTone,
  areas?: BrightspaceSkinAreas,
  assessment = false,
): SkinSurface[] {
  const stockPage = pageLeftStock(pageType, tone, areas);
  return surfaces.filter((surface) => {
    if (tone && surface.tones && !surface.tones.includes(tone)) {
      return false;
    }
    if (stockPage && surface.treatment !== "backdrop" && areaOf(surface) !== "navbar") {
      return false;
    }
    const area = areas ? areaOf(surface) : null;
    if (area && areas && !areas[area]) {
      return false;
    }
    if (surface.pages === "all") {
      return true;
    }
    // "other" pages get only frame surfaces, plus anything listed for "other" explicitly.
    return surface.pages.includes(pageType);
  }).map((surface) => assessment && surface.treatment === "sheet"
    ? { ...surface, treatment: "paper" as const }
    : surface);
}

/** True when the skin owns the whole page (tokens on <body>), not just the frame. */
export function ownsPage(surfaces: readonly SkinSurface[]): boolean {
  return surfaces.some((surface) => surface.tokens && surface.selector.startsWith("body"));
}

/** Blurred treatments: the ones that count against the budget. */
export function isGlassTreatment(treatment: SkinTreatment): boolean {
  return treatment === "nav" || treatment === "card";
}
