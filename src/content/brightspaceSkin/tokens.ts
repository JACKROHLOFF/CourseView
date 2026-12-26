import type { PaletteSettings } from "@/lib/config";
import {
  D2L_MINERAL_SCALE,
  brightspaceSkinColors,
  type BrightspaceSkinColors,
  type SkinColorSource,
  type ThemeTone,
} from "@/lib/theme";

/**
 * The one table that maps D2L's tokens to skin colors. The survey showed
 * pages read `--d2l-theme-*` (never `--d2l-sem-*`), so only those are mapped,
 * by role. Status tokens are listed separately so a test can prove they are
 * never touched.
 */
export const D2L_THEME_TOKEN_ROLES = {
  "--d2l-theme-background-color-base": "base",
  "--d2l-theme-background-color-elevated": "elevated",
  "--d2l-theme-background-color-floating": "floating",
  "--d2l-theme-background-color-sunken": "sunken",
  "--d2l-theme-background-color-interactive-faint-default": "faint",
  "--d2l-theme-background-color-interactive-faint-hover": "faintHover",
  "--d2l-theme-background-color-interactive-secondary-default": "secondary",
  "--d2l-theme-background-color-interactive-secondary-hover": "secondaryHover",
  "--d2l-theme-background-color-interactive-primary-default": "accent",
  "--d2l-theme-background-color-interactive-primary-hover": "accentHover",
  "--d2l-theme-border-color-subtle": "borderSubtle",
  "--d2l-theme-border-color-standard": "borderStandard",
  "--d2l-theme-border-color-emphasized": "borderEmphasized",
  "--d2l-theme-border-color-focus": "focus",
  "--d2l-theme-text-color-static-standard": "textStandard",
  "--d2l-theme-text-color-static-subtle": "textSubtle",
  "--d2l-theme-text-color-static-faint": "textFaint",
  "--d2l-theme-text-color-interactive-default": "link",
  "--d2l-theme-text-color-interactive-hover": "linkHover",
  "--d2l-theme-brand-color-primary-default": "accent",
  "--d2l-theme-brand-color-primary-hover": "accentHover",
  "--d2l-theme-icon-color-standard": "icon",
} as const satisfies Record<`--d2l-theme-${string}`, keyof BrightspaceSkinColors>;

export type D2LThemeToken = keyof typeof D2L_THEME_TOKEN_ROLES;

/** Text tokens: each must clear 4.5:1 on every skin surface (theme.test.ts). */
export const D2L_TEXT_TOKENS: readonly D2LThemeToken[] = [
  "--d2l-theme-text-color-static-standard",
  "--d2l-theme-text-color-static-subtle",
  "--d2l-theme-text-color-static-faint",
  "--d2l-theme-text-color-interactive-default",
  "--d2l-theme-text-color-interactive-hover",
];

/** Never mapped: students rely on red meaning late. */
export const D2L_STATUS_TOKENS = [
  "--d2l-theme-status-color-default",
  "--d2l-theme-status-color-error",
  "--d2l-theme-status-color-success",
  "--d2l-theme-status-color-success-text",
  "--d2l-theme-status-color-warning",
  "--d2l-theme-status-color-warning-text",
  "--d2l-color-feedback-error",
  "--d2l-color-feedback-warning",
  "--d2l-color-feedback-success",
  "--d2l-color-feedback-action",
] as const;

/**
 * Tokens D2L derives from the ones above with `var()`. D2L declares them on
 * `<html>`, so they resolve there against D2L's own values and are inherited
 * already resolved: re-pointing the base token on `<body>` does not move
 * them. Each is re-declared here from the same skin colors, so a hovered
 * menu item or a disabled label matches the surface it sits on.
 */
export const D2L_THEME_TOKEN_DERIVED = {
  "--d2l-theme-background-color-interactive-tertiary-hover": (c) => c.secondary,
  "--d2l-theme-background-color-interactive-translucent-hover": (c) => c.accent,
  "--d2l-theme-background-color-interactive-highlighted": (c) => highlighted(c),
  "--d2l-theme-background-color-interactive-faint-disabled": (c) => `color-mix(in srgb, ${c.faint} 50%, transparent)`,
  "--d2l-theme-brand-color-highlight": (c) => highlighted(c),
  "--d2l-theme-border-color-disabled": (c) => c.borderSubtle,
  "--d2l-theme-text-color-static-disabled": (c) => `color-mix(in srgb, ${c.textStandard} 50%, transparent)`,
  "--d2l-theme-icon-color-faint": (c) => c.borderEmphasized,
  "--d2l-theme-icon-color-active": (c) => c.link,
  "--d2l-theme-badge-background-color": (c) => c.secondaryHover,
  "--d2l-theme-badge-text-color": (c) => c.textStandard,
  "--d2l-theme-backdrop-background-color": (c) => c.pageBackground,
} as const satisfies Record<`--d2l-theme-${string}`, (colors: BrightspaceSkinColors) => string>;

export type D2LDerivedToken = keyof typeof D2L_THEME_TOKEN_DERIVED;

/** A quiet wash of the accent over the base surface (selected rows, highlights). */
function highlighted(colors: BrightspaceSkinColors): string {
  return `color-mix(in srgb, ${colors.accent} ${colors.tone === "dark" ? 14 : 10}%, ${colors.base})`;
}

