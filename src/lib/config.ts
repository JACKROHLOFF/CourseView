export const SETTINGS_KEY = "settings";

export type FeatureFlags = {
  dashboard: boolean;
  planner: boolean;
  pinning: boolean;
};

export type DisplaySurfaceSettings = {
  nativeDashboard: boolean;
  nativeCourseStrip: boolean;
};

export type CourseModuleSettings = {
  dashboard: boolean;
  todo: boolean;
  grades: boolean;
  assignments: boolean;
  content: boolean;
  courseCustomization: boolean;
};

/** Light or dark for CourseView's own surfaces. "auto" follows the system setting. */
export type AppearanceMode = "auto" | "light" | "dark";

/** "glass" is translucent and blurred; "solid" uses the same colors fully opaque. */
export type AppearanceMaterial = "glass" | "solid";

export type PalettePreset =
  | "usc"
  | "ocean"
  | "forest"
  | "dusk"
  | "sunset"
  | "rose"
  | "midnight"
  | "graphite"
  | "brightspace"
  | "custom";
export type PaletteBackdrop = "gradient" | "mesh" | "aurora" | "plain" | "none";
/** How much color the backdrop carries. Absent means "balanced". */
export type PaletteIntensity = "soft" | "balanced" | "vivid";
/** How far surfaces lean toward the accent. Absent means the palette default: "neutral" for stock USC, otherwise "soft". */
export type PaletteTint = "neutral" | "soft" | "rich";

/**
 * Fine controls behind the simple choices. Every field is optional and
 * absent means "today's look", so settings saved before these existed are
 * unchanged. Ranges are enforced by `normalizeSettings` (see TUNING_RANGES).
 */
export type ThemeTuning = {
  /** How see-through glass is: 0 (frosted) to 1 (clear). Default 0.5. */
  clarity?: number;
  /** Glass blur in px. Default 26 on Brightspace, 20 in CourseView's panels. */
  blur?: number;
  /** Glass color saturation in percent. Default 180. */
  saturation?: number;
  /** Corner radius of cards and sheets in px. Default 18. */
  radius?: number;
  /** Backdrop color strength; replaces Soft/Balanced/Vivid when set. */
  backdropStrength?: number;
  /** How far surfaces lean toward the accent; replaces Neutral/Tinted/Rich when set. */
  surfaceTint?: number;
};

export const TUNING_RANGES: Record<keyof ThemeTuning, { min: number; max: number; step: number; fallback: number }> = {
  clarity: { min: 0, max: 1, step: 0.05, fallback: 0.5 },
  blur: { min: 0, max: 40, step: 1, fallback: 26 },
  saturation: { min: 100, max: 220, step: 5, fallback: 180 },
  radius: { min: 0, max: 28, step: 1, fallback: 18 },
  backdropStrength: { min: 0, max: 1.6, step: 0.05, fallback: 1 },
  surfaceTint: { min: 0, max: 0.12, step: 0.01, fallback: 0.04 },
};

/** Colors a student may set outright, per tone. Each is re-checked for contrast. */
export type ToneColorOverrides = {
  page?: string;
  surface?: string;
  text?: string;
};

export type PaletteSettings = {
  preset: PalettePreset;
  accent?: string;
  highlight?: string;
  backdrop: PaletteBackdrop;
  intensity?: PaletteIntensity;
  tint?: PaletteTint;
  tuning?: ThemeTuning;
  colors?: { light?: ToneColorOverrides; dark?: ToneColorOverrides };
};

/** A look the student saved: everything Appearance controls except the Brightspace switches. */
export type SavedTheme = {
  id: string;
  name: string;
  mode: AppearanceMode;
  material: AppearanceMaterial;
  palette: PaletteSettings;
};

export const MAX_SAVED_THEMES = 12;

/** Parts of Brightspace the skin may style. The page frame itself is always styled. */
export type BrightspaceSkinAreas = {
  navbar: boolean;
  cards: boolean;
  tables: boolean;
  content: boolean;
};

/** Brightspace's light/dark: follow CourseView's Mode, or its own. */
export type BrightspaceSkinTone = "match" | "light" | "dark";

