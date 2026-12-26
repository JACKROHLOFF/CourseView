import { useState } from "react";
import {
  MAX_SAVED_THEMES,
  TUNING_RANGES,
  type BrightspaceSkinAreas,
  type BrightspaceSkinTone,
  type ExtensionSettings,
  type SavedTheme,
  type ThemeTuning,
  type ToneColorOverrides,
} from "@/lib/config";
import { extensionLocalRemove } from "@/lib/extensionApis";
import { appearanceWithMaterial, resolveAppearance, systemPrefersDark, themeVariablesForTone } from "@/lib/theme";
import { decodeTheme, encodeTheme } from "@/lib/themeCode";
import { ChoiceRow, ColorRow, Group, SliderRow, ToggleRow } from "./controls";

type Props = {
  settings: ExtensionSettings;
  onChange: (settings: ExtensionSettings) => void;
};

/** Stored under this key by the skin's auto-fit pass (content/brightspaceSkin/autoFit.ts). */
const LEARNED_FIXES_KEY = "skinLearned:v1";

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const pixels = (value: number): string => `${Math.round(value)} px`;

/**
 * The fuller appearance controls: fine tuning, Brightspace's own tone and
 * areas, and saved themes. Shown where there is room (the in-page editor),
 * not in the 320px popup. Controls that can make a page look broken sit
 * behind Advanced mode.
 */
export function ThemeStudio({ settings, onChange }: Props) {
  const { appearance } = settings;
  const { palette, brightspace } = appearance;
  const advanced = settings.advancedMode;
  const tone = resolveAppearance(appearance, systemPrefersDark()).tone;
  const vars = themeVariablesForTone(tone, palette);

  const setPalette = (patch: Partial<typeof palette>) =>
    onChange({ ...settings, appearance: { ...appearance, palette: { ...palette, ...patch } } });
  const setSkin = (patch: Partial<typeof brightspace>) =>
    onChange({ ...settings, appearance: { ...appearance, brightspace: { ...brightspace, ...patch } } });

  const setTuning = (key: keyof ThemeTuning, value: number | undefined) => {
    const next: ThemeTuning = { ...palette.tuning };
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
    setPalette({ tuning: Object.keys(next).length ? next : undefined });
  };

  // What a slider shows before it is touched: the value its simpler choice implies.
  const implied: Record<keyof ThemeTuning, number> = {
    clarity: TUNING_RANGES.clarity.fallback,
    blur: TUNING_RANGES.blur.fallback,
    saturation: TUNING_RANGES.saturation.fallback,
    radius: TUNING_RANGES.radius.fallback,
    backdropStrength: palette.intensity === "soft" ? 0.6 : palette.intensity === "vivid" ? 1.3 : 1,
    surfaceTint: palette.tint === "rich"
      ? 0.1
      : palette.tint === "neutral" || (!palette.tint && (palette.preset === "usc" || palette.preset === "brightspace"))
        ? 0
        : 0.04,
  };
  const slider = (key: keyof ThemeTuning, label: string, format: (value: number) => string) => (
    <SliderRow
      key={key}
      label={label}
      value={palette.tuning?.[key] ?? implied[key]}
      min={TUNING_RANGES[key].min}
      max={TUNING_RANGES[key].max}
      step={TUNING_RANGES[key].step}
      format={format}
      changed={palette.tuning?.[key] !== undefined}
      onChange={(value) => setTuning(key, value)}
      onReset={() => setTuning(key, undefined)}
    />
  );

  const picked = palette.colors?.[tone] ?? {};
  const setColor = (role: keyof ToneColorOverrides, value: string | undefined) => {
    const forTone: ToneColorOverrides = { ...picked };
    if (value === undefined) {
      delete forTone[role];
    } else {
      forTone[role] = value;
    }
    const colors = { ...palette.colors, [tone]: forTone };
    if (!Object.keys(forTone).length) {
      delete colors[tone];
    }
    setPalette({ colors: Object.keys(colors).length ? colors : undefined });
  };

  return (
    <>
      <Group title="Fine-tune">
        {slider("clarity", "Glass clarity", percent)}
        {slider("blur", "Blur", pixels)}
        {slider("radius", "Corners", pixels)}
        {slider("backdropStrength", "Backdrop strength", percent)}
        {slider("surfaceTint", "Surface tint", percent)}
        {advanced && slider("saturation", "Glass saturation", (value) => `${Math.round(value)}%`)}
        <p className="sp-choice-note">
          Text is re-checked as you go, so it stays readable at any setting.
        </p>
      </Group>

      {advanced && (
        <Group title={tone === "dark" ? "Colors (dark)" : "Colors (light)"}>
          <ColorRow
            label="Page"
            value={picked.page}
            fallback={vars["--courseview-background-primary"]}
            onChange={(value) => setColor("page", value)}
            onReset={() => setColor("page", undefined)}
          />
          <ColorRow
            label="Surfaces"
            value={picked.surface}
            fallback={vars["--courseview-background-surface"]}
            onChange={(value) => setColor("surface", value)}
            onReset={() => setColor("surface", undefined)}
          />
          <ColorRow
            label="Text"
            value={picked.text}
            fallback={vars["--courseview-text-primary"]}
            onChange={(value) => setColor("text", value)}
            onReset={() => setColor("text", undefined)}
          />
          <p className="sp-choice-note">
            {tone === "dark"
              ? "These apply in dark mode. A page or surface color too light for dark mode is ignored."
              : "These apply in light mode. A page or surface color too dark for light mode is ignored."}
            {" "}Switch Mode to set the other.
          </p>
        </Group>
      )}

      {brightspace.enabled && (
        <Group title="On Brightspace">
          <ChoiceRow<BrightspaceSkinTone>
            label="Brightspace mode"
            value={brightspace.tone}
            options={BRIGHTSPACE_TONE_OPTIONS}
            onChange={(next) => setSkin({ tone: next })}
          />
          <div className="sp-toggle-list">
            {(Object.keys(AREA_LABELS) as (keyof BrightspaceSkinAreas)[]).map((area) => (
              <ToggleRow
                key={area}
                checked={brightspace.areas[area]}
                label={AREA_LABELS[area].label}
                detail={AREA_LABELS[area].detail}
                onChange={(checked) => setSkin({ areas: { ...brightspace.areas, [area]: checked } })}
              />
            ))}
          </div>
          {advanced && <ForgetLearnedFixes />}
        </Group>
      )}

      <SavedThemes settings={settings} onChange={onChange} advanced={advanced} />
    </>
  );
}

