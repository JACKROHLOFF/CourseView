import { describe, expect, it } from "vitest";
import {
  DEFAULT_COURSE_MODULES,
  DEFAULT_DISPLAY_SURFACES,
  DEFAULT_APPEARANCE_SETTINGS,
  USC_BRIGHTSPACE_BASE_URL,
  USC_BRIGHTSPACE_HOME_URL,
  getDefaultSettingsForOrigin,
  getSettingsOrigins,
  normalizeSettings,
} from "@/lib/config";

describe("extension settings", () => {
  it("strips retired grade-planning flags from legacy settings", () => {
    const settings = normalizeSettings({
      featureFlags: { dashboard: true, planner: true, simulator: true, pinning: true },
      modules: { ...DEFAULT_COURSE_MODULES, whatIfGrades: true },
    } as never);
    expect(settings.featureFlags).not.toHaveProperty("simulator");
    expect(settings.modules).not.toHaveProperty("whatIfGrades");
    expect(settings.modules.grades).toBe(true);
  });
  it("normalizes legacy settings back to USC Brightspace", () => {
    const settings = normalizeSettings({
      schoolBaseUrl: "brightspace.example.edu",
      loginUrl: "https://example.edu/d2l/home",
      supportedOrigins: ["https://brightspace.example.edu"],
    });

    expect(settings.schoolBaseUrl).toBe(USC_BRIGHTSPACE_BASE_URL);
    expect(settings.loginUrl).toBe(USC_BRIGHTSPACE_HOME_URL);
    expect(settings.supportedOrigins).toEqual([USC_BRIGHTSPACE_BASE_URL]);
    expect(settings.appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);
    expect(settings.settingsVersion).toBe(4);
    expect(settings.surfaces).toEqual(DEFAULT_DISPLAY_SURFACES);
    expect(settings.modules).toEqual(DEFAULT_COURSE_MODULES);
    expect(settings.debugMode).toBe(false);
  });

  it("drops settings from features removed in 2.6", () => {
    const settings = normalizeSettings({
      settingsVersion: 2,
      modules: { ...DEFAULT_COURSE_MODULES, documentSearch: true } as never,
      privacy: { brightspaceKeyBackup: true },
      searchIndexing: { tier: "tier2", enableExternalPageIndexing: false, indexingPaused: true },
    } as never);

    expect(settings.settingsVersion).toBe(4);
    expect(settings).not.toHaveProperty("privacy");
    expect(settings).not.toHaveProperty("searchIndexing");
    expect(settings.modules).not.toHaveProperty("documentSearch");
    expect(settings.modules).toEqual(DEFAULT_COURSE_MODULES);
  });

  it("only exposes USC Brightspace as an allowed settings origin", () => {
    const settings = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      supportedOrigins: ["https://brightspace.other.edu"],
    });

    expect(getSettingsOrigins(settings)).toEqual([USC_BRIGHTSPACE_BASE_URL]);
    expect(getDefaultSettingsForOrigin("https://brightspace.example.edu").schoolBaseUrl)
      .toBe(USC_BRIGHTSPACE_BASE_URL);
  });

  it("defaults the panel and Brightspace to light glass while preserving saved choices", () => {
    expect(DEFAULT_APPEARANCE_SETTINGS).toMatchObject({
      mode: "light",
      material: "glass",
      palette: { preset: "usc", backdrop: "gradient" },
      brightspace: { ...DEFAULT_APPEARANCE_SETTINGS.brightspace, enabled: true, glass: true, colors: "palette" },
    });
    expect(normalizeSettings({}).appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);
    expect(normalizeSettings({ appearance: { brightspace: {} } } as never).appearance)
      .toEqual(DEFAULT_APPEARANCE_SETTINGS);
    expect(normalizeSettings({
      appearance: { mode: "auto", material: "solid", brightspace: { enabled: false, glass: false } },
    } as never).appearance).toMatchObject({
      mode: "auto",
      material: "solid",
      brightspace: { enabled: false, glass: false },
    });
  });

  it("maps a 2.5 page theme to the panel appearance and drops the theme key", () => {
    const legacy = (theme: unknown) =>
      normalizeSettings({ theme } as never);

    expect(legacy({ preset: "light", customColor: "#990000" }).appearance.mode).toBe("light");
    expect(legacy({ preset: "dark", customColor: "#990000" }).appearance.mode).toBe("dark");
    expect(legacy({ preset: "custom", customColor: "#123abc" }).appearance.mode).toBe("light");
    expect(legacy({ preset: "none", customColor: "#990000" }).appearance.mode).toBe("light");
    expect(legacy("midnight").appearance.mode).toBe("dark");
    expect(legacy("usc").appearance.mode).toBe("light");
    expect(legacy({ preset: "dark" })).not.toHaveProperty("theme");
    expect(legacy({ preset: "dark" }).appearance.material).toBe("glass");
  });

  it("keeps a saved appearance over the legacy theme and sanitizes it", () => {
    const settings = normalizeSettings({
      appearance: { mode: "dark", material: "solid" },
      theme: { preset: "light" },
    } as never);
    expect(settings.appearance).toMatchObject({
      mode: "dark",
      material: "solid",
      palette: { preset: "usc", backdrop: "gradient" },
    });

    const bogus = normalizeSettings({
      appearance: { mode: "sepia", material: "frosted" },
    } as never);
    expect(bogus.appearance).toEqual(DEFAULT_APPEARANCE_SETTINGS);
  });

  it("migrates palette settings and drops invalid colors", () => {
    const settings = normalizeSettings({
      settingsVersion: 3,
      appearance: {
        mode: "dark",
        material: "solid",
        palette: {
          preset: "ocean",
          accent: "not-a-color",
          highlight: "#ABCDEF",
          backdrop: "mesh",
        },
        brightspace: { ...DEFAULT_APPEARANCE_SETTINGS.brightspace, enabled: true, glass: false, colors: "palette" },
      },
    } as never);

    expect(settings.settingsVersion).toBe(4);
    expect(settings.appearance.palette).toEqual({
      preset: "ocean",
      highlight: "#abcdef",
      backdrop: "mesh",
    });
    expect(settings.appearance.brightspace).toEqual({
      enabled: true, glass: false, colors: "palette", tone: "match",
      areas: { navbar: true, cards: true, tables: true, content: true },
    });
    expect(normalizeSettings({
      appearance: { palette: { preset: "invalid" } },
    } as never).appearance.palette.preset).toBe("usc");
  });

  it("normalizes debug mode safely", () => {
    const enabled = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      debugMode: true,
    });
    expect(enabled.debugMode).toBe(true);

    const fallback = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      debugMode: "yes" as never,
    });
    expect(fallback.debugMode).toBe(false);
  });

  it("normalizes show old courses safely", () => {
    const enabled = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      showOldCourses: true,
    });
    expect(enabled.showOldCourses).toBe(true);

    const fallback = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      showOldCourses: "yes" as never,
    });
    expect(fallback.showOldCourses).toBe(false);
  });

  it("migrates legacy feature flags into toggle groups", () => {
    const settings = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      featureFlags: {
        dashboard: false,
        planner: false,

        pinning: false,
      },
    });

    expect(settings.modules).toMatchObject({
      dashboard: false,
      todo: false,

      courseCustomization: false,
      grades: true,
      assignments: true,
      content: true,
    });
  });

  it("drops the retired week planner from stored settings", () => {
    const settings = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      modules: { ...DEFAULT_COURSE_MODULES, weekPlanner: true } as typeof DEFAULT_COURSE_MODULES,
    });
    expect(settings.modules).not.toHaveProperty("weekPlanner");
  });

  it("drops the removed search toggle from stored settings", () => {
    const settings = normalizeSettings({
      schoolBaseUrl: "https://brightspace.example.edu",
      modules: { ...DEFAULT_COURSE_MODULES, search: false } as never,
    });

    expect(settings.modules).not.toHaveProperty("search");
  });

  it("keeps every surface tint the student can pick, including Tinted on USC", () => {
    for (const tint of ["neutral", "soft", "rich"] as const) {
      const settings = normalizeSettings({
        appearance: { ...DEFAULT_APPEARANCE_SETTINGS, palette: { preset: "usc", backdrop: "gradient", tint } },
      });
      expect(settings.appearance.palette.tint).toBe(tint);
    }
    expect(normalizeSettings({}).appearance.palette).not.toHaveProperty("tint");
  });

  it("keeps the Brightspace color source and palette, and defaults to the student's palette", () => {
    const kept = normalizeSettings({
      appearance: {
        ...DEFAULT_APPEARANCE_SETTINGS,
        palette: { preset: "brightspace", backdrop: "gradient" },
        brightspace: { ...DEFAULT_APPEARANCE_SETTINGS.brightspace, enabled: true, glass: true, colors: "brightspace" },
      },
    });
    expect(kept.appearance.brightspace.colors).toBe("brightspace");
    expect(kept.appearance.palette.preset).toBe("brightspace");
    // 2.6 settings had no color source.
    const legacy = normalizeSettings({
      appearance: { ...DEFAULT_APPEARANCE_SETTINGS, brightspace: { enabled: true, glass: true } as never },
    });
    expect(legacy.appearance.brightspace.colors).toBe("palette");
    expect(normalizeSettings({
      appearance: { ...DEFAULT_APPEARANCE_SETTINGS, brightspace: { ...DEFAULT_APPEARANCE_SETTINGS.brightspace, enabled: true, glass: true, colors: "anything" } as never },
    }).appearance.brightspace.colors).toBe("palette");
  });

  it("clamps fine tuning, keeps valid color overrides, and drops the rest", () => {
    const palette = normalizeSettings({
      appearance: {
        ...DEFAULT_APPEARANCE_SETTINGS,
        palette: {
          preset: "ocean",
          backdrop: "none",
          tuning: { clarity: 9, blur: -4, radius: 12, saturation: "200", surfaceTint: Number.NaN, extra: 1 },
          colors: { light: { page: "#ABCDEF", surface: "white", text: "#111111" }, dark: { page: "url(x)" }, sepia: { page: "#000000" } },
        } as never,
      },
    }).appearance.palette;
    expect(palette.backdrop).toBe("none");
    expect(palette.tuning).toEqual({ clarity: 1, blur: 0, radius: 12 });
    expect(palette.colors).toEqual({ light: { page: "#abcdef", text: "#111111" } });
    // Untouched settings keep their original shape.
    expect(normalizeSettings({}).appearance.palette).toEqual({ preset: "usc", backdrop: "gradient" });
  });

  it("keeps Brightspace's own tone and area choices, and sanitizes saved themes", () => {
    const settings = normalizeSettings({
      advancedMode: true,
      appearance: {
        ...DEFAULT_APPEARANCE_SETTINGS,
        brightspace: { enabled: true, glass: true, colors: "palette", tone: "dark", areas: { navbar: false, tables: "no" } } as never,
      },
      savedThemes: [
        { id: "night-1", name: "  Night study  ", mode: "dark", material: "solid", palette: { preset: "dusk", backdrop: "mesh", accent: "nope" } },
        { id: "night-1", name: "Duplicate id", palette: {} },
        { id: "bad id!", name: "Bad id", palette: {} },
        { id: "noname", name: "   " },
        "not a theme",
      ] as never,
    });
    expect(settings.advancedMode).toBe(true);
    expect(settings.appearance.brightspace.tone).toBe("dark");
    expect(settings.appearance.brightspace.areas).toEqual({ navbar: false, cards: true, tables: true, content: true });
    expect(settings.savedThemes).toEqual([
      { id: "night-1", name: "Night study", mode: "dark", material: "solid", palette: { preset: "dusk", backdrop: "mesh" } },
    ]);
    expect(normalizeSettings({}).savedThemes).toEqual([]);
    expect(normalizeSettings({}).advancedMode).toBe(false);
  });
});