/**
 * Whose colors the skin uses on Brightspace. "palette" is the student's
 * palette; "brightspace" keeps Brightspace's own colors and applies only
 * CourseView's shapes (cards, sheets, glass).
 */
export type BrightspaceSkinColorSource = "palette" | "brightspace";

export type BrightspaceSkinSettings = {
  enabled: boolean;
  glass: boolean;
  colors: BrightspaceSkinColorSource;
  tone: BrightspaceSkinTone;
  areas: BrightspaceSkinAreas;
};

export type AppearanceSettings = {
  mode: AppearanceMode;
  material: AppearanceMaterial;
  palette: PaletteSettings;
  brightspace: BrightspaceSkinSettings;
};

export type ExtensionSettings = {
  settingsVersion: 4;
  schoolBaseUrl: string;
  loginUrl: string;
  supportedOrigins: string[];
  featureFlags: FeatureFlags;
  surfaces: DisplaySurfaceSettings;
  modules: CourseModuleSettings;
  appearance: AppearanceSettings;
  debugMode: boolean;
  /** Shows the riskier appearance controls (see Settings → Advanced). */
  advancedMode: boolean;
  showOldCourses: boolean;
  /** Main build: load likely Brightspace pages ahead of a click (src/content/instantPages). */
  preloadPages: boolean;
  savedThemes: SavedTheme[];
};

export const USC_BRIGHTSPACE_BASE_URL = "https://brightspace.usc.edu";
export const USC_BRIGHTSPACE_HOME_URL = "https://brightspace.usc.edu/d2l/home";

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  dashboard: true,
  planner: true,
  pinning: true,
};

export const DEFAULT_DISPLAY_SURFACES: DisplaySurfaceSettings = {
  nativeDashboard: true,
  nativeCourseStrip: true,
};

export const DEFAULT_COURSE_MODULES: CourseModuleSettings = {
  dashboard: true,
  todo: true,
  grades: true,
  assignments: true,
  content: true,
  courseCustomization: true,
};

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  mode: "light",
  material: "glass",
  palette: {
    preset: "usc",
    backdrop: "gradient",
  },
  brightspace: {
    enabled: true,
    glass: true,
    colors: "palette",
    tone: "match",
    areas: { navbar: true, cards: true, tables: true, content: true },
  },
};

export const DEFAULT_SETTINGS: ExtensionSettings = {
  settingsVersion: 4,
  schoolBaseUrl: USC_BRIGHTSPACE_BASE_URL,
  loginUrl: USC_BRIGHTSPACE_HOME_URL,
  supportedOrigins: [USC_BRIGHTSPACE_BASE_URL],
  featureFlags: DEFAULT_FEATURE_FLAGS,
  surfaces: DEFAULT_DISPLAY_SURFACES,
  modules: DEFAULT_COURSE_MODULES,
  appearance: DEFAULT_APPEARANCE_SETTINGS,
  debugMode: false,
  advancedMode: false,
  showOldCourses: false,
  preloadPages: true,
  savedThemes: [],
};

export function normalizeUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "";
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

export function normalizeOrigin(value: string): string {
  const normalized = normalizeUrl(value);
  if (!normalized) {
    return "";
  }

  try {
    return new URL(normalized).origin;
  } catch {
    return "";
  }
}

function brightspacePlaceholderHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^www\./, "");
  return (
    h === "brightspace.example.edu" ||
    h === "brightspace.other.edu" ||
    h.endsWith(".example.edu")
  );
}

/** Remap demo / legacy Brightspace placeholder hosts to USC’s production LMS. */
export function normalizeBrightspaceSchoolOrigin(origin: string): string {
  if (!origin) {
    return origin;
  }
  try {
    const normalized = normalizeOrigin(origin);
    if (!normalized) {
      return origin;
    }
    const host = new URL(normalized).hostname;
    if (brightspacePlaceholderHost(host)) {
      return USC_BRIGHTSPACE_BASE_URL;
    }
  } catch {
    return origin;
  }
  return origin;
}

