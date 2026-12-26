import { ActivityStatusInspector } from "./ActivityStatusInspector";
import { SkinReportInspector } from "./SkinReportInspector";
import { useId, useState, type ReactNode } from "react";
import { ChoiceRow, Group, ToggleRow } from "./controls";
import { ThemeStudio } from "./ThemeStudio";
import { DisclosureMark } from "@/content/features/shared/ui";
import {
  DEFAULT_COURSE_MODULES,
  DEFAULT_DISPLAY_SURFACES,
  type AppearanceMaterial,
  type AppearanceMode,
  type BrightspaceSkinColorSource,
  type ExtensionSettings,
  type PaletteBackdrop,
  type PaletteIntensity,
  type PalettePreset,
  type PaletteTint,
} from "@/lib/config";
import {
  appearanceWithMaterial,
  PALETTE_PRESET_OPTIONS,
  paletteForSettings,
  resolveAppearance,
  skinBackdropForPalette,
  systemPrefersDark,
  themeVariablesForTone,
} from "@/lib/theme";

type Props = {
  settings: ExtensionSettings;
  onChange: (settings: ExtensionSettings) => void;
  compact?: boolean;
  /** Show the fuller appearance controls (the in-page theme editor has room for them). */
  studio?: boolean;
  /** The popup's way into that editor. */
  onOpenEditor?: () => void;
  /** Section to show open at first (the editor opens on Appearance). */
  initialSection?: string;
};