function ForgetLearnedFixes() {
  const [done, setDone] = useState(false);
  return (
    <>
      <button
        type="button"
        className="sp-reset-link"
        onClick={() => {
          void extensionLocalRemove(LEARNED_FIXES_KEY).then(() => setDone(true), () => undefined);
        }}
      >
        Forget learned dark-mode fixes
      </button>
      <p className="sp-choice-note" role="status">
        {done
          ? "Forgotten. Pages are learned again as you visit them."
          : "In dark mode CourseView remembers fixes for leftover white boxes, as class names only. Use this if a page looks wrong after a Brightspace update."}
      </p>
    </>
  );
}

function SavedThemes({ settings, onChange, advanced }: Props & { advanced: boolean }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState<string | null>(null);
  // Shown to copy by hand when the clipboard is not available.
  const [shareCode, setShareCode] = useState<string | null>(null);
  const { appearance, savedThemes } = settings;
  const full = savedThemes.length >= MAX_SAVED_THEMES;

  const add = (theme: Omit<SavedTheme, "id">) => {
    const id = `t-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    onChange({ ...settings, savedThemes: [...savedThemes, { ...theme, id }] });
  };

  const share = async (theme: SavedTheme) => {
    const text = encodeTheme(theme);
    try {
      await navigator.clipboard.writeText(text);
      setShareCode(null);
      setNote(`Copied a code for "${theme.name}". Anyone with CourseView can add it.`);
    } catch {
      // No clipboard access here: show the code so it can be copied by hand.
      // It gets its own field because the paste field is an Advanced control.
      setShareCode(text);
      setNote("Copy this code to share the theme.");
    }
  };

  return (
    <Group title="Saved themes">
      {savedThemes.length > 0 && (
        <ul className="sp-theme-list">
          {savedThemes.map((theme) => (
            <li key={theme.id} className="sp-theme-item">
              <span className="sp-theme-name">{theme.name}</span>
              <button
                type="button"
                className="sp-reset-link"
                onClick={() => onChange({
                  ...settings,
                  appearance: { ...appearanceWithMaterial(appearance, theme.material, advanced), mode: theme.mode, palette: theme.palette },
                })}
              >
                Apply
              </button>
              <button type="button" className="sp-reset-link" onClick={() => void share(theme)}>
                Share
              </button>
              <button
                type="button"
                className="sp-reset-link"
                aria-label={`Delete ${theme.name}`}
                onClick={() => onChange({ ...settings, savedThemes: savedThemes.filter((entry) => entry.id !== theme.id) })}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="sp-theme-save"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (!trimmed || full) {
            return;
          }
          add({ name: trimmed, mode: appearance.mode, material: appearance.material, palette: appearance.palette });
          setName("");
          setShareCode(null);
          setNote(null);
        }}
      >
        <input
          className="sp-text-input"
          type="text"
          value={name}
          maxLength={40}
          placeholder="Name this look"
          aria-label="Theme name"
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className="sp-pill-btn" disabled={!name.trim() || full}>
          Save
        </button>
      </form>
      {full && <p className="sp-choice-note">You have {MAX_SAVED_THEMES} saved themes. Delete one to save another.</p>}
      {advanced && (
        <form
          className="sp-theme-save"
          onSubmit={(event) => {
            event.preventDefault();
            const theme = decodeTheme(code);
            setShareCode(null);
            if (!theme) {
              setNote("That isn't a CourseView theme code.");
              return;
            }
            if (full) {
              return;
            }
            add(theme);
            setCode("");
            setNote(`Added "${theme.name}". Choose Apply to use it.`);
          }}
        >
          <input
            className="sp-text-input"
            type="text"
            value={code}
            placeholder="Paste a theme code"
            aria-label="Theme code"
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" className="sp-pill-btn" disabled={!code.trim() || full}>
            Add
          </button>
        </form>
      )}
      {note && <p className="sp-choice-note" role="status">{note}</p>}
      {shareCode && (
        <input
          className="sp-text-input"
          type="text"
          readOnly
          value={shareCode}
          aria-label="Theme code to copy"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </Group>
  );
}

const BRIGHTSPACE_TONE_OPTIONS: Array<{ value: BrightspaceSkinTone; label: string }> = [
  { value: "match", label: "Match" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const AREA_LABELS: Record<keyof BrightspaceSkinAreas, { label: string; detail: string }> = {
  navbar: { label: "Navigation", detail: "The top bar and its link band." },
  cards: { label: "Home cards", detail: "Widgets on the home and course home pages." },
  tables: { label: "Tables and lists", detail: "Grades, assignments, quizzes, discussions, and class progress." },
  content: { label: "Course content", detail: "The content browser and its sidebar." },
};