export function normalizeSettings(
  settings: Partial<ExtensionSettings> | null | undefined,
): ExtensionSettings {
  const source = settings ?? {};
  const incomingSchool =
    normalizeOrigin(source.schoolBaseUrl ?? "") ||
    DEFAULT_SETTINGS.schoolBaseUrl;
  const coercedSchool = normalizeBrightspaceSchoolOrigin(incomingSchool);
  const schoolWasPlaceholderCoerced = coercedSchool !== incomingSchool;

  const schoolBaseUrl = coercedSchool;

  const loginUrl = schoolWasPlaceholderCoerced
    ? USC_BRIGHTSPACE_HOME_URL
    : normalizeUrl(source.loginUrl || `${schoolBaseUrl}/d2l/home`);

  const supportedOrigins = [
    schoolBaseUrl,
    ...(source.supportedOrigins ?? []),
  ]
    .map(normalizeOrigin)
    .filter(Boolean)
    .map(normalizeBrightspaceSchoolOrigin);

  // Drop keys from features removed in 2.6 (document search, key backup,
  // Brightspace page themes). The old theme only seeds the panel appearance.
  const {
    privacy: _legacyPrivacy,
    searchIndexing: _legacySearchIndexing,
    theme: legacyTheme,
    ...current
  } = source as Partial<ExtensionSettings> & {
    privacy?: unknown;
    searchIndexing?: unknown;
    theme?: unknown;
  };

  return {
    ...DEFAULT_SETTINGS,
    ...current,
    settingsVersion: 4,
    schoolBaseUrl,
    loginUrl,
    supportedOrigins: uniqueValues(supportedOrigins),
    featureFlags: normalizeFeatureFlags(source.featureFlags),
    surfaces: normalizeDisplaySurfaceSettings(source.surfaces),
    modules: normalizeCourseModuleSettings(source.modules, source.featureFlags),
    appearance: normalizeAppearanceSettings(source.appearance, legacyTheme),
    debugMode: source.debugMode === true,
    advancedMode: source.advancedMode === true,
    showOldCourses: source.showOldCourses === true,
    preloadPages: source.preloadPages !== false,
    savedThemes: normalizeSavedThemes(source.savedThemes),
  };
}

export function getDefaultSettingsForOrigin(origin: string): ExtensionSettings {
  if (normalizeOrigin(normalizeUrl(origin)) === normalizeOrigin(USC_BRIGHTSPACE_BASE_URL)) {
    return DEFAULT_SETTINGS;
  }

  return normalizeSettings({
    schoolBaseUrl: origin,
    loginUrl: `${origin}/d2l/login`,
    supportedOrigins: [origin],
    featureFlags: DEFAULT_FEATURE_FLAGS,
    surfaces: DEFAULT_DISPLAY_SURFACES,
    modules: DEFAULT_COURSE_MODULES,
  });
}

export function getSettingsOrigins(settings: ExtensionSettings): string[] {
  return uniqueValues([
    normalizeOrigin(settings.schoolBaseUrl),
    ...settings.supportedOrigins.map(normalizeOrigin),
  ].filter(Boolean));
}

export function getHostPermissionPattern(origin: string): string {
  return `${normalizeOrigin(origin)}/*`;
}

function normalizeAppearanceSettings(value: unknown, legacyTheme: unknown): AppearanceSettings {
  const maybe = value && typeof value === "object"
    ? (value as Partial<AppearanceSettings> & {
      palette?: Partial<PaletteSettings>;
      brightspace?: Partial<BrightspaceSkinSettings>;
    })
    : null;
  if (maybe) {
    return {
      mode: isAppearanceMode(maybe.mode) ? maybe.mode : DEFAULT_APPEARANCE_SETTINGS.mode,
      material: maybe.material === "solid" ? "solid" : "glass",
      palette: normalizePaletteSettings(maybe.palette),
      brightspace: normalizeBrightspaceSkinSettings(maybe.brightspace),
    };
  }
  return {
    ...DEFAULT_APPEARANCE_SETTINGS,
    mode: appearanceModeFromLegacyTheme(legacyTheme),
  };
}

