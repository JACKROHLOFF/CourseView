import { cancelThemeUpdate, updateTheme } from "./themeTransition";
import {
  DEFAULT_APPEARANCE_SETTINGS,
  TUNING_RANGES,
  type AppearanceMaterial,
  type ThemeTuning,
  type AppearanceSettings,
  type PaletteSettings,
} from "@/lib/config";

export type CourseViewThemeVariables = Record<`--${string}`, string>;

export type ThemeTone = "light" | "dark";

export type ResolvedAppearance = {
  tone: ThemeTone;
  material: AppearanceMaterial;
  palette?: PaletteSettings;
};

/** Built-in choices shared by setup and Settings. Custom colors live in Settings. */
export const PALETTE_PRESET_OPTIONS: Array<{ value: Exclude<PaletteSettings["preset"], "custom">; label: string }> = [
  { value: "usc", label: "USC" },
  { value: "brightspace", label: "Brightspace" },
  { value: "ocean", label: "Ocean" },
  { value: "forest", label: "Forest" },
  { value: "dusk", label: "Dusk" },
  { value: "sunset", label: "Sunset" },
  { value: "rose", label: "Rose" },
  { value: "midnight", label: "Midnight" },
  { value: "graphite", label: "Graphite" },
];

export const PALETTE_PRESETS: Record<Exclude<PaletteSettings["preset"], "custom">, {
  light: { accent: string; highlight: string };
  dark: { accent: string; highlight: string };
}> = {
  usc: {
    light: { accent: "#990000", highlight: "#ffcc00" },
    dark: { accent: "#d14a52", highlight: "#e5b257" },
  },
  ocean: {
    light: { accent: "#1769aa", highlight: "#62b6cb" },
    dark: { accent: "#67b7f2", highlight: "#8ed1c7" },
  },
  forest: {
    light: { accent: "#2f6b45", highlight: "#b7d77a" },
    dark: { accent: "#78c58a", highlight: "#d3e58b" },
  },
  dusk: {
    light: { accent: "#6b4c9a", highlight: "#d48ab4" },
    dark: { accent: "#b89be8", highlight: "#efb0ce" },
  },
  sunset: {
    light: { accent: "#b4441f", highlight: "#f2a65a" },
    dark: { accent: "#f08a5d", highlight: "#f6c177" },
  },
  rose: {
    light: { accent: "#a8325e", highlight: "#f3a6b8" },
    dark: { accent: "#ee8fb0", highlight: "#f7c6b0" },
  },
  midnight: {
    light: { accent: "#3346a8", highlight: "#59c3d6" },
    dark: { accent: "#8fa2ff", highlight: "#7fe0e6" },
  },
  graphite: {
    light: { accent: "#4b5563", highlight: "#cbd5e1" },
    dark: { accent: "#aeb9ca", highlight: "#e2e8f0" },
  },
  // Brightspace's own blue on Brightspace's own grays: no CourseView hue.
  brightspace: {
    light: { accent: "#006fbf", highlight: "#29a6ff" },
    dark: { accent: "#29a6ff", highlight: "#8ad0ff" },
  },
};

type ThemeDefinition = {
  tone: ThemeTone;
  accent: string;
  highlight: string;
  backgroundPrimary?: string;
  backgroundSurface?: string;
  backgroundElevated?: string;
  backgroundSubtle?: string;
  /** Replaces individual neutrals (text, borders, quiet buttons) for this definition. */
  neutrals?: Record<string, string>;
};

// USC cardinal and gold stay the accent and highlight in both tones.
const TONE_DEFINITIONS: Record<ThemeTone, ThemeDefinition> = {
  light: {
    tone: "light",
    accent: "#990000",
    highlight: "#ffcc00",
    backgroundPrimary: "#efe9e0",
    backgroundSurface: "#ffffff",
    backgroundElevated: "#ffffff",
    backgroundSubtle: "#f1ede7",
  },
  dark: {
    tone: "dark",
    accent: "#d14a52",
    highlight: "#e5b257",
    backgroundPrimary: "#0b1220",
    backgroundSurface: "#111a2b",
    backgroundElevated: "#162136",
    backgroundSubtle: "#1b2942",
  },
};

/**
 * Brightspace's own neutrals (D2L 20.26: its light tokens, and the dark set
 * it ships under `data-color-mode="dark"`). Used by the "Brightspace" palette
 * and by the skin when the student keeps Brightspace's colors, so nothing
 * warm, navy, or cardinal is laid over the page.
 */
const NEUTRAL_DEFINITIONS: Record<ThemeTone, ThemeDefinition> = {
  light: {
    tone: "light",
    accent: "#006fbf",
    highlight: "#29a6ff",
    backgroundPrimary: "#f6f7f8",
    backgroundSurface: "#ffffff",
    backgroundElevated: "#ffffff",
    backgroundSubtle: "#f1f5fb",
    neutrals: {
      textPrimary: "#202122",
      textSecondary: "#494c4e",
      textMuted: "#6e7477",
      borderSubtle: "#e3e9f1",
      borderDefault: "#cdd5dc",
      borderStrong: "#b1b9be",
      actionSecondaryHover: "#f1f5fb",
      actionSecondaryActive: "#e3e9f1",
      actionSecondaryDisabled: "#f1f5fb",
    },
  },
  dark: {
    tone: "dark",
    accent: "#29a6ff",
    highlight: "#8ad0ff",
    backgroundPrimary: "#161718",
    backgroundSurface: "#202122",
    backgroundElevated: "#27292a",
    backgroundSubtle: "#2c2e30",
    neutrals: {
      textPrimary: "#e6e9ec",
      textSecondary: "#cdd5dc",
      textMuted: "#a4abb0",
      borderSubtle: "#303335",
      borderDefault: "#494c4e",
      borderStrong: "#6e7477",
      actionSecondaryBg: "#2c2e30",
      actionSecondaryHover: "#383b3d",
      actionSecondaryActive: "#262829",
      actionSecondaryDisabled: "#222425",
      backgroundOverlay: "rgba(0, 0, 0, 0.64)",
      backdropDim: "rgba(0, 0, 0, 0.55)",
    },
  },
};

/**
 * Glass tint opacity behind text. Chosen so muted text keeps 4.5:1 contrast
 * even over a page of the opposite tone (see theme.test.ts).
 */
export const GLASS_TINT_ALPHA: Record<ThemeTone, { base: number; strong: number }> = {
  light: { base: 0.82, strong: 0.9 },
  dark: { base: 0.86, strong: 0.92 },
};

