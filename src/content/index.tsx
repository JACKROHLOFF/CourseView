import React from "react";
import { createRoot } from "react-dom/client";
import contentStyles from "./styles.css?inline";
import { motionTokensCss } from "@/lib/motion";

/** Motion and elevation tokens first, so every rule below can use them. */
const styles = motionTokensCss() + contentStyles;
import { App } from "./App";
import type { BridgeContext } from "@/lib/bridge";
import { isExtensionContextInvalidatedError } from "@/lib/brightspace/errors";
import { normalizeSettings, type ExtensionSettings } from "@/lib/config";
import { subscribeStorageChanged } from "@/lib/extensionApis";
import { ensureSettingsForOrigin, readCoursePreferences, readDashboardCache, SETTINGS_KEY } from "@/lib/storage";
import { registerAppearanceHost, setAppearanceSettings } from "./appearance";

function looksLikeBrightspacePage(pathname: string): boolean {
  if (pathname.includes("/d2l")) {
    return true;
  }
  if (typeof (window as Window & { D2L?: unknown }).D2L !== "undefined") {
    return true;
  }
  if (
    document.querySelector(
      [
        "[class*='d2l-']",
        "[id^='d2l_']",
        "d2l-navigation",
        "d2l-dropdown",
        "[data-d2l-app-id]",
      ].join(","),
    )
  ) {
    return true;
  }
  return document.title.toLowerCase().includes("brightspace");
}

function buildLocalContext(): BridgeContext {
  const pathname = window.location.pathname.toLowerCase();
  return {
    origin: window.location.origin,
    href: window.location.href,
    title: document.title,
// @courseview-main:start
    xsrfPresent: false,
// @courseview-main:end
    looksLikeBrightspace: looksLikeBrightspacePage(pathname),
  };
}

function handleBootstrapError(error: unknown): void {
  if (isExtensionContextInvalidatedError(error)) {
    return;
  }
  console.error("CourseView failed to bootstrap", error);
}

function runChromeListener(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    if (!isExtensionContextInvalidatedError(error)) {
      throw error;
    }
  }
}

function installExtensionContextInvalidationGuards(): void {
  window.addEventListener("error", (event) => {
    if (
      isExtensionContextInvalidatedError(event.error) ||
      /extension context invalidated/i.test(event.message)
    ) {
      event.preventDefault();
    }
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (isExtensionContextInvalidatedError(event.reason)) {
      event.preventDefault();
    }
  });
}

async function mountCourseView() {
  const context = buildLocalContext();
  const [settings, preferences, cachedDashboard] = await Promise.all([
    ensureSettingsForOrigin(context.origin),
    readCoursePreferences(context.origin),
    context.looksLikeBrightspace
      ? readDashboardCache(context.origin).catch(() => null)
      : Promise.resolve(null),
  ]);

  setAppearanceSettings(settings.appearance);
  const host = document.createElement("div");
  host.id = "courseview-root";
  registerAppearanceHost(host);
  (document.body || document.documentElement).appendChild(host);

  const shadowRoot = host.attachShadow({ mode: "open" });
  const mount = document.createElement("div");
  shadowRoot.appendChild(mount);

  subscribeStorageChanged((changes, areaName) => {
    runChromeListener(() => {
      if (areaName !== "local" || !changes[SETTINGS_KEY]) {
        return;
      }
      const next = normalizeSettings(changes[SETTINGS_KEY].newValue as Partial<ExtensionSettings> | undefined);
      setAppearanceSettings(next.appearance);
    });
  });

  createRoot(mount).render(
    <React.StrictMode>
      <App
        pageContext={context}
        nativeStyles={styles}
        initialSettings={settings}
        initialPreferences={preferences}
        initialDashboard={cachedDashboard}
      />
    </React.StrictMode>,
  );
}

function bootstrap() {
  // The manifest injects into the top frame only; guard anyway so an embedded
  // Brightspace frame never mounts a second panel.
  if (window.top !== window.self || document.getElementById("courseview-root")) {
    return;
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        void mountCourseView().catch(handleBootstrapError);
      },
      { once: true },
    );
    return;
  }

  void mountCourseView().catch(handleBootstrapError);
}

try {
  installExtensionContextInvalidationGuards();
  bootstrap();
} catch (error) {
  handleBootstrapError(error);
}