export function normalizeSavedThemes(value: unknown): SavedTheme[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const out: SavedTheme[] = [];
  for (const entry of value) {
    const maybe = entry && typeof entry === "object" ? (entry as Partial<SavedTheme>) : null;
    const id = typeof maybe?.id === "string" ? maybe.id.slice(0, 40) : "";
    const name = typeof maybe?.name === "string" ? maybe.name.trim().slice(0, 40) : "";
    if (!maybe || !/^[a-z0-9-]+$/i.test(id) || !name || seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push({
      id,
      name,
      mode: isAppearanceMode(maybe.mode) ? maybe.mode : DEFAULT_APPEARANCE_SETTINGS.mode,
      material: maybe.material === "solid" ? "solid" : "glass",
      palette: normalizePaletteSettings(maybe.palette),
    });
    if (out.length >= MAX_SAVED_THEMES) {
      break;
    }
  }
  return out;
}

function normalizeTuning(value: unknown): ThemeTuning | undefined {
  const maybe = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out: ThemeTuning = {};
  for (const key of Object.keys(TUNING_RANGES) as (keyof ThemeTuning)[]) {
    const raw = maybe[key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      const { min, max } = TUNING_RANGES[key];
      out[key] = Math.min(max, Math.max(min, raw));
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeColorOverrides(value: unknown): PaletteSettings["colors"] {
  const maybe = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out: NonNullable<PaletteSettings["colors"]> = {};
  for (const tone of ["light", "dark"] as const) {
    const source = maybe[tone] && typeof maybe[tone] === "object" ? (maybe[tone] as Record<string, unknown>) : {};
    const colors: ToneColorOverrides = {};
    for (const role of ["page", "surface", "text"] as const) {
      const hex = source[role];
      if (isHexColor(hex)) {
        colors[role] = hex.toLowerCase();
      }
    }
    if (Object.keys(colors).length) {
      out[tone] = colors;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizePaletteSettings(value: unknown): PaletteSettings {
  const maybe = value && typeof value === "object"
    ? (value as Partial<PaletteSettings>)
    : {};
  const preset = isPalettePreset(maybe.preset) ? maybe.preset : DEFAULT_APPEARANCE_SETTINGS.palette.preset;
  return {
    preset,
    ...(isHexColor(maybe.accent) ? { accent: maybe.accent.toLowerCase() } : {}),
    ...(isHexColor(maybe.highlight) ? { highlight: maybe.highlight.toLowerCase() } : {}),
    backdrop: isPaletteBackdrop(maybe.backdrop)
      ? maybe.backdrop
      : DEFAULT_APPEARANCE_SETTINGS.palette.backdrop,
    // Stored only when changed, so default settings keep their original shape.
    ...(maybe.intensity === "soft" || maybe.intensity === "vivid"
      ? { intensity: maybe.intensity }
      : {}),
    // "soft" is the default for every palette except stock USC, whose default
    // is neutral, so it has to be storable for "Tinted" to work there.
    ...(maybe.tint === "neutral" || maybe.tint === "soft" || maybe.tint === "rich"
      ? { tint: maybe.tint }
      : {}),
    ...(normalizeTuning(maybe.tuning) ? { tuning: normalizeTuning(maybe.tuning) } : {}),
    ...(normalizeColorOverrides(maybe.colors) ? { colors: normalizeColorOverrides(maybe.colors) } : {}),
  };
}

function normalizeBrightspaceSkinSettings(value: unknown): BrightspaceSkinSettings {
  const maybe = value && typeof value === "object"
    ? (value as Partial<BrightspaceSkinSettings>)
    : {};
  return {
    enabled: typeof maybe.enabled === "boolean" ? maybe.enabled : DEFAULT_APPEARANCE_SETTINGS.brightspace.enabled,
    glass: maybe.glass !== false,
    colors: maybe.colors === "brightspace" ? "brightspace" : "palette",
    tone: maybe.tone === "light" || maybe.tone === "dark" ? maybe.tone : "match",
    areas: normalizeSkinAreas(maybe.areas),
  };
}

function normalizeSkinAreas(value: unknown): BrightspaceSkinAreas {
  const maybe = value && typeof value === "object" ? (value as Partial<BrightspaceSkinAreas>) : {};
  return {
    navbar: maybe.navbar !== false,
    cards: maybe.cards !== false,
    tables: maybe.tables !== false,
    content: maybe.content !== false,
  };
}

function isPalettePreset(value: unknown): value is PalettePreset {
  return value === "usc" || value === "ocean" || value === "forest" ||
    value === "dusk" || value === "sunset" || value === "rose" ||
    value === "midnight" || value === "graphite" || value === "brightspace" || value === "custom";
}

function isPaletteBackdrop(value: unknown): value is PaletteBackdrop {
  return value === "gradient" || value === "mesh" || value === "aurora" || value === "plain" || value === "none";
}

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

function isAppearanceMode(value: unknown): value is AppearanceMode {
  return value === "auto" || value === "light" || value === "dark";
}

/**
 * 2.5 settings stored a Brightspace page theme. Light and dark carry over to
 * the panel; "custom", "none", and anything unknown use the default mode.
 */
function appearanceModeFromLegacyTheme(value: unknown): AppearanceMode {
  const preset = value && typeof value === "object"
    ? (value as { preset?: unknown }).preset
    : value;
  if (typeof preset !== "string") {
    return DEFAULT_APPEARANCE_SETTINGS.mode;
  }
  if (preset === "dark" || preset === "black" || preset === "midnight" || preset === "neon") {
    return "dark";
  }
  if (
    preset === "light" ||
    preset === "usc" ||
    preset === "white" ||
    preset === "blue" ||
    preset === "gray" ||
    preset === "nord" ||
    preset === "forest" ||
    preset === "sunset" ||
    preset === "rose-gold" ||
    preset === "lavender"
  ) {
    return "light";
  }
  return DEFAULT_APPEARANCE_SETTINGS.mode;
}

function normalizeFeatureFlags(value: unknown): FeatureFlags {
  const maybeFlags = value && typeof value === "object"
    ? (value as Partial<FeatureFlags>)
    : {};
  return {
    dashboard: maybeFlags.dashboard === undefined ? DEFAULT_FEATURE_FLAGS.dashboard : maybeFlags.dashboard === true,
    planner: maybeFlags.planner === undefined ? DEFAULT_FEATURE_FLAGS.planner : maybeFlags.planner === true,
    pinning: maybeFlags.pinning === undefined ? DEFAULT_FEATURE_FLAGS.pinning : maybeFlags.pinning === true,
  };
}

function normalizeDisplaySurfaceSettings(value: unknown): DisplaySurfaceSettings {
  const maybeSurfaces = value && typeof value === "object"
    ? (value as Partial<DisplaySurfaceSettings>)
    : {};
  return {
    nativeDashboard: maybeSurfaces.nativeDashboard === undefined
      ? DEFAULT_DISPLAY_SURFACES.nativeDashboard
      : maybeSurfaces.nativeDashboard === true,
    nativeCourseStrip: maybeSurfaces.nativeCourseStrip === undefined
      ? DEFAULT_DISPLAY_SURFACES.nativeCourseStrip
      : maybeSurfaces.nativeCourseStrip === true,
  };
}

function normalizeCourseModuleSettings(
  modules: unknown,
  featureFlags: unknown,
): CourseModuleSettings {
  const maybeModules = modules && typeof modules === "object"
    ? (modules as Partial<CourseModuleSettings>)
    : {};
  const flags = normalizeFeatureFlags(featureFlags);
  return {
    dashboard: maybeModules.dashboard === undefined ? flags.dashboard : maybeModules.dashboard === true,
    todo: maybeModules.todo === undefined ? flags.planner : maybeModules.todo === true,
    grades: maybeModules.grades === undefined ? DEFAULT_COURSE_MODULES.grades : maybeModules.grades === true,
      assignments: maybeModules.assignments === undefined
      ? DEFAULT_COURSE_MODULES.assignments
      : maybeModules.assignments === true,
    content: maybeModules.content === undefined ? DEFAULT_COURSE_MODULES.content : maybeModules.content === true,
    courseCustomization: maybeModules.courseCustomization === undefined
      ? flags.pinning
      : maybeModules.courseCustomization === true,
  };
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values)];
}