/** How much of the original neutral survives when surfaces take on the accent. */
const NEUTRAL_TINT_WEIGHT: Record<NonNullable<PaletteSettings["tint"]>, number> = {
  neutral: 1,
  soft: 0.96,
  rich: 0.9,
};

/** Multiplier on backdrop color strength. */
const BACKDROP_INTENSITY: Record<NonNullable<PaletteSettings["intensity"]>, number> = {
  soft: 0.6,
  balanced: 1,
  vivid: 1.3,
};

/** Share of the original neutral that survives the accent tint (1 = untinted). */
function neutralWeight(palette: PaletteSettings | undefined): number {
  const fine = palette?.tuning?.surfaceTint;
  return fine !== undefined ? 1 - fine : NEUTRAL_TINT_WEIGHT[palette?.tint ?? "soft"];
}

/** Backdrop color strength: the slider when set, otherwise Soft/Balanced/Vivid. */
function backdropStrength(palette: PaletteSettings | undefined): number {
  return palette?.tuning?.backdropStrength ?? BACKDROP_INTENSITY[palette?.intensity ?? "balanced"];
}

/** Glass clarity, 0 (frosted) to 1 (clear); 0.5 is the stock look. */
function clarityOf(palette: PaletteSettings | undefined): number {
  return palette?.tuning?.clarity ?? TUNING_RANGES.clarity.fallback;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * A page or surface color the student picked is only used when it suits the
 * tone: a light surface under dark-mode text (or the reverse) can't be made
 * readable by adjusting the text, so it is ignored.
 */
function fitsTone(hex: string | undefined, tone: ThemeTone): string | null {
  const color = normalizeHex(hex);
  if (!color) {
    return null;
  }
  const luminance = luminanceForHex(color);
  return (tone === "dark" ? luminance <= 0.2 : luminance >= 0.55) ? color : null;
}

function buildThemeVariables(
  definition: ThemeDefinition,
  palette: { accent: string; highlight: string },
  tintNeutrals = true,
  paletteSettings?: PaletteSettings,
): CourseViewThemeVariables {
  const paletteAccent = normalizeHex(palette.accent) ?? "#990000";
  const weight = neutralWeight(paletteSettings);
  const tintedBackground = (value: string): string =>
    tintNeutrals ? mixHex(value, paletteAccent, weight) : value;
  const base = definition.tone === "dark"
    ? {
        backgroundPrimary: tintedBackground(definition.backgroundPrimary ?? "#0b1220"),
        backgroundSurface: tintedBackground(definition.backgroundSurface ?? "#111a2b"),
        backgroundElevated: tintedBackground(definition.backgroundElevated ?? "#162136"),
        backgroundSubtle: tintedBackground(definition.backgroundSubtle ?? "#1b2942"),
        backgroundOverlay: "rgba(5, 10, 20, 0.64)",
        textPrimary: "#e5ecf6",
        textSecondary: "#b8c4d9",
        // Brighter than 2.5's #8ea0bc so muted text clears 4.5:1 on glass.
        textMuted: "#a7b4ca",
        borderSubtle: "#23324d",
        borderDefault: "#314566",
        borderStrong: "#4b638a",
        actionSecondaryBg: "#1b2942",
        actionSecondaryHover: "#243755",
        actionSecondaryActive: "#18253c",
        actionSecondaryDisabled: "#162033",
        actionPrimaryDisabled: "#734247",
        actionPrimaryDisabledText: "#d8e0ef",
        focusRing: "#e3b341",
        linkPrimary: "#8bc5ff",
        linkHover: "#b7dcff",
        statusSuccessBg: "#173f2b",
        statusSuccessText: "#b7f7d5",
        statusSuccessBorder: "#1f6a43",
        statusWarningBg: "#473215",
        statusWarningText: "#ffd9a3",
        statusWarningBorder: "#7f5622",
        statusDangerBg: "#53232a",
        statusDangerText: "#ffd2d7",
        statusDangerBorder: "#8d3440",
        shadowSm: "0 1px 2px rgba(2, 6, 23, 0.4), 0 1px 1px rgba(2, 6, 23, 0.3)",
        shadowMd: "0 2px 6px rgba(2, 6, 23, 0.4), 0 12px 30px rgba(2, 6, 23, 0.5)",
        shadowLg: "0 6px 16px rgba(2, 6, 23, 0.46), 0 22px 56px rgba(2, 6, 23, 0.6)",
        highlightText: "#f2cf7a",
        focusOutline: "#e5b257",
        glassRim: "linear-gradient(160deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0.06) 38%, rgba(255, 255, 255, 0.02) 62%, rgba(255, 255, 255, 0.09))",
        glassHighlight: "inset 0 1px 0 rgba(255, 255, 255, 0.07)",
        glassShadow: "0 1px 2px rgba(2, 6, 23, 0.32), 0 10px 32px rgba(2, 6, 23, 0.42)",
        glassFill: "rgba(255, 255, 255, 0.06)",
        glassFillHover: "rgba(255, 255, 255, 0.11)",
        backdropDim: "rgba(3, 7, 16, 0.55)",
        skeleton: "rgba(255, 255, 255, 0.08)",
        skeletonShine: "rgba(255, 255, 255, 0.16)",
      }

    : {
        backgroundPrimary: tintedBackground(definition.backgroundPrimary ?? "#efe9e0"),
        backgroundSurface: tintedBackground(definition.backgroundSurface ?? "#ffffff"),
        backgroundElevated: tintedBackground(definition.backgroundElevated ?? "#ffffff"),
        backgroundSubtle: tintedBackground(definition.backgroundSubtle ?? "#f1ede7"),
        backgroundOverlay: "rgba(33, 29, 25, 0.4)",
        textPrimary: "#211d19",
        textSecondary: "#4a453e",
        // Darker than 2.5's #777067 so it clears 4.5:1 on glass over dark content.
        textMuted: "#5f584f",
        borderSubtle: "#ece6dd",
        borderDefault: "#ece6dd",
        borderStrong: "#ddd5c8",
        actionSecondaryBg: "#ffffff",
        actionSecondaryHover: "#f1ede7",
        actionSecondaryActive: "#e8e2d8",
        actionSecondaryDisabled: "#f1ede7",
        actionPrimaryDisabled: "#d4a8a0",
        actionPrimaryDisabledText: "#fff7f8",
        focusRing: "rgba(153, 0, 0, 0.22)",
        linkPrimary: "#990000",
        linkHover: "#730000",
        statusSuccessBg: "#e4f3ea",
        statusSuccessText: "#16693a",
        statusSuccessBorder: "#b7dfc5",
        statusWarningBg: "#fdf3d2",
        statusWarningText: "#8a6100",
        statusWarningBorder: "#f0dfa0",
        statusDangerBg: "#fbeae8",
        statusDangerText: "#a92318",
        statusDangerBorder: "#ecccc8",
        shadowSm: "0 1px 3px rgba(33, 29, 25, 0.05)",
        shadowMd: "0 1px 3px rgba(33, 29, 25, 0.05)",
        shadowLg: "0 1px 3px rgba(33, 29, 25, 0.05)",
        highlightText: "#6e5200",
        focusOutline: "#990000",
        glassRim: "linear-gradient(160deg, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0.35) 38%, rgba(120, 100, 80, 0.14) 62%, rgba(255, 255, 255, 0.7))",
        glassHighlight: "inset 0 1px 0 rgba(255, 255, 255, 0.9)",
        glassShadow: "0 1px 2px rgba(33, 29, 25, 0.06), 0 8px 28px rgba(33, 29, 25, 0.1)",
        glassFill: "rgba(255, 255, 255, 0.55)",
        glassFillHover: "rgba(255, 255, 255, 0.8)",
        backdropDim: "rgba(33, 29, 25, 0.32)",
        skeleton: "rgba(33, 29, 25, 0.07)",
        skeletonShine: "rgba(255, 255, 255, 0.7)",
      };

  Object.assign(base, definition.neutrals);

  // Colors the student set outright for this tone. Text is re-checked for
  // contrast further down, like every other text color.
  const picked = paletteSettings?.colors?.[definition.tone];
  const pickedPage = fitsTone(picked?.page, definition.tone);
  const pickedSurface = fitsTone(picked?.surface, definition.tone);
  const pickedText = normalizeHex(picked?.text);
  const toward = definition.tone === "dark" ? "#ffffff" : "#000000";
  if (pickedPage) {
    base.backgroundPrimary = pickedPage;
  }
  if (pickedSurface) {
    base.backgroundSurface = pickedSurface;
    base.backgroundElevated = definition.tone === "dark" ? mixHex(pickedSurface, toward, 0.95) : pickedSurface;
    base.backgroundSubtle = mixHex(pickedSurface, toward, 0.93);
    base.actionSecondaryBg = definition.tone === "dark" ? base.backgroundSubtle : pickedSurface;
    base.actionSecondaryHover = mixHex(pickedSurface, toward, 0.88);
    base.actionSecondaryActive = mixHex(pickedSurface, toward, 0.84);
    base.borderSubtle = mixHex(pickedSurface, toward, 0.9);
    base.borderDefault = mixHex(pickedSurface, toward, 0.84);
    base.borderStrong = mixHex(pickedSurface, toward, 0.72);
  }
  if (pickedText) {
    base.textPrimary = pickedText;
    base.textSecondary = mixHex(pickedText, base.backgroundSurface, 0.82);
    base.textMuted = mixHex(pickedText, base.backgroundSurface, 0.68);
  }

  // Borders lean the same way as the surfaces they sit on, so the gray scale
  // keeps its order (surface < border) at any tint strength.
  base.borderSubtle = tintedBackground(base.borderSubtle);
  base.borderDefault = tintedBackground(base.borderDefault);
  base.borderStrong = tintedBackground(base.borderStrong);

  const startingAccent = paletteAccent;
  const { accent, textOnAccent } = ensureAccessibleAccent(startingAccent);
  const actionPrimaryHover = mixHex(accent, definition.tone === "dark" ? "#ffffff" : "#000000", definition.tone === "dark" ? 0.86 : 0.88);
  const actionPrimaryActive = mixHex(accent, "#000000", definition.tone === "dark" ? 0.72 : 0.8);
  const highlight = normalizeHex(palette.highlight) ?? "#ffcc00";
  // The hand-tuned USC values below only suit cardinal and gold. Any other
  // palette derives the same roles from its own colors (see further down).
  // Decided from the settings, not the accent: in dark, USC's cardinal is
  // lightened for contrast before it gets here, yet it is still stock USC.
  const stockColors = definition === TONE_DEFINITIONS[definition.tone] && (
    !paletteSettings ||
    paletteSettings.preset === "usc" && !paletteSettings.accent && !paletteSettings.highlight
  );
  const highlightSoft = definition.tone === "dark"
    ? rgbaFromHex(highlight, 0.24)
    : stockColors ? "#fff0bf" : mixHex(highlight, base.backgroundSurface, 0.28);
  const accentSoft = definition.tone === "dark"
    ? rgbaFromHex(accent, 0.24)
    : stockColors ? "#f7eae8" : mixHex(accent, base.backgroundSurface, 0.1);
  const panelGradient = base.backgroundElevated;
  // Panel glass floats over arbitrary page content, so clarity only moves
  // it within a narrow, always-readable band.
  const clarityShift = (0.5 - clarityOf(paletteSettings)) * 0.2;
  const tint = {
    base: clamp(GLASS_TINT_ALPHA[definition.tone].base + clarityShift, 0.74, 0.95),
    strong: clamp(GLASS_TINT_ALPHA[definition.tone].strong + clarityShift, 0.84, 0.97),
  };
  const tuning = paletteSettings?.tuning;
  // Accent-tinted neutrals shift the glass a little; nudge text so it still
  // clears 4.5:1 on glass over a white or black page (no-op for stock USC).
  const panelGlass = [
    rgbaFromHex(base.backgroundSurface, tint.base),
    rgbaFromHex(base.backgroundSurface, tint.strong),
  ];
  const textSurfaces = [
    ...panelGlass.flatMap((glass) => [compositeOver(glass, "#ffffff"), compositeOver(glass, "#000000")]),
    base.backgroundSurface,
  ];
  base.textPrimary = ensureReadableOn(base.textPrimary, textSurfaces, definition.tone);
  base.textSecondary = ensureReadableOn(base.textSecondary, textSurfaces, definition.tone);
  base.textMuted = ensureReadableOn(base.textMuted, textSurfaces, definition.tone);
  if (!stockColors) {
    const dark = definition.tone === "dark";
    // Dark links lean toward the text color so they don't glow; light links
    // are the accent itself, darkened only as far as contrast needs.
    base.linkPrimary = ensureReadableOn(
      dark ? mixHex(accent, base.textPrimary, 0.55) : accent,
      textSurfaces,
      definition.tone,
    );
    base.linkHover = ensureReadableOn(
      mixHex(base.linkPrimary, dark ? "#ffffff" : "#000000", 0.78),
      textSurfaces,
      definition.tone,
    );
    base.focusOutline = ensureReadableOn(dark ? highlight : accent, textSurfaces, definition.tone);
    base.focusRing = dark ? base.focusOutline : rgbaFromHex(accent, 0.22);
    base.highlightText = ensureReadableOn(highlight, textSurfaces, definition.tone);
    base.actionPrimaryDisabled = mixHex(accent, base.backgroundSurface, dark ? 0.42 : 0.35);
    base.actionPrimaryDisabledText = dark ? base.textSecondary : "#ffffff";
  }
  // Use a neutral ink color that stays readable over both possible page tones.
  const accentInk = bestTextForBackgrounds([
    compositeOver(rgbaFromHex(base.backgroundSurface, tint.base), "#ffffff"),
    compositeOver(rgbaFromHex(base.backgroundSurface, tint.base), "#000000"),
  ]);

  return {
    "--courseview-background-primary": base.backgroundPrimary,
    "--courseview-background-surface": base.backgroundSurface,
    "--courseview-background-elevated": base.backgroundElevated,
    "--courseview-background-subtle": base.backgroundSubtle,
    "--courseview-background-overlay": base.backgroundOverlay,
    "--courseview-text-primary": base.textPrimary,
    "--courseview-text-secondary": base.textSecondary,
    "--courseview-text-muted": base.textMuted,
    "--courseview-text-on-accent": textOnAccent,
    "--courseview-border-subtle": base.borderSubtle,
    "--courseview-border-default": base.borderDefault,
    "--courseview-border-strong": base.borderStrong,
    "--courseview-action-primary-bg": accent,
    "--courseview-action-primary-hover": actionPrimaryHover,
    "--courseview-action-primary-active": actionPrimaryActive,
    "--courseview-action-primary-disabled": base.actionPrimaryDisabled,
    "--courseview-action-primary-disabled-text": base.actionPrimaryDisabledText,
    "--courseview-action-secondary-bg": base.actionSecondaryBg,
    "--courseview-action-secondary-hover": base.actionSecondaryHover,
    "--courseview-action-secondary-active": base.actionSecondaryActive,
    "--courseview-action-secondary-disabled": base.actionSecondaryDisabled,
    "--courseview-focus-ring": base.focusRing,
    "--courseview-link-primary": base.linkPrimary,
    "--courseview-link-hover": base.linkHover,
    "--courseview-accent-highlight": highlight,
    "--courseview-accent-highlight-soft": highlightSoft,
    "--courseview-accent-soft": accentSoft,
    "--courseview-status-success-bg": base.statusSuccessBg,
    "--courseview-status-success-text": base.statusSuccessText,
    "--courseview-status-success-border": base.statusSuccessBorder,
    "--courseview-status-warning-bg": base.statusWarningBg,
    "--courseview-status-warning-text": base.statusWarningText,
    "--courseview-status-warning-border": base.statusWarningBorder,
    "--courseview-status-danger-bg": base.statusDangerBg,
    "--courseview-status-danger-text": base.statusDangerText,
    "--courseview-status-danger-border": base.statusDangerBorder,
    "--courseview-shadow-sm": base.shadowSm,
    "--courseview-shadow-md": base.shadowMd,
    "--courseview-shadow-lg": base.shadowLg,
    "--courseview-panel-bg": panelGradient,
    "--courseview-accent-highlight-text": base.highlightText,
    "--courseview-focus-outline": base.focusOutline,
    "--courseview-accent-ink": accentInk,

    // Liquid Glass. Blur, saturation, radii, and refraction scale are
    // tone-independent and live in the stylesheets so the Solid and
    // reduced-transparency fallbacks can override them.
    "--cp-glass-tint": rgbaFromHex(base.backgroundSurface, tint.base),
    "--cp-glass-tint-strong": rgbaFromHex(base.backgroundSurface, tint.strong),
    "--cp-solid-tint": base.backgroundSurface,
    "--cp-glass-fill": base.glassFill,
    "--cp-glass-fill-hover": base.glassFillHover,
    "--cp-glass-rim": base.glassRim,
    "--cp-glass-highlight": base.glassHighlight,
    "--cp-glass-shadow": base.glassShadow,
    "--cp-backdrop-dim": base.backdropDim,
    "--cp-skeleton": base.skeleton,
    "--cp-skeleton-shine": base.skeletonShine,
    // Always written, so moving a slider back to its default clears the old value.
    "--cp-glass-blur": `${Math.min(tuning?.blur ?? 20, 30)}px`,
    "--cp-glass-saturate": `${tuning?.saturation ?? 170}%`,
    "--cp-glass-radius-lg": `${tuning?.radius ?? 18}px`,
    "--cp-glass-radius-md": `${Math.min(tuning?.radius ?? 12, 12)}px`,
    "--cp-backdrop": backdropForPalette(
      paletteSettings ?? { preset: "custom", accent, highlight, backdrop: "gradient" },
      definition.tone,
    ),

    // Legacy aliases kept during migration.
    "--courseview-bg": base.backgroundPrimary,
    "--courseview-surface": base.backgroundSurface,
    "--courseview-surface-2": base.backgroundSubtle,
    "--courseview-border": base.borderDefault,
    "--courseview-text": base.textPrimary,
    "--courseview-text-dim": base.textSecondary,
    "--courseview-text-mute": base.textMuted,
    "--courseview-cardinal": accent,
    "--courseview-cardinal-hover": actionPrimaryHover,
    "--courseview-gold": highlight,
    "--courseview-gold-soft": highlightSoft,
    "--courseview-primary-button-text": textOnAccent,
    "--courseview-accent-text": bestAccessibleText(highlight),
  };
}

const TONE_VARIABLES: Record<ThemeTone, CourseViewThemeVariables> = {
  light: buildThemeVariables(TONE_DEFINITIONS.light, PALETTE_PRESETS.usc.light, false),
  dark: buildThemeVariables(TONE_DEFINITIONS.dark, PALETTE_PRESETS.usc.dark, false),
};

export function paletteForSettings(
  palette: PaletteSettings | undefined,
  tone: ThemeTone,
): { accent: string; highlight: string; adjusted: boolean } {
  const next = palette ?? DEFAULT_APPEARANCE_SETTINGS.palette;
  const preset = next.preset === "custom" ? null : PALETTE_PRESETS[next.preset];
  const presetAccent: string | undefined = preset ? preset[tone].accent : undefined;
  const sourceAccent: string =
    normalizeHex(next.accent) ?? presetAccent ?? PALETTE_PRESETS.usc[tone].accent;
  const accessible = ensureAccessibleAccent(sourceAccent);
  let adjustedAccent = accessible.accent;
  let attempt = 0;
  const targetSurface = tone === "dark"
    ? (next.preset === "brightspace" ? "#202122" : "#111a2b")
    : "#ffffff";
  while (contrastRatio(adjustedAccent, targetSurface) < 4.5 && attempt < 12) {
    adjustedAccent = tone === "dark"
      ? mixHex(adjustedAccent, "#ffffff", 0.88)
      : mixHex(adjustedAccent, "#000000", 0.88);
    attempt += 1;
  }
  const textOnAccent = ensureAccessibleAccent(adjustedAccent);
  const presetHighlight: string | undefined = preset ? preset[tone].highlight : undefined;
  const sourceHighlight: string | undefined = normalizeHex(next.highlight) ?? presetHighlight;
  return {
    accent: textOnAccent.accent,
    highlight: sourceHighlight ?? rotateHue(textOnAccent.accent, 40),
    adjusted: textOnAccent.accent.toLowerCase() !== sourceAccent.toLowerCase(),
  };
}

/** True for the "Brightspace" palette with no custom colors laid over it. */
export function isBrightspacePalette(palette: PaletteSettings | undefined): boolean {
  return palette?.preset === "brightspace" && !palette.accent && !palette.highlight;
}

export function backdropForPalette(palette: PaletteSettings | undefined, tone: ThemeTone): string {
  if (isBrightspacePalette(palette)) {
    // Brightspace's page is a flat gray; so is this palette.
    return "none";
  }
  const colors = paletteForSettings(palette, tone);
  const alpha = Math.min(0.5, (tone === "dark" ? 0.18 : 0.14) * backdropStrength(palette));
  if (palette?.backdrop === "none" || alpha === 0) {
    return "none";
  }
  if (palette?.backdrop === "plain") {
    return `linear-gradient(180deg, ${rgbaFromHex(colors.accent, alpha)}, transparent 70%)`;
  }
  if (palette?.backdrop === "aurora") {
    return [
      `linear-gradient(115deg, ${rgbaFromHex(colors.accent, alpha)}, transparent 46%)`,
      `linear-gradient(245deg, ${rgbaFromHex(colors.highlight, alpha)}, transparent 52%)`,
    ].join(", ");
  }
  if (palette?.backdrop === "mesh") {
    return [
      `radial-gradient(110% 80% at 0% 0%, ${rgbaFromHex(colors.accent, alpha)}, transparent 65%)`,
      `radial-gradient(90% 70% at 100% 20%, ${rgbaFromHex(colors.highlight, alpha)}, transparent 68%)`,
      `radial-gradient(100% 80% at 30% 100%, ${rgbaFromHex(colors.accent, alpha / 2)}, transparent 72%)`,
    ].join(", ");
  }
  return [
    `radial-gradient(120% 90% at 0% 0%, ${rgbaFromHex(colors.accent, alpha)}, transparent 68%)`,
    `radial-gradient(100% 80% at 100% 30%, ${rgbaFromHex(colors.highlight, alpha)}, transparent 70%)`,
  ].join(", ");
}

export function themeVariablesForTone(
  tone: ThemeTone,
  palette?: PaletteSettings,
): CourseViewThemeVariables {
  // Stock USC keeps its hand-tuned neutrals unless a tint is asked for.
  const stockUsc = !palette ||
    palette.preset === "usc" && !palette.accent && !palette.highlight;
  if (
    !palette ||
    stockUsc && !palette.tint && !palette.intensity && !palette.tuning && !palette.colors &&
      palette.backdrop === "gradient"
  ) {
    return TONE_VARIABLES[tone];
  }
  if (isBrightspacePalette(palette)) {
    return buildThemeVariables(
      NEUTRAL_DEFINITIONS[tone],
      paletteForSettings(palette, tone),
      palette.tint === "soft" || palette.tint === "rich" || (palette.tuning?.surfaceTint ?? 0) > 0,
      palette,
    );
  }
  const colors = paletteForSettings(palette, tone);
  return buildThemeVariables(
    TONE_DEFINITIONS[tone],
    colors,
    palette.tuning?.surfaceTint !== undefined
      ? palette.tuning.surfaceTint > 0
      : !(stockUsc && (!palette.tint || palette.tint === "neutral")),
    palette,
  );
}

export function resolveAppearance(
  appearance: Pick<AppearanceSettings, "mode" | "material"> &
    Partial<Pick<AppearanceSettings, "palette" | "brightspace">>,
  prefersDark: boolean,
): ResolvedAppearance {
  const next = appearance ?? DEFAULT_APPEARANCE_SETTINGS;
  const tone: ThemeTone =
    next.mode === "auto" ? (prefersDark ? "dark" : "light") : next.mode;
  return {
    tone,
    material: next.material === "solid" ? "solid" : "glass",
    palette: next.palette ?? DEFAULT_APPEARANCE_SETTINGS.palette,
  };
}

/** Keep the skin's material in sync until a different Advanced choice overrides it. */
export function appearanceWithMaterial(
  appearance: AppearanceSettings,
  material: AppearanceMaterial,
  advanced: boolean,
): AppearanceSettings {
  const followsMaterial = !advanced || appearance.brightspace.glass === (appearance.material === "glass");
  return {
    ...appearance,
    material,
    brightspace: followsMaterial
      ? { ...appearance.brightspace, glass: material === "glass" }
      : appearance.brightspace,
  };
}

export function systemPrefersDark(): boolean {
  try {
    return typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

/**
 * Applies CourseView's tokens to one of CourseView's own elements (a shadow
 * host, or the popup's document). Never call this on a Brightspace element.
 * Returns false when nothing changed, so callers on a hot path stay cheap.
 */
const appearanceApplied = new WeakSet<HTMLElement>();

export function applyAppearance(target: HTMLElement, resolved: ResolvedAppearance): boolean {
  const initialized = appearanceApplied.has(target);
  appearanceApplied.add(target);
  const palette = resolved.palette ?? DEFAULT_APPEARANCE_SETTINGS.palette;
  const paletteKey = JSON.stringify(palette);
  if (
    target.dataset.cpTone === resolved.tone &&
    target.dataset.cpMaterial === resolved.material &&
    target.dataset.cpPalette === paletteKey
  ) {
    cancelThemeUpdate(target.ownerDocument, target);
    return false;
  }
  const animate = initialized && target.isConnected && target.dataset.cpTone !== resolved.tone;
  updateTheme(target.ownerDocument, target, () => {
    for (const [key, value] of Object.entries(themeVariablesForTone(resolved.tone, palette))) {
      target.style.setProperty(key, value);
    }
    target.style.setProperty("color-scheme", resolved.tone);
    target.dataset.cpTone = resolved.tone;
    target.dataset.cpMaterial = resolved.material;
    target.dataset.cpPalette = paletteKey;
  }, animate);
  return true;
}

/**
 * Colors for the opt-in Brightspace skin, by role. Built from the same theme
 * variables as the panel so the page and CourseView always agree; the skin's
 * token table (content/brightspaceSkin/tokens.ts) only renames these.
 *
 * D2L's status colors (late, missed, error, success) are deliberately absent.
 */
/** Whose colors the skin puts on Brightspace: the palette's, or Brightspace's own. */
export type SkinColorSource = "palette" | "brightspace";

export type BrightspaceSkinColors = {
  tone: ThemeTone;
  /**
   * "brightspace": the skin keeps its shapes (cards, sheets, glass, radii)
   * and leaves every color to Brightspace: no palette backdrop, band, links,
   * or token mapping.
   */
  source: SkinColorSource;
  pageBackground: string;
  backdrop: string;
  base: string;
  elevated: string;
  floating: string;
  sunken: string;
  faint: string;
  faintHover: string;
  secondary: string;
  secondaryHover: string;
  borderSubtle: string;
  borderStandard: string;
  borderEmphasized: string;
  focus: string;
  textStandard: string;
  textSubtle: string;
  textFaint: string;
  icon: string;
  accent: string;
  accentHover: string;
  textOnAccent: string;
  link: string;
  linkHover: string;
  highlight: string;
  /** rgba: widget cards (glass). Clear enough that the backdrop shows through. */
  glassSurface: string;
  /** rgba: the navbar's header band (glass). */
  navSurface: string;
  /** rgba / opaque: the navbar's link band, in the palette accent. */
  bandSurface: string;
  bandSolid: string;
  /** Text and icons on the link band (≥ 4.5:1 on it in either material). */
  onBand: string;
  /** The thin line across the top of the navbar (D2L's branding color). */
  accentLine: string;
  /** Opaque colors the backdrop can show behind glass (for contrast checks). */
  backdropStops: string[];
  /** rgba: tables, lists, and content boxes (reading surfaces, ≥ 88%). */
  readingSurface: string;
  /** Opaque: every surface in tint mode / Solid / reduced transparency. */
  solidSurface: string;
  glassRim: string;
  glassHighlight: string;
  glassShadow: string;
  /** Blur, saturation, and corner radii (CSS lengths and percentages). */
  shape: { blur: string; saturate: string; radiusCard: string; radiusReading: string };
  /** D2L's mineral grays, light → dark, remapped by role inside listed surfaces (dark tone only). */
  mineral: Record<D2LMineralGray, string> | null;
};

/** D2L's legacy gray scale, lightest to darkest (values from D2L 20.26). */
export const D2L_MINERAL_SCALE = [
  "regolith",
  "sylvite",
  "gypsum",
  "mica",
  "corundum",
  "chromite",
  "galena",
  "tungsten",
  "ferrite",
] as const;
export type D2LMineralGray = (typeof D2L_MINERAL_SCALE)[number];

export function brightspaceSkinColors(
  tone: ThemeTone,
  palette?: PaletteSettings,
  source: SkinColorSource = "palette",
): BrightspaceSkinColors {
  // Brightspace's own colors: the same derivation, fed Brightspace's neutrals
  // and a plain backdrop, whatever palette CourseView's panels use.
  // The student's shape tuning (clarity, blur, saturation, corners) still
  // applies: with Brightspace's colors, the shapes are all the skin changes.
  // The color sliders (backdrop strength, surface tint) do not.
  const shapeTuning = palette?.tuning
    ? Object.fromEntries(
        (["clarity", "blur", "saturation", "radius"] as const)
          .filter((key) => palette.tuning?.[key] !== undefined)
          .map((key) => [key, palette.tuning?.[key]]),
      ) as ThemeTuning
    : {};
  const settings: PaletteSettings = source === "brightspace"
    ? { preset: "brightspace", backdrop: "plain", ...(Object.keys(shapeTuning).length ? { tuning: shapeTuning } : {}) }
    : palette ?? DEFAULT_APPEARANCE_SETTINGS.palette;
  const vars = themeVariablesForTone(tone, settings);
  const v = (name: `--${string}`): string => vars[name];
  const pageBackground = v("--courseview-background-primary");
  const backdrop = skinBackdropForPalette(settings, tone, pageBackground);
  // Clarity moves the skin's glass a long way: what is behind it is the
  // skin's own backdrop, and text is re-checked against it just below.
  const stock = SKIN_GLASS_ALPHA[tone];
  const shift = (0.5 - clarityOf(settings)) * 0.7;
  const alpha = {
    nav: clamp(stock.nav + shift, 0.18, 0.96),
    card: clamp(stock.card + shift, 0.22, 0.96),
    band: stock.band,
  };
  const tuning = settings.tuning;
  const radius = tuning?.radius ?? TUNING_RANGES.radius.fallback;
  const glassSurface = rgbaFromHex(v("--courseview-background-surface"), alpha.card);
  const navSurface = rgbaFromHex(v("--courseview-background-surface"), alpha.nav);
  const readingSurface = v("--cp-glass-tint-strong");
  const solidSurface = v("--cp-solid-tint");
  // Text and links must read on every surface the skin draws, in any material.
  const surfaces = skinSurfaceComposites({
    glassSurface,
    navSurface,
    readingSurface,
    solidSurface,
    backdropStops: backdrop.stops,
  });
  // The skin's glass is clearer than the panel's, so re-check the text colors on it.
  const readable = (name: `--${string}`): string => ensureReadableOn(v(name), surfaces, tone);
  const accent = v("--courseview-action-primary-bg");
  // On a dark page the full-strength accent glows: a saturated band and
  // candy-colored links. Sink the band toward the page and lift links toward
  // the text color so the accent still reads as the school's, only quieter.
  const dark = tone === "dark";
  const band = skinBandColor(
    dark ? mixHex(accent, pageBackground, 0.58) : accent,
    alpha.band,
    backdrop.stops.map((stop) => compositeOver(navSurface, stop)),
  );
  const link = ensureReadableOn(
    dark ? mixHex(ensureReadableOn(accent, surfaces, tone), v("--courseview-text-primary"), 0.55) : accent,
    surfaces,
    tone,
  );
  const linkHover = ensureReadableOn(
    mixHex(link, tone === "dark" ? "#ffffff" : "#000000", 0.82),
    surfaces,
    tone,
  );
  // The nudge can push muted past secondary; the gray scale must stay ordered.
  const mutedInk = readable("--courseview-text-muted");
  const secondaryInk = readable("--courseview-text-secondary");
  // Three text grays, darkest to lightest. Each already reads on every
  // surface; sorting keeps D2L's order even when a strong tint has nudged
  // the muted ink past the primary one.
  const [galenaInk, tungstenInk, ferriteInk] = [
    mutedInk,
    contrastBetween(secondaryInk, "#000000") > contrastBetween(mutedInk, "#000000")
      ? secondaryInk
      : mixHex(mutedInk, "#ffffff", 0.85),
    readable("--courseview-text-primary"),
  ].sort((a, b) => contrastBetween(a, "#000000") - contrastBetween(b, "#000000"));
  const mineral: BrightspaceSkinColors["mineral"] = tone === "dark"
    ? {
        regolith: v("--courseview-background-surface"),
        sylvite: v("--courseview-background-subtle"),
        gypsum: v("--courseview-border-subtle"),
        mica: v("--courseview-border-default"),
        corundum: v("--courseview-border-strong"),
        chromite: mixHex(v("--courseview-text-muted"), v("--courseview-border-strong"), 0.5),
        galena: galenaInk,
        tungsten: tungstenInk,
        ferrite: ferriteInk,
      }
    : null;
  return {
    tone,
    source,
    pageBackground,
    backdrop: backdrop.image,
    base: v("--courseview-background-surface"),
    elevated: v("--courseview-background-elevated"),
    floating: v("--courseview-background-elevated"),
    sunken: v("--courseview-background-subtle"),
    faint: v("--courseview-background-subtle"),
    faintHover: v("--courseview-action-secondary-hover"),
    secondary: v("--courseview-action-secondary-bg"),
    secondaryHover: v("--courseview-action-secondary-hover"),
    borderSubtle: v("--courseview-border-subtle"),
    borderStandard: v("--courseview-border-default"),
    borderEmphasized: v("--courseview-border-strong"),
    focus: v("--courseview-focus-outline"),
    textStandard: readable("--courseview-text-primary"),
    textSubtle: readable("--courseview-text-secondary"),
    textFaint: readable("--courseview-text-muted"),
    icon: readable("--courseview-text-secondary"),
    accent,
    accentHover: v("--courseview-action-primary-hover"),
    textOnAccent: v("--courseview-text-on-accent"),
    link,
    linkHover,
    highlight: v("--courseview-accent-highlight"),
    glassSurface,
    navSurface,
    bandSurface: rgbaFromHex(band, alpha.band),
    bandSolid: band,
    onBand: "#ffffff",
    accentLine: v("--courseview-accent-highlight"),
    backdropStops: backdrop.stops,
    readingSurface,
    solidSurface,
    glassRim: v("--cp-glass-rim"),
    glassHighlight: v("--cp-glass-highlight"),
    glassShadow: v("--cp-glass-shadow"),
    shape: {
      blur: `${tuning?.blur ?? TUNING_RANGES.blur.fallback}px`,
      saturate: `${tuning?.saturation ?? TUNING_RANGES.saturation.fallback}%`,
      radiusCard: `${radius}px`,
      radiusReading: `${Math.min(radius, 12)}px`,
    },
    mineral,
  };
}

/**
 * Skin glass sits over the skin's own backdrop, never over arbitrary page
 * content (the body goes clear and the backdrop is on <html>). That bounds
 * what can show through, so it can be much clearer than the panel's glass.
 */
export const SKIN_GLASS_ALPHA: Record<ThemeTone, { nav: number; card: number; band: number }> = {
  light: { nav: 0.56, card: 0.64, band: 0.86 },
  dark: { nav: 0.5, card: 0.56, band: 0.86 },
};

const SKIN_BACKDROP_ALPHA: Record<ThemeTone, { accent: number; highlight: number }> = {
  light: { accent: 0.3, highlight: 0.34 },
  // Dark pages read as lit from behind when the glow is strong; keep it faint.
  dark: { accent: 0.26, highlight: 0.16 },
};

/**
 * The page backdrop for the Brightspace skin. Stronger than the panel's
 * (`backdropForPalette`): glass only reads as glass with color behind it.
 * `stops` are the opaque colors it can reach, for contrast checks.
 */
export function skinBackdropForPalette(
  palette: PaletteSettings | undefined,
  tone: ThemeTone,
  pageBackground: string,
): { image: string; stops: string[] } {
  const page = normalizeHex(pageBackground) ?? (tone === "dark" ? "#0b1220" : "#efe9e0");
  if (isBrightspacePalette(palette)) {
    return { image: "none", stops: [page] };
  }
  if (palette?.backdrop === "none") {
    return { image: "none", stops: [page] };
  }
  const colors = paletteForSettings(palette, tone);
  const intensity = backdropStrength(palette);
  const alpha = {
    accent: Math.min(0.6, SKIN_BACKDROP_ALPHA[tone].accent * intensity),
    highlight: Math.min(0.6, SKIN_BACKDROP_ALPHA[tone].highlight * intensity),
  };
  const a = (scale: number): string => rgbaFromHex(colors.accent, alpha.accent * scale);
  const h = (scale: number): string => rgbaFromHex(colors.highlight, alpha.highlight * scale);
  const overAccent = compositeOver(a(1), page);
  const stops = [page, overAccent, compositeOver(h(1), page), compositeOver(h(1), overAccent)];
  if (palette?.backdrop === "plain") {
    return {
      image: `linear-gradient(180deg, ${a(0.55)}, transparent 62%)`,
      stops,
    };
  }
  if (palette?.backdrop === "aurora") {
    // Long diagonal ribbons of color, like light through a tall window.
    return {
      image: [
        `linear-gradient(118deg, ${a(1)} 0%, transparent 38%)`,
        `linear-gradient(242deg, ${h(1)} 0%, transparent 44%)`,
        `linear-gradient(20deg, ${a(0.7)} 0%, transparent 36%)`,
        `radial-gradient(60% 40% at 50% 108%, ${h(0.6)}, transparent 72%)`,
      ].join(", "),
      stops,
    };
  }
  if (palette?.backdrop === "mesh") {
    return {
      image: [
        `radial-gradient(42% 46% at 12% 8%, ${a(1)}, transparent 72%)`,
        `radial-gradient(38% 42% at 88% 4%, ${h(1)}, transparent 70%)`,
        `radial-gradient(40% 44% at 58% 48%, ${a(0.7)}, transparent 72%)`,
        `radial-gradient(44% 48% at 4% 92%, ${h(0.85)}, transparent 70%)`,
        `radial-gradient(46% 50% at 96% 96%, ${a(0.9)}, transparent 72%)`,
      ].join(", "),
      stops,
    };
  }
  return {
    image: [
      `radial-gradient(70% 60% at 6% 0%, ${a(1)}, transparent 70%)`,
      `radial-gradient(58% 54% at 100% 14%, ${h(1)}, transparent 72%)`,
      `radial-gradient(76% 62% at 68% 104%, ${a(0.65)}, transparent 72%)`,
    ].join(", "),
    stops,
  };
}

/**
 * The accent, darkened until white text clears 4.5:1 on it, both opaque
 * (Solid) and at `alpha` over every color that can sit beneath the band (the
 * nav glass over the backdrop).
 */
export function skinBandColor(accent: string, alpha: number, underlays: string[]): string {
  let color = normalizeHex(accent) ?? "#990000";
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const band = rgbaFromHex(color, alpha);
    if (
      contrastBetween("#ffffff", color) >= 4.5
      && underlays.every((under) => contrastBetween("#ffffff", compositeOver(band, under)) >= 4.5)
    ) {
      break;
    }
    color = mixHex(color, "#000000", 0.92);
  }
  return color;
}

/**
 * The opaque colors text can end up on: each glass surface composited over
 * every color the backdrop can reach, the reading surface over the same, and
 * the solid surface.
 */
export function skinSurfaceComposites(
  colors: Pick<
    BrightspaceSkinColors,
    "glassSurface" | "navSurface" | "readingSurface" | "solidSurface" | "backdropStops"
  >,
): string[] {
  const out: string[] = [];
  for (const stop of colors.backdropStops) {
    out.push(
      compositeOver(colors.glassSurface, stop),
      compositeOver(colors.navSurface, stop),
      compositeOver(colors.readingSurface, stop),
    );
  }
  out.push(normalizeHex(colors.solidSurface) ?? compositeOver(colors.solidSurface, "#ffffff"));
  return out;
}

/**
 * Nudges a color toward black (light tone) or white (dark tone) until it
 * clears 4.5:1 on every background. Keeps the hue so links stay on-palette.
 */
export function ensureReadableOn(hex: string, backgrounds: string[], tone: ThemeTone): string {
  let color = normalizeHex(hex) ?? (tone === "dark" ? "#ffffff" : "#000000");
  const target = tone === "dark" ? "#ffffff" : "#000000";
  for (let attempt = 0; attempt < 24; attempt += 1) {
    if (backgrounds.every((background) => contrastRatio(color, background) >= 4.5)) {
      return color;
    }
    color = mixHex(color, target, 0.88);
  }
  return target;
}

export function contrastBetween(foregroundHex: string, backgroundHex: string): number {
  return contrastRatio(foregroundHex, backgroundHex);
}

/** The opaque color you see when an rgba tint sits over a solid backdrop. */
export function compositeOver(rgba: string, backdropHex: string): string {
  const match = rgba.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
  if (!match) {
    return normalizeHex(rgba) ?? backdropHex;
  }
  const [, r, g, b, a] = match;
  const alpha = Number(a);
  const back = hexToRgb(backdropHex);
  return rgbToHex(
    Math.round(Number(r) * alpha + back.r * (1 - alpha)),
    Math.round(Number(g) * alpha + back.g * (1 - alpha)),
    Math.round(Number(b) * alpha + back.b * (1 - alpha)),
  );
}

function normalizeHex(value: string | undefined): string | null {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

function rgbaFromHex(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex);
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function mixHex(first: string, second: string, firstWeight: number): string {
  const a = hexToRgb(first);
  const b = hexToRgb(second);
  const weight = Math.min(Math.max(firstWeight, 0), 1);
  const r = Math.round(a.r * weight + b.r * (1 - weight));
  const g = Math.round(a.g * weight + b.g * (1 - weight));
  const bl = Math.round(a.b * weight + b.b * (1 - weight));
  return rgbToHex(r, g, bl);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace("#", "");
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  };
}

function luminanceForHex(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linearize = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

function rotateHue(hex: string, degrees: number): string {
  const { r, g, b } = hexToRgb(hex);
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const lightness = (max + min) / 2;
  if (max === min) {
    return hex;
  }
  const delta = max - min;
  const saturation = lightness > 0.5
    ? delta / (2 - max - min)
    : delta / (max + min);
  let hue: number;
  if (max === r / 255) {
    hue = (g - b) / 255 / delta + (g < b ? 6 : 0);
  } else if (max === g / 255) {
    hue = (b - r) / 255 / delta + 2;
  } else {
    hue = (r - g) / 255 / delta + 4;
  }
  hue = ((hue * 60 + degrees) % 360 + 360) % 360;
  const hueToRgb = (p: number, q: number, t: number): number => {
    let next = t;
    if (next < 0) next += 1;
    if (next > 1) next -= 1;
    if (next < 1 / 6) return p + (q - p) * 6 * next;
    if (next < 1 / 2) return q;
    if (next < 2 / 3) return p + (q - p) * (2 / 3 - next) * 6;
    return p;
  };
  const q = lightness < 0.5
    ? lightness * (1 + saturation)
    : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  return rgbToHex(
    Math.round(hueToRgb(p, q, hue / 360 + 1 / 3) * 255),
    Math.round(hueToRgb(p, q, hue / 360) * 255),
    Math.round(hueToRgb(p, q, hue / 360 - 1 / 3) * 255),
  );
}

function contrastRatio(firstHex: string, secondHex: string): number {
  const first = luminanceForHex(firstHex);
  const second = luminanceForHex(secondHex);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function bestAccessibleText(backgroundHex: string): string {
  const darkText = "#0b1220";
  const lightText = "#ffffff";
  const darkContrast = contrastRatio(backgroundHex, darkText);
  const lightContrast = contrastRatio(backgroundHex, lightText);
  if (darkContrast >= lightContrast) {
    return darkText;
  }
  return lightText;
}

function bestTextForBackgrounds(backgrounds: string[]): string {
  const candidates = ["#0b1220", "#ffffff"];
  return candidates
    .map((candidate) => ({
      candidate,
      score: Math.min(...backgrounds.map((background) => contrastRatio(candidate, background))),
    }))
    .sort((a, b) => b.score - a.score)[0].candidate;
}

function ensureAccessibleAccent(inputHex: string): { accent: string; textOnAccent: string } {
  let accent = inputHex;
  let textOnAccent = bestAccessibleText(accent);
  let ratio = contrastRatio(accent, textOnAccent);
  let attempt = 0;

  while (ratio < 4.5 && attempt < 8) {
    accent = mixHex(accent, "#000000", 0.9);
    textOnAccent = bestAccessibleText(accent);
    ratio = contrastRatio(accent, textOnAccent);
    attempt += 1;
  }

  return { accent, textOnAccent };
}
