import clsx from "clsx";
import { ArrowLeft, Ban, Check, Layers, Monitor, Moon, Square, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { cancelThemeUpdate, updateTheme } from "@/lib/themeTransition";
import {
  DEFAULT_SETTINGS,
  USC_BRIGHTSPACE_HOME_URL,
  type AppearanceMode,
  type ExtensionSettings,
  type PaletteBackdrop,
  type PalettePreset,
} from "@/lib/config";
import { FALL, prefersReducedMotion } from "@/lib/motion";
import { saveSetupState } from "@/lib/setup";
import { getSettings, saveSettings } from "@/lib/storage";
import { Disclosure } from "@/content/features/shared/ui";
import {
  applyAppearance,
  brightspaceSkinColors,
  PALETTE_PRESET_OPTIONS,
  PALETTE_PRESETS,
  resolveAppearance,
  systemPrefersDark,
  type ThemeTone,
} from "@/lib/theme";

type Restyle = "glass" | "solid" | "off";
type Option<T extends string> = { value: T; label: string; hint?: string; visual: ReactNode };
type View = "choose" | "done";

/** The skin's backdrop as one CSS background: image layers over the page color. */
function paint(colors: { backdrop: string; pageBackground: string }): string {
  return colors.backdrop === "none" ? colors.pageBackground : `${colors.backdrop}, ${colors.pageBackground}`;
}

function applySetupAppearance(settings: ExtensionSettings, prefersDark: boolean): void {
  const resolved = resolveAppearance(settings.appearance, prefersDark);
  applyAppearance(document.documentElement, resolved);
  document.documentElement.style.setProperty("--setup-backdrop", paint(brightspaceSkinColors(resolved.tone, settings.appearance.palette)));
}

function restyleOf(settings: ExtensionSettings): Restyle {
  if (!settings.appearance.brightspace.enabled) {
    return "off";
  }
  return settings.appearance.brightspace.glass ? "glass" : "solid";
}

/**
 * CourseView's first-run setup: every choice on one page, each saved the
 * moment it is made (open Brightspace tabs repaint live), so trying
 * combinations is a tap, never a trip back. The page itself is drawn in
 * the choices, and a small Brightspace page beside them shows exactly what
 * the skin will do.
 */
export function SetupApp() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [view, setView] = useState<View>("choose");
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [leaving, setLeaving] = useState(false);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef<ExtensionSettings | null>(null);
  const transitionTimer = useRef<number | null>(null);
  const finishing = useRef(false);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark);
  const themeOwner = useRef({});
  const commitTheme = useCallback(() => {
    const next = latest.current;
    const dark = systemPrefersDark();
    flushSync(() => {
      if (next) setSettings(next);
      setPrefersDark(dark);
    });
    if (next) applySetupAppearance(next, dark);
  }, []);

  useEffect(() => {
    let active = true;
    void getSettings().then((stored) => {
      if (active) {
        latest.current = stored;
        setSettings(stored);
      }
    });
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onChange = () => {
      const next = media.matches;
      const appearance = latest.current?.appearance;
      const animate = Boolean(appearance && document.documentElement.dataset.cpTone !== resolveAppearance(appearance, next).tone);
      if (animate) updateTheme(document, themeOwner.current, commitTheme, true);
      else {
        cancelThemeUpdate(document, themeOwner.current);
        if (latest.current) setSettings(latest.current);
        setPrefersDark(next);
      }
    };
    media?.addEventListener?.("change", onChange);
    return () => {
      active = false;
      cancelThemeUpdate(document, themeOwner.current);
      media?.removeEventListener?.("change", onChange);
      if (transitionTimer.current !== null) {
        window.clearTimeout(transitionTimer.current);
      }
    };
  }, []);

  // Swapping views must not strand keyboard focus on <body>: the choices
  // start on the selected Restyle tile, the last screen on its heading.
  const ready = settings !== null;
  useEffect(() => {
    if (ready && !saving && !leaving) {
      const root = viewRef.current;
      (root?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? root?.querySelector<HTMLElement>("h1"))?.focus();
    }
  }, [view, ready, saving, leaving]);

  const current = settings ?? DEFAULT_SETTINGS;
  const resolved = resolveAppearance(current.appearance, prefersDark);
  const tone: ThemeTone = resolved.tone;
  const skin = useMemo(
    () => brightspaceSkinColors(tone, current.appearance.palette),
    [tone, current.appearance.palette],
  );
  const skinTone = current.appearance.brightspace.tone === "match" ? tone : current.appearance.brightspace.tone;
  const previewSkin = useMemo(
    () => brightspaceSkinColors(skinTone, current.appearance.palette, current.appearance.brightspace.colors),
    [skinTone, current.appearance.palette, current.appearance.brightspace.colors],
  );

  // The page wears the student's choices: tokens on <html>, the skin's backdrop behind.
  useEffect(() => {
    if (!ready || settings !== latest.current) return;
    applySetupAppearance(settings, prefersDark);
  }, [resolved, skin, ready]);

  // Latest settings outside React state, so a save never runs inside an updater.
  const update = useCallback((patch: (base: ExtensionSettings) => ExtensionSettings) => {
    if (!latest.current || finishing.current || transitionTimer.current !== null) {
      return;
    }
    const next = patch(latest.current);
    latest.current = next;
    const animate = document.documentElement.dataset.cpTone !== resolveAppearance(next.appearance, systemPrefersDark()).tone;
    if (animate) updateTheme(document, themeOwner.current, commitTheme, true);
    else { cancelThemeUpdate(document, themeOwner.current); setSettings(next); }
    saveChain.current = saveChain.current
      .then(() => saveSettings(next, { strict: true }))
      .then(() => setSaveError(false))
      .catch(() => setSaveError(true));
  }, []);

  const go = useCallback((next: View) => {
    if (!latest.current || transitionTimer.current !== null || next === view) {
      return;
    }
    setDirection(next === "done" ? "forward" : "back");
    if (prefersReducedMotion()) {
      setView(next);
      return;
    }
    // The current view falls away (accelerating, short), then the next settles in.
    setLeaving(true);
    transitionTimer.current = window.setTimeout(() => {
      transitionTimer.current = null;
      setLeaving(false);
      setView(next);
    }, FALL.durationMs);
  }, [view]);

  const finish = useCallback((how: "completed" | "skipped") => {
    if (!latest.current || finishing.current || transitionTimer.current !== null) {
      return;
    }
    finishing.current = true;
    setSaving(true);
    setSaveError(false);
    // The done screen can open Brightspace immediately, so persist every answer first.
    void saveChain.current.then(async () => {
      // Retry a failed choice write, and persist defaults when no tiles were changed.
      await saveSettings(latest.current!, { strict: true });
      const at = new Date().toISOString();
      await saveSetupState(how === "completed" ? { completedAt: at } : { skippedAt: at });
      go("done");
    }).catch(() => setSaveError(true)).finally(() => {
      finishing.current = false;
      setSaving(false);
    });
  }, [go]);

  const complete = useCallback(() => finish("completed"), [finish]);
  const mode = current.appearance.mode;
  const preset = current.appearance.palette.preset;
  const backdrop = current.appearance.palette.backdrop;
  const restyle = restyleOf(current);
  const shownPreset = preset === "custom" ? "usc" : preset;
  const presetLabel = PALETTE_PRESET_OPTIONS.find((option) => option.value === shownPreset)?.label ?? "";

  const swatch = (value: Exclude<PalettePreset, "custom">) => {
    const colors = PALETTE_PRESETS[value][tone];
    return <span className="setup-swatch" style={{ background: `linear-gradient(135deg, ${colors.accent} 0 55%, ${colors.highlight} 55% 100%)` }} />;
  };
  const backdropVisual = (value: PaletteBackdrop) => (
    <span className="setup-backdrop-chip" style={{ background: paint(brightspaceSkinColors(tone, { ...current.appearance.palette, backdrop: value })) }} />
  );

  const done = view === "done";

  return (
    <main className="setup-shell" data-ready={settings ? "" : undefined} inert={!ready || leaving || saving} aria-busy={!ready || saving}>
      <section className="setup-card" aria-labelledby="setup-title">
        <header className="setup-head">
          <span className="setup-mark">CourseView</span>
        </header>

        <div
          ref={viewRef}
          key={view}
          className={clsx("setup-step", leaving && "is-leaving")}
          data-dir={direction}
          onKeyDown={(event) => {
            if (event.key === "Escape" && done) {
              event.preventDefault();
              go("choose");
            }
          }}
        >
          {done ? (
            <>
              <h1 id="setup-title" tabIndex={-1}>You're set.</h1>
              <p className="setup-note">
                CourseView works on Brightspace with the login you already have. Everything it reads stays in this browser.
              </p>
              <div className="setup-completion-actions">
                <div className="setup-completion-navigation">
                  <button type="button" className="setup-back" onClick={() => go("choose")}>
                    <ArrowLeft size={15} aria-hidden="true" /> Back
                  </button>
                  <button type="button" className="setup-primary" onClick={() => void openBrightspace()}>
                    Open Brightspace
                  </button>
                </div>
                <Disclosure className="setup-more" title="What gets stored">
                  <p>
                    Grades, assignments, and course outlines stay in Chrome and are encrypted locally. CourseView only
                    reads from Brightspace. It never submits assignments, posts to discussions, or saves anything to your
                    Brightspace account.
                    {/* @courseview-main:start */}
                    {" Course files are downloaded only when you ask. To open pages faster, it keeps a count of which Brightspace overview pages you usually open next, in this browser only."}
                    {/* @courseview-main:end */}
                    {" Independent student project; not a USC or Brightspace product."}
                  </p>
                </Disclosure>
              </div>
            </>
          ) : (
            <>
              <h1 id="setup-title">Make it yours</h1>
              <p className="setup-note">Every choice shows up right away. Try them all.</p>

              <SetupSection index={0} title="Restyle Brightspace" hint="Only how pages look. Turn it off any time.">
                <Choices<Restyle>
                  label="Restyle Brightspace"
                  value={restyle}
                  options={[
                    { value: "glass", label: "Glass", hint: "Frosted, see-through", visual: <Layers size={20} aria-hidden="true" /> },
                    { value: "solid", label: "Solid", hint: "Same colors, opaque", visual: <Square size={20} aria-hidden="true" /> },
                    { value: "off", label: "Leave it as it is", hint: "Only CourseView changes", visual: <Ban size={20} aria-hidden="true" /> },
                  ]}
                  onChange={(value) => update((base) => ({
                    ...base,
                    appearance: {
                      ...base.appearance,
                      material: value === "off" ? base.appearance.material : value,
                      brightspace: {
                        ...base.appearance.brightspace,
                        enabled: value !== "off",
                        glass: value === "off" ? base.appearance.brightspace.glass : value === "glass",
                      },
                    },
                  }))}
                  onSubmit={complete}
                />
              </SetupSection>

              <SetupSection index={1} title="Light or dark" hint="Also in the CourseView button.">
                <Choices<AppearanceMode>
                  label="Light or dark"
                  value={mode}
                  options={[
                    { value: "light", label: "Light", visual: <Sun size={20} aria-hidden="true" /> },
                    { value: "dark", label: "Dark", visual: <Moon size={20} aria-hidden="true" /> },
                    { value: "auto", label: "Match my computer", visual: <Monitor size={20} aria-hidden="true" /> },
                  ]}
                  onChange={(value) => update((base) => ({ ...base, appearance: { ...base.appearance, mode: value } }))}
                  onSubmit={complete}
                />
              </SetupSection>

              <SetupSection index={2} title="Color" value={presetLabel} hint="Make your own in Settings.">
                <Choices<Exclude<PalettePreset, "custom">>
                  label="Color"
                  variant="swatch"
                  value={shownPreset}
                  options={PALETTE_PRESET_OPTIONS.map((color) => ({ ...color, visual: swatch(color.value) }))}
                  onChange={(value) => update((base) => ({
                    ...base,
                    appearance: { ...base.appearance, palette: { preset: value, backdrop: base.appearance.palette.backdrop } },
                  }))}
                  onSubmit={complete}
                />
              </SetupSection>

              <SetupSection
                index={3}
                title="Background"
                hint={restyle === "off" ? "Shows when Brightspace is restyled." : "What sits behind your pages."}
                muted={restyle === "off"}
              >
                <Choices<PaletteBackdrop>
                  label="Background"
                  variant="chip"
                  value={backdrop === "aurora" || backdrop === "none" ? "gradient" : backdrop}
                  options={[
                    { value: "gradient", label: "Gradient", visual: backdropVisual("gradient") },
                    { value: "mesh", label: "Mesh", visual: backdropVisual("mesh") },
                    { value: "plain", label: "Plain", visual: backdropVisual("plain") },
                  ]}
                  onChange={(value) => update((base) => ({
                    ...base,
                    appearance: { ...base.appearance, palette: { ...base.appearance.palette, backdrop: value } },
                  }))}
                  onSubmit={complete}
                />
              </SetupSection>

              {saveError && <p role="alert">Your setup could not be saved. Please try again.</p>}
              <div className="setup-actions">
                <button type="button" className="setup-skip" onClick={() => finish("skipped")}>
                  Skip setup
                </button>
                <button type="button" className="setup-primary" onClick={complete}>
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      <BrightspacePreview tone={skinTone} skin={previewSkin} restyle={restyle} accentKey={`${preset}:${backdrop}:${skinTone}`} />
    </main>
  );
}

/** One question on the page: a small label, a quiet hint, and its tiles. */
function SetupSection({ index, title, value, hint, muted = false, children }: {
  index: number;
  title: string;
  value?: string;
  hint?: string;
  muted?: boolean;
  children: ReactNode;
}) {
  const id = `setup-section-${index}`;
  return (
    <section className={clsx("setup-section", muted && "is-muted")} aria-labelledby={id} style={{ "--setup-i": index } as React.CSSProperties}>
      <div className="setup-section-head">
        <h2 id={id}>
          {title}
          {value && <span className="setup-section-value"> · {value}</span>}
        </h2>
        {hint && <p className="setup-section-hint">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** A radio group of tactile tiles: arrows move and choose, Enter finishes. */
function Choices<T extends string>({
  label,
  value,
  options,
  variant = "tile",
  onChange,
  onSubmit,
}: {
  label: string;
  value: T;
  options: Array<Option<T>>;
  variant?: "tile" | "swatch" | "chip";
  onChange: (value: T) => void;
  onSubmit: () => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(0, options.findIndex((option) => option.value === value));
  return (
    <div className="setup-choices" role="radiogroup" aria-label={label} data-count={options.length} data-variant={variant}>
      {options.map((option, index) => (
        <button
          key={option.value}
          ref={(element) => {
            refs.current[index] = element;
          }}
          type="button"
          role="radio"
          aria-checked={index === selected}
          aria-label={variant === "swatch" ? option.label : undefined}
          title={variant === "swatch" ? option.label : undefined}
          tabIndex={index === selected ? 0 : -1}
          className={clsx("setup-tile", index === selected && "is-selected")}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            if (delta) {
              event.preventDefault();
              const next = (index + delta + options.length) % options.length;
              onChange(options[next].value);
              refs.current[next]?.focus();
            } else if (event.key === "Enter") {
              event.preventDefault();
              onSubmit();
            }
          }}
        >
          <span className="setup-tile-visual">{option.visual}</span>
          {variant !== "swatch" && <span className="setup-tile-label">{option.label}</span>}
          {variant === "tile" && option.hint && <span className="setup-tile-hint">{option.hint}</span>}
          <span className="setup-tile-check" aria-hidden="true"><Check size={variant === "swatch" ? 10 : 13} /></span>
        </button>
      ))}
    </div>
  );
}

/**
 * A miniature Brightspace page drawn with the skin's own colors (the same
 * brightspaceSkinColors the real skin uses), so what you pick is what you get.
 */
function BrightspacePreview({
  tone,
  skin,
  restyle,
  accentKey,
}: {
  tone: ThemeTone;
  skin: ReturnType<typeof brightspaceSkinColors>;
  restyle: Restyle;
  accentKey: string;
}) {
  const stock = restyle === "off";
  const style = stock
    ? {
      "--pv-page": "#f6f7f8",
      "--pv-nav": "#ffffff",
      "--pv-band": "#990000",
      "--pv-on-band": "#ffffff",
      "--pv-card": "#ffffff",
      "--pv-reading": "#ffffff",
      "--pv-text": "#202122",
      "--pv-subtle": "#6e7477",
      "--pv-line": "#e3e9f1",
      "--pv-radius": "6px",
      "--pv-filter": "none",
    }
    : {
      "--pv-page": paint(skin),
      "--pv-nav": restyle === "glass" ? skin.navSurface : skin.solidSurface,
      "--pv-band": restyle === "glass" ? skin.bandSurface : skin.bandSolid,
      "--pv-on-band": skin.onBand,
      "--pv-card": restyle === "glass" ? skin.glassSurface : skin.solidSurface,
      "--pv-reading": restyle === "glass" ? skin.readingSurface : skin.solidSurface,
      "--pv-text": skin.textStandard,
      "--pv-subtle": skin.textSubtle,
      "--pv-line": skin.borderSubtle,
      "--pv-radius": skin.shape.radiusCard,
      "--pv-filter": restyle === "glass" ? "blur(14px) saturate(160%)" : "none",
    };
  return (
    <figure className="setup-preview" data-tone={stock ? "light" : tone} style={style as React.CSSProperties} aria-label="Preview of Brightspace with these choices">
      <div className="pv-nav">
        <span className="pv-logo" />
        <span className="pv-nav-pill" />
        <span className="pv-avatar" />
      </div>
      <div className="pv-band"><span>Content</span><span>Grades</span><span>Calendar</span></div>
      <div className="pv-body" key={`${accentKey}:${restyle}`}>
        <div className="pv-card"><span className="pv-image" /><b>Accounting</b><i>BUAD-280</i></div>
        <div className="pv-card"><span className="pv-image" /><b>Macroeconomics</b><i>ECON-352</i></div>
        <div className="pv-sheet">
          <b>Upcoming</b>
          <span className="pv-row"><span className="pv-dot" />Chapter 2 Homework<em>Fri</em></span>
          <span className="pv-row"><span className="pv-dot" />Appellate Brief<em>Mon</em></span>
        </div>
      </div>
      <figcaption>{stock ? "Brightspace stays as it is" : "Brightspace with your look"}</figcaption>
    </figure>
  );
}

/** The service worker focuses an open Brightspace tab or opens one (same as the popup's Open). */
async function openBrightspace(): Promise<void> {
  try {
    await chrome.runtime.sendMessage({ type: "OPEN_BRIGHTSPACE" });
  } catch {
    window.location.href = USC_BRIGHTSPACE_HOME_URL;
  }
}