/**
 * Deliberately left to D2L, with the reason. A test checks that every theme
 * token Brightspace's pages read is mapped, derived, a status color, or here.
 */
export const D2L_THEME_TOKENS_LEFT_STOCK = [
  // Text and icons on D2L's own inverted surfaces, which the skin doesn't recolor.
  "--d2l-theme-text-color-static-inverted",
  "--d2l-theme-icon-color-inverted",
  // Alert badge: red means "needs attention", like the status colors.
  "--d2l-theme-notification-background-color",
  "--d2l-theme-notification-text-color",
  // Already transparent or tone-neutral; nothing to match.
  "--d2l-theme-background-color-interactive-tertiary-default",
  "--d2l-theme-background-color-interactive-translucent-default",
  "--d2l-theme-backdrop-dialog-color",
  "--d2l-theme-backdrop-opacity",
  "--d2l-theme-opacity-disabled-control",
  "--d2l-theme-opacity-disabled-link",
  "--d2l-theme-opacity-disabled-linkicon",
  // Shadow geometry and neutral shadow colors.
  "--d2l-theme-shadow-attached",
  "--d2l-theme-shadow-attached-block-end",
  "--d2l-theme-shadow-attached-block-start",
  "--d2l-theme-shadow-attached-color",
  "--d2l-theme-shadow-floating",
  "--d2l-theme-shadow-floating-blur-radius",
  "--d2l-theme-shadow-floating-color",
  "--d2l-theme-shadow-floating-offset-x",
  "--d2l-theme-shadow-floating-offset-y",
  "--d2l-theme-shadow-floating-spread-radius",
  "--d2l-theme-shadow-inset",
  "--d2l-theme-shadow-inset-blur-radius",
  "--d2l-theme-shadow-inset-color",
  "--d2l-theme-shadow-inset-offset-x",
  "--d2l-theme-shadow-inset-offset-y",
  "--d2l-theme-shadow-inset-spread-radius",
] as const;

export function d2lThemeTokens(
  colors: BrightspaceSkinColors,
): Record<D2LThemeToken | D2LDerivedToken, string> {
  const out = {} as Record<D2LThemeToken | D2LDerivedToken, string>;
  for (const [token, role] of Object.entries(D2L_THEME_TOKEN_ROLES) as [D2LThemeToken, keyof BrightspaceSkinColors][]) {
    out[token] = String(colors[role]);
  }
  for (const [token, derive] of Object.entries(D2L_THEME_TOKEN_DERIVED) as [
    D2LDerivedToken,
    (colors: BrightspaceSkinColors) => string,
  ][]) {
    out[token] = derive(colors);
  }
  return out;
}

/** D2L's stock gray values (D2L 20.26, survey); "stock" surfaces get these back. */
export const D2L_MINERAL_STOCK: Record<`--d2l-color-${string}`, string> = {
  "--d2l-color-regolith": "#f9fbff",
  "--d2l-color-sylvite": "#f1f5fb",
  "--d2l-color-gypsum": "#e3e9f1",
  "--d2l-color-mica": "#cdd5dc",
  "--d2l-color-corundum": "#b1b9be",
  "--d2l-color-chromite": "#90989d",
  "--d2l-color-galena": "#6e7477",
  "--d2l-color-tungsten": "#494c4e",
  "--d2l-color-ferrite": "#202122",
};

/** Mineral grays by role (dark tone only); applied inside listed surfaces, never on `html`. */
export function d2lMineralTokens(colors: BrightspaceSkinColors): Record<`--d2l-color-${string}`, string> {
  if (!colors.mineral) {
    return {};
  }
  const out: Record<`--d2l-color-${string}`, string> = {};
  for (const gray of D2L_MINERAL_SCALE) {
    out[`--d2l-color-${gray}`] = colors.mineral[gray];
  }
  return out;
}

/** Skin-private variables the treatments in skin.css read. */
export function skinVariables(colors: BrightspaceSkinColors): Record<`--cp-skin-${string}`, string> {
  return {
    "--cp-skin-page": colors.pageBackground,
    "--cp-skin-backdrop": colors.backdrop,
    "--cp-skin-glass": colors.glassSurface,
    "--cp-skin-nav-glass": colors.navSurface,
    "--cp-skin-band-glass": colors.bandSurface,
    "--cp-skin-band-solid": colors.bandSolid,
    "--cp-skin-on-band": colors.onBand,
    "--cp-skin-on-accent": colors.textOnAccent,
    "--cp-skin-accent-line": colors.accentLine,
    "--cp-skin-reading": colors.readingSurface,
    "--cp-skin-solid": colors.solidSurface,
    "--cp-skin-text": colors.textStandard,
    "--cp-skin-border": colors.borderSubtle,
    "--cp-skin-link": colors.link,
    "--cp-skin-rim": colors.glassRim,
    "--cp-skin-highlight": colors.glassHighlight,
    "--cp-skin-shadow": colors.glassShadow,
    "--cp-skin-blur": colors.shape.blur,
    "--cp-skin-saturate": colors.shape.saturate,
    "--cp-skin-radius-card": colors.shape.radiusCard,
    "--cp-skin-radius-reading": colors.shape.radiusReading,
  };
}

export function skinColorsFor(
  tone: ThemeTone,
  palette?: PaletteSettings,
  source: SkinColorSource = "palette",
): BrightspaceSkinColors {
  return brightspaceSkinColors(tone, palette, source);
}