export function SettingsPanel({
  settings,
  onChange,
  compact = false,
  studio = false,
  onOpenEditor,
  initialSection,
}: Props) {
  // Everything starts closed so the popup opens as a short list of sections.
  const [openSection, setOpenSection] = useState<string | null>(initialSection ?? null);

  const toggleSection = (key: string) => {
    setOpenSection((current) => (current === key ? null : key));
  };

  const setSettings = (patch: Partial<ExtensionSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const setSurface = (
    key: keyof ExtensionSettings["surfaces"],
    enabled: boolean,
  ) => {
    setSettings({
      surfaces: {
        ...settings.surfaces,
        [key]: enabled,
      },
    });
  };

  const setModule = (
    key: keyof ExtensionSettings["modules"],
    enabled: boolean,
  ) => {
    setSettings({
      modules: {
        ...settings.modules,
        [key]: enabled,
      },
    });
  };

  const toolEntries = Object.entries(COURSE_MODULE_LABELS).filter(
    ([key]) => key !== "dashboard",
  );

  /** In the popup the label carries the meaning and the detail becomes a tooltip. */
  const rowCopy = (copy: SettingCopy) => (
    compact
      ? { label: copy.compactLabel ?? copy.label, hint: copy.detail }
      : { label: copy.label, detail: copy.detail }
  );

  const setAppearance = (patch: Partial<ExtensionSettings["appearance"]>) => {
    const base = patch.material
      ? appearanceWithMaterial(settings.appearance, patch.material, settings.advancedMode)
      : settings.appearance;
    const next = { ...base, ...patch };
    setSettings({ appearance: next });
  };

  const setPalette = (patch: Partial<ExtensionSettings["appearance"]["palette"]>) => {
    setAppearance({ palette: { ...settings.appearance.palette, ...patch } });
  };

  return (
    <div className={compact ? "sp-root sp-compact" : "sp-root"}>
      <Section
        id="appearance"
        title="Appearance"
        open={openSection === "appearance"}
        onToggle={() => toggleSection("appearance")}
      >
        <ThemePreview appearance={settings.appearance} />

        <Group title="Theme">
          <ChoiceRow
            label="Mode"
            value={settings.appearance.mode}
            options={APPEARANCE_MODE_OPTIONS}
            onChange={(mode) => setAppearance({ mode })}
          />
          <PalettePicker
            palette={settings.appearance.palette}
            onChange={(palette) => setAppearance({ palette })}
          />
        </Group>

        <Group title="Look">
          <ChoiceRow
            label="Material"
            value={settings.appearance.material}
            options={APPEARANCE_MATERIAL_OPTIONS}
            onChange={(material) => setAppearance({ material })}
          />
          <ChoiceRow
            label="Backdrop"
            value={settings.appearance.palette.backdrop}
            // "None" is an Advanced choice, but once chosen it stays visible
            // everywhere so the control always shows what is selected.
            options={(studio && settings.advancedMode) || settings.appearance.palette.backdrop === "none"
              ? [...PALETTE_BACKDROP_OPTIONS, { value: "none" as const, label: "None" }]
              : PALETTE_BACKDROP_OPTIONS}
            onChange={(backdrop) => setPalette({ backdrop })}
          />
          {/* Fine color controls live in the full editor; the popup keeps the simple choices. */}
          {studio && <ChoiceRow
            label="Color"
            value={settings.appearance.palette.intensity ?? "balanced"}
            options={PALETTE_INTENSITY_OPTIONS}
            onChange={(intensity) =>
              setPalette({
                intensity: intensity === "balanced" ? undefined : intensity,
                // A simple choice replaces the matching slider.
                tuning: withoutTuning(settings.appearance.palette.tuning, "backdropStrength"),
              })}
          />}
          {studio && <ChoiceRow
            label="Surfaces"
            value={settings.appearance.palette.tint ?? defaultTint(settings.appearance.palette)}
            options={PALETTE_TINT_OPTIONS}
            onChange={(tint) =>
              setPalette({
                tint: tint === defaultTint(settings.appearance.palette) ? undefined : tint,
                tuning: withoutTuning(settings.appearance.palette.tuning, "surfaceTint"),
              })}
          />}
        </Group>

        <Group title="Brightspace">
          <div className="sp-toggle-list">
            <ToggleRow
              checked={settings.appearance.brightspace.enabled}
              {...rowCopy(BRIGHTSPACE_SKIN_LABELS.enabled)}
              onChange={(enabled) =>
                setAppearance({
                  brightspace: { ...settings.appearance.brightspace, enabled },
                })}
            />
            {/* Glass on Brightspace follows Material unless Advanced says otherwise. */}
            {settings.appearance.brightspace.enabled && studio && settings.advancedMode && (
              <ToggleRow
                checked={settings.appearance.brightspace.glass}
                {...rowCopy(BRIGHTSPACE_SKIN_LABELS.glass)}
                onChange={(glass) =>
                  setAppearance({
                    brightspace: { ...settings.appearance.brightspace, glass },
                  })}
              />
            )}
          </div>
          {settings.appearance.brightspace.enabled && studio && (
            <ChoiceRow
              label="Colors on Brightspace"
              value={settings.appearance.brightspace.colors}
              options={BRIGHTSPACE_COLOR_OPTIONS}
              onChange={(colors) =>
                setAppearance({
                  brightspace: { ...settings.appearance.brightspace, colors },
                })}
            />
          )}
          <p className="sp-choice-note">
            {!settings.appearance.brightspace.enabled
              ? "Styles CourseView only. Brightspace's own pages stay stock unless you turn on Match Brightspace."
              : settings.appearance.brightspace.colors === "brightspace"
                ? "Brightspace keeps its own colors, including your school's navigation band and its link blue. Only the shapes change: rounded cards, sheets, and glass. Turn it off any time to restore the stock page."
                : "Brightspace's navigation, cards, and tables follow these colors. Embedded documents and tools stay as they are. Turn it off any time to restore the stock page."}
          </p>
          {settings.appearance.brightspace.enabled &&
            settings.appearance.material === "glass" &&
            settings.appearance.brightspace.glass &&
            suggestSolid() && (
              <p className="sp-choice-note" role="note">
                Glass can feel slow on this computer. If scrolling stutters, choose Solid.
              </p>
            )}
        </Group>

        {studio && <ThemeStudio settings={settings} onChange={onChange} />}
        {!studio && onOpenEditor && (
          <div className="sp-group">
            <button type="button" className="sp-pill-btn sp-pill-btn--wide" onClick={onOpenEditor}>
              Customize on Brightspace
            </button>
            <p className="sp-choice-note">
              Opens the full editor on your Brightspace page: sliders for glass, corners, and color strength, saved themes, and what gets styled. Changes show as you make them.
            </p>
          </div>
        )}
      </Section>

      {/* The in-page editor is for appearance; everything else stays in the popup. */}
      {!studio && (<>
      <Section
        id="display"
        title="Display"
        open={openSection === "display"}
        onToggle={() => toggleSection("display")}
      >
        <div className="sp-toggle-list">
          {Object.entries(DISPLAY_SURFACE_LABELS).map(([key, copy]) => {
            const typedKey = key as keyof typeof DEFAULT_DISPLAY_SURFACES;
            return (
              <ToggleRow
                key={key}
                checked={settings.surfaces[typedKey]}
                {...rowCopy(copy)}
                onChange={(enabled) => setSurface(typedKey, enabled)}
              />
            );
          })}
        </div>
      </Section>

      <Section
        id="tools"
        title="Course tools"
        open={openSection === "tools"}
        onToggle={() => toggleSection("tools")}
      >
        <div className="sp-toggle-list">
          {toolEntries.map(([key, copy]) => {
            const typedKey = key as keyof typeof DEFAULT_COURSE_MODULES;
            return (
              <ToggleRow
                key={key}
                checked={settings.modules[typedKey]}
                {...rowCopy(copy)}
                onChange={(enabled) => setModule(typedKey, enabled)}
              />
            );
          })}
        </div>
        <ul className="sp-legend" aria-label="Activity status legend">
          {ACTIVITY_LEGEND.map((entry) => (
            <li key={entry.label}>
              <span className="sp-legend-dot" style={{ background: entry.color }} aria-hidden />
              {entry.label}
            </li>
          ))}
        </ul>
        <p className="sp-choice-note">
          The dot beside each item. Deadline colors still show when completion can't be confirmed.
        </p>
      </Section>

      <Section
        id="advanced"
        title="Advanced"
        open={openSection === "advanced"}
        onToggle={() => toggleSection("advanced")}
      >
        <div className="sp-toggle-list">
          <ToggleRow
            checked={settings.debugMode}
            {...rowCopy(ADVANCED_LABELS.debugMode)}
            onChange={(enabled) => setSettings({ debugMode: enabled })}
          />
          <ToggleRow
            checked={settings.advancedMode}
            {...rowCopy(ADVANCED_LABELS.advancedMode)}
            onChange={(enabled) => setSettings({ advancedMode: enabled })}
          />
          <ToggleRow
            checked={settings.showOldCourses}
            {...rowCopy(ADVANCED_LABELS.showOldCourses)}
            onChange={(enabled) => setSettings({ showOldCourses: enabled })}
          />
          {/* @courseview-main:start */}
          <ToggleRow
            checked={settings.preloadPages}
            {...rowCopy(PRELOAD_LABEL)}
            onChange={(enabled) => setSettings({ preloadPages: enabled })}
          />
          {/* @courseview-main:end */}
        </div>

        {settings.debugMode && (canInspectTabs() ? (
          <>
            <ActivityStatusInspector />
            {settings.appearance.brightspace.enabled && <SkinReportInspector />}
          </>
        ) : (
          <p className="sp-choice-note">
            The inspectors run from the CourseView toolbar popup.
          </p>
        ))}

      </Section>
      </>)}
    </div>
  );
}

function PalettePicker({
  palette,
  onChange,
}: {
  palette: ExtensionSettings["appearance"]["palette"];
  onChange: (palette: ExtensionSettings["appearance"]["palette"]) => void;
}) {
  const light = paletteForSettings(palette, "light");
  const dark = paletteForSettings(palette, "dark");
  const customAccent = palette.accent ?? light.accent;
  const customHighlight = palette.highlight ?? light.highlight;
  const isCustom = palette.preset === "custom";
  const stock = palette.preset === "usc" && !palette.intensity && !palette.tint &&
    palette.backdrop === "gradient";
  return (
    <div className="sp-palette">
      <span className="sp-toggle-label" id="sp-palette-label">Palette</span>
      <div className="sp-palette-grid" role="group" aria-labelledby="sp-palette-label">
        {PALETTE_OPTIONS.map((option) => {
          const colors = option.value === "custom"
            ? { accent: customAccent, highlight: customHighlight }
            : paletteForSettings({ preset: option.value, backdrop: "gradient" }, "light");
          return (
            <button
              key={option.value}
              type="button"
              className={`sp-palette-swatch${palette.preset === option.value ? " sp-palette-swatch--active" : ""}`}
              aria-label={option.label}
              aria-pressed={palette.preset === option.value}
              onClick={() =>
                onChange(
                  option.value === "custom"
                    // Custom starts from whatever is showing, so it never jumps.
                    ? { ...palette, preset: "custom", accent: customAccent, highlight: customHighlight }
                    : { ...palette, preset: option.value, accent: undefined, highlight: undefined },
                )}
            >
              <span
                className="theme-swatch"
                style={{ background: `linear-gradient(135deg, ${colors.accent} 50%, ${colors.highlight} 50%)` }}
              />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
      {isCustom && (
        <div className="sp-custom-colors">
          <label className="color-field sp-custom-color">
            <span>Accent</span>
            <input
              type="color"
              value={customAccent}
              aria-label="Custom accent color"
              onChange={(event) =>
                onChange({ ...palette, preset: "custom", accent: event.target.value })}
            />
          </label>
          <label className="color-field sp-custom-color">
            <span>Highlight</span>
            <input
              type="color"
              value={customHighlight}
              aria-label="Custom highlight color"
              onChange={(event) =>
                onChange({ ...palette, preset: "custom", highlight: event.target.value })}
            />
          </label>
        </div>
      )}
      {isCustom && (
        <p className="sp-choice-note">
          Accent colors buttons, links, and the navigation band. Highlight is the second color in the backdrop.
        </p>
      )}
      {isCustom && (light.adjusted || dark.adjusted) && (
        <p className="sp-choice-note">Adjusted slightly so text stays readable.</p>
      )}
      {!stock && (
        <button
          type="button"
          className="sp-reset-link"
          onClick={() => onChange({ preset: "usc", backdrop: "gradient" })}
        >
          Reset to USC colors
        </button>
      )}
    </div>
  );
}

/** The fine-tuning values without one slider's (undefined when that leaves none). */
function withoutTuning(
  tuning: ExtensionSettings["appearance"]["palette"]["tuning"],
  key: keyof NonNullable<ExtensionSettings["appearance"]["palette"]["tuning"]>,
): ExtensionSettings["appearance"]["palette"]["tuning"] {
  if (!tuning || tuning[key] === undefined) {
    return tuning;
  }
  const { [key]: _dropped, ...rest } = tuning;
  return Object.keys(rest).length ? rest : undefined;
}

/** Stock USC keeps untinted neutrals; every other palette leans in a little. */
function defaultTint(palette: ExtensionSettings["appearance"]["palette"]): PaletteTint {
  const stock = palette.preset === "usc" || palette.preset === "brightspace";
  return stock && !palette.accent && !palette.highlight ? "neutral" : "soft";
}

/**
 * A small live sample of the current theme: the backdrop, a glass card, the
 * navigation band, and a button, drawn from the same tokens the page uses.
 */
function ThemePreview({ appearance }: { appearance: ExtensionSettings["appearance"] }) {
  const { tone } = resolveAppearance(appearance, systemPrefersDark());
  const vars = themeVariablesForTone(tone, appearance.palette);
  const page = vars["--courseview-background-primary"];
  const backdrop = skinBackdropForPalette(appearance.palette, tone, page);
  const glass = appearance.material === "glass";
  return (
    <div
      className="sp-theme-preview"
      aria-hidden="true"
      style={{ backgroundColor: page, backgroundImage: backdrop.image }}
    >
      <span
        className="sp-theme-preview-band"
        style={{ background: vars["--courseview-action-primary-bg"] }}
      />
      <span
        className="sp-theme-preview-card"
        style={{
          background: glass ? vars["--cp-glass-tint"] : vars["--cp-solid-tint"],
          boxShadow: `${vars["--cp-glass-highlight"]}, ${vars["--cp-glass-shadow"]}`,
          backdropFilter: glass ? "blur(10px) saturate(170%)" : undefined,
          opacity: glass ? 0.86 : 1,
        }}
      >
        <span style={{ background: vars["--courseview-text-primary"] }} />
        <span style={{ background: vars["--courseview-text-muted"] }} />
        <span
          className="sp-theme-preview-button"
          style={{ background: vars["--courseview-action-primary-bg"] }}
        />
      </span>
    </div>
  );
}

/* ─── Section ───────────────────────────────────────────────────────── */

function Section({
  id,
  title,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const contentId = useId();
  return (
    <section className={`sp-accordion${open ? " sp-accordion--open" : ""}`} data-section={id}>
      <button
        className="sp-accordion-header"
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={contentId}
      >
        <span className="sp-accordion-title">{title}</span>
        <DisclosureMark open={open} />
      </button>
      <div id={contentId} hidden={!open} className={open ? "sp-accordion-body" : undefined}>{open && children}</div>
    </section>
  );
}

/* ─── Label maps ────────────────────────────────────────────────────── */

const APPEARANCE_MODE_OPTIONS: Array<{ value: AppearanceMode; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const APPEARANCE_MATERIAL_OPTIONS: Array<{ value: AppearanceMaterial; label: string }> = [
  { value: "glass", label: "Glass" },
  { value: "solid", label: "Solid" },
];

const PALETTE_OPTIONS: Array<{ value: PalettePreset; label: string }> = [
  ...PALETTE_PRESET_OPTIONS,
  { value: "custom", label: "Custom" },
];

const BRIGHTSPACE_COLOR_OPTIONS: Array<{ value: BrightspaceSkinColorSource; label: string }> = [
  { value: "palette", label: "Mine" },
  { value: "brightspace", label: "Brightspace's" },
];

const PALETTE_BACKDROP_OPTIONS: Array<{ value: PaletteBackdrop; label: string }> = [
  { value: "gradient", label: "Gradient" },
  { value: "mesh", label: "Mesh" },
  { value: "aurora", label: "Aurora" },
  { value: "plain", label: "Plain" },
];

const PALETTE_INTENSITY_OPTIONS: Array<{ value: PaletteIntensity; label: string }> = [
  { value: "soft", label: "Soft" },
  { value: "balanced", label: "Balanced" },
  { value: "vivid", label: "Vivid" },
];

const PALETTE_TINT_OPTIONS: Array<{ value: PaletteTint; label: string }> = [
  { value: "neutral", label: "Neutral" },
  { value: "soft", label: "Tinted" },
  { value: "rich", label: "Rich" },
];

const ACTIVITY_LEGEND: Array<{ color: string; label: string }> = [
  { color: "#198754", label: "Completed" },
  { color: "#2374d9", label: "Due in 3+ days" },
  { color: "#e5b800", label: "Due within 3 days" },
  { color: "#f28b82", label: "Due within 24 hours" },
  { color: "#d71920", label: "Overdue" },
  { color: "#858b94", label: "No due date" },
];

type SettingCopy = {
  label: string;
  /** Shorter wording for the ~320px popup column. */
  compactLabel?: string;
  detail: string;
};

const DISPLAY_SURFACE_LABELS: Record<keyof typeof DEFAULT_DISPLAY_SURFACES, SettingCopy> = {
  nativeDashboard: {
    label: "Brightspace dashboard widgets",
    compactLabel: "Home widgets",
    detail: "Show CourseView widgets on the Brightspace home page.",
  },
  nativeCourseStrip: {
    label: "Course context strip",
    compactLabel: "Course strip",
    detail: "Show compact course navigation on Brightspace course pages.",
  },
};

const COURSE_MODULE_LABELS: Record<keyof typeof DEFAULT_COURSE_MODULES, SettingCopy> = {
  dashboard: {
    label: "Dashboard summaries",
    detail: "Show high-level course and sync summaries.",
  },
  todo: {
    label: "To Do",
    detail: "Show upcoming assignments across courses.",
  },
  grades: {
    label: "Grades",
    detail: "Show current grades and grade rows.",
  },
  assignments: {
    label: "Assignments",
    detail: "Show assignment lists and submission status.",
  },
  content: {
    label: "Course content",
    detail: "Show Brightspace content modules and links.",
  },
  courseCustomization: {
    label: "Course customization",
    detail: "Enable nicknames, reordering, hiding, and restore controls.",
  },
};

const BRIGHTSPACE_SKIN_LABELS: Record<"enabled" | "glass", SettingCopy> = {
  enabled: {
    label: "Match Brightspace",
    compactLabel: "Match Brightspace",
    detail: "Restyle Brightspace's navigation, cards, and tables with these colors. Off by default.",
  },
  glass: {
    label: "Glass on Brightspace",
    compactLabel: "Glass on Brightspace",
    detail: "Use translucent glass on Brightspace. Off uses the same colors as solid surfaces.",
  },
};

/**
 * The inspectors ask the active tab for its report through chrome.tabs, which
 * the popup has and a page does not. The in-page theme editor shows this same
 * panel, so there they are replaced by a pointer to the popup.
 */
function canInspectTabs(): boolean {
  try {
    return typeof chrome !== "undefined" && typeof chrome.tabs?.query === "function";
  } catch {
    return false;
  }
}

/** Suggest (never force) Solid on machines with few cores (plan §3.3). */
function suggestSolid(): boolean {
  try {
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency : undefined;
    return typeof cores === "number" && cores > 0 && cores <= 4;
  } catch {
    return false;
  }
}

// @courseview-main:start
const PRELOAD_LABEL: SettingCopy = {
  label: "Preload pages",
  detail: "Opens Brightspace pages faster by loading the one you point at, and your usual next page, a moment before you click. Only overview and list pages load ahead (course home, Grades, Assignments, Content, Discussions), never a content item, quiz, or submission.",
};
// @courseview-main:end

const ADVANCED_LABELS: Record<"debugMode" | "advancedMode" | "showOldCourses", SettingCopy> = {
  advancedMode: {
    label: "Advanced appearance",
    compactLabel: "Advanced appearance",
    detail: "Shows extra theme controls in the editor: exact page, surface, and text colors, glass saturation, theme codes, and learned dark-mode fixes. These can make a page look odd; Reset undoes them.",
  },
  debugMode: {
    label: "Verbose diagnostics",
    detail: "Shows the activity-status inspector for troubleshooting due dates and completion.",
  },
  showOldCourses: {
    label: "Show old courses",
    detail: "Includes past-term enrollments in the dashboard and course strip.",
  },
};
