import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type ExtensionSettings,
} from "@/lib/config";
import { getSettings, saveSettings } from "@/lib/storage";
import { applyAppearance, resolveAppearance } from "@/lib/theme";
import { SettingsPanel } from "@/settings/SettingsPanel";
import { SettingsSkeleton } from "@/settings/SettingsSkeleton";

/** Same key the content script watches (content/features/theme/ThemeEditor.tsx). */
const THEME_EDITOR_FLAG = "themeEditor:open";

/**
 * The popup is CourseView's own page, so it may remember the last appearance
 * in its own localStorage. That lets it open in the right tone straight away
 * instead of flashing the light defaults while chrome.storage is read.
 */
const APPEARANCE_HINT_KEY = "courseview:popupAppearance";

export function readAppearanceHint(): ExtensionSettings["appearance"] {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_HINT_KEY);
    if (raw) {
      return normalizeSettings({ appearance: JSON.parse(raw) }).appearance;
    }
  } catch {
    // Unreadable hint: fall back to the defaults (Auto follows the system).
  }
  return DEFAULT_SETTINGS.appearance;
}

function writeAppearanceHint(appearance: ExtensionSettings["appearance"]): void {
  try {
    window.localStorage.setItem(APPEARANCE_HINT_KEY, JSON.stringify(appearance));
  } catch {
    // Storage full or blocked: the popup just opens in the default tone.
  }
}

export function PopupApp() {
  // Null until the stored settings arrive. Nothing can be changed before
  // then, so a quick click can never save the defaults over real settings.
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const appearance = settings?.appearance;
  // Serializes writes so rapid toggling cannot land out of order.
  const saveChain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    void getSettings().then(setSettings);
  }, []);

  // The popup is CourseView's own document, so it can carry the tokens on <html>.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const current = appearance ?? readAppearanceHint();
    const apply = () =>
      applyAppearance(document.documentElement, resolveAppearance(current, media.matches));
    apply();
    if (appearance) {
      writeAppearanceHint(appearance);
    }
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [appearance]);

  // Chrome extension popups keep the largest height they have seen unless
  // the document is explicitly resized. Measure the shell and nudge width
  // so closing a section shrinks the window again.
  useEffect(() => {
    const shell = document.querySelector(".popup-shell");
    if (!(shell instanceof HTMLElement)) {
      return;
    }

    let frame = 0;
    const relayout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const html = document.documentElement;
        html.style.height = "auto";
        document.body.style.height = "auto";
        const height = Math.ceil(shell.getBoundingClientRect().height);
        html.style.height = `${height}px`;
        document.body.style.height = `${height}px`;
        const width = html.clientWidth;
        html.style.width = `${width + 1}px`;
        requestAnimationFrame(() => {
          html.style.width = "";
        });
      });
    };

    const observer = new ResizeObserver(relayout);
    observer.observe(shell);
    relayout();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  function handleChange(next: ExtensionSettings) {
    if (!settings) {
      return;
    }
    const normalized = normalizeSettings(next);
    setSettings(normalized);
    saveChain.current = saveChain.current
      .then(() => saveSettings(normalized))
      .catch(() => undefined);
  }

  // The editor lives on the Brightspace page. Leave a short-lived request
  // for it, then bring a Brightspace tab forward; that tab opens the editor.
  async function openEditor() {
    await chrome.storage.local.set({ [THEME_EDITOR_FLAG]: Date.now() });
    try {
      await openBrightspace();
    } catch {
      // No Brightspace tab came forward: don't leave a request that would
      // open the editor later on a tab nobody asked about.
      await chrome.storage.local.remove(THEME_EDITOR_FLAG).catch(() => undefined);
    }
  }

  async function openBrightspace() {
    await chrome.runtime.sendMessage({ type: "OPEN_BRIGHTSPACE" });
    window.close();
  }

  return (
    <main className="popup-shell">
      <header className="popup-head">
        <span className="mark">CV</span>
        <h1>CourseView</h1>
        <button
          className="popup-open"
          type="button"
          onClick={() => void openBrightspace()}
        >
          Open
        </button>
      </header>

      {settings ? (
        <SettingsPanel
          settings={settings}
          onChange={handleChange}
          onOpenEditor={() => void openEditor()}
          compact
        />
      ) : (
        <div className="popup-loading"><SettingsSkeleton compact /></div>
      )}

      <footer className="popup-foot">
        <button
          className="popup-setup"
          type="button"
          onClick={() => {
            void chrome.runtime.openOptionsPage();
            window.close();
          }}
        >
          Set up again
        </button>
      </footer>
    </main>
  );
}
