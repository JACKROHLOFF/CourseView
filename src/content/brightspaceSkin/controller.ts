import { setAppearanceSettings } from "../appearance";
import { normalizeSettings, SETTINGS_KEY, type ExtensionSettings } from "@/lib/config";
import { extensionLocalGet, subscribeRuntimeMessages, subscribeStorageChanged } from "@/lib/extensionApis";
import { systemPrefersDark } from "@/lib/theme";
import { LEARNED_KEY, primeLearnedStore } from "./autoFit";
import { brightspaceSkinReport, isSkinEnabled, resetLearnedFixes, syncBrightspaceSkin } from "./index";
import { removePaintHint } from "./paintHint";
import { syncPaintHint } from "./paintHintSettings";

function start(): void {
  let settings: ExtensionSettings | undefined;
  let rootObserver: MutationObserver | undefined;
  let waitingForReady = false;

  function apply(): void {
    if (!settings) {
      return;
    }
    // Keep parser-time work to the paint hint. Component discovery and
    // stylesheet construction can wait until Brightspace finishes parsing.
    if (document.readyState === "loading" && isSkinEnabled(settings.appearance)) {
      if (!waitingForReady) {
        waitingForReady = true;
        document.addEventListener("DOMContentLoaded", () => {
          waitingForReady = false;
          apply();
        }, { once: true });
      }
      return;
    }
    if (!document.documentElement && isSkinEnabled(settings.appearance)) {
      if (!rootObserver) {
        rootObserver = new MutationObserver(apply);
        rootObserver.observe(document, { childList: true });
      }
      return;
    }
    rootObserver?.disconnect();
    rootObserver = undefined;
    // The same storage callback updates mounted CP hosts before React effects
    // run, so the page and open editor join one tone-change transaction.
    setAppearanceSettings(settings.appearance);
    syncBrightspaceSkin(settings.appearance, systemPrefersDark(), { debug: settings.debugMode });
    // The full stylesheet (or the stock page) takes over from the hint.
    removePaintHint();
    syncPaintHint(settings.appearance);
  }

  function update(value: unknown): void {
    settings = normalizeSettings(value as Partial<ExtensionSettings> | undefined);
    apply();
  }

  subscribeStorageChanged((changes, areaName) => {
    if (areaName === "local" && changes[SETTINGS_KEY]) {
      update(changes[SETTINGS_KEY].newValue);
    }
    // "Forget learned fixes" in Advanced settings removes the key.
    if (areaName === "local" && changes[LEARNED_KEY] && changes[LEARNED_KEY].newValue === undefined) {
      resetLearnedFixes();
    }
  });
  // One read for the settings and what auto-fit has learned, so the first
  // stylesheet is built once, with the learned fixes already in it.
  void extensionLocalGet([SETTINGS_KEY, LEARNED_KEY]).then((stored) => {
    primeLearnedStore(stored[LEARNED_KEY]);
    // A change received during the read supersedes the initial snapshot.
    if (!settings) {
      update(stored[SETTINGS_KEY]);
    }
  }, () => {
    // Settings unreadable: never leave a hinted color on a stock page.
    removePaintHint();
  });

  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", apply);
  subscribeRuntimeMessages((message, _sender, respond) => {
    if ((message as { type?: unknown } | undefined)?.type === "SKIN_REPORT_READ") {
      respond(settings?.debugMode ? brightspaceSkinReport() : { error: "Turn on Verbose diagnostics first." });
    }
  });
}

if (window.top === window.self) {
  start();
}
