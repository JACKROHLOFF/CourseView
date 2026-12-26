import { DEFAULT_APPEARANCE_SETTINGS, type AppearanceSettings } from "@/lib/config";
import { cancelThemeUpdate } from "@/lib/themeTransition";
import {
  applyAppearance,
  resolveAppearance,
  systemPrefersDark,
  type ResolvedAppearance,
} from "@/lib/theme";
/**
 * Keeps every CourseView shadow host (panel, inline widgets, overlay) on the
 * same appearance. The early skin script owns the Brightspace page theme.
 */
let settings: AppearanceSettings = DEFAULT_APPEARANCE_SETTINGS;
const hosts = new Set<HTMLElement>();
let mediaListenerInstalled = false;

function current(): ResolvedAppearance {
  return resolveAppearance(settings, systemPrefersDark());
}

function applyAll(): void {
  const resolved = current();
  for (const host of hosts) {
    if (!host.isConnected) {
      hosts.delete(host);
      continue;
    }
    applyAppearance(host, resolved);
  }
}

function installMediaListener(): void {
  if (mediaListenerInstalled || typeof window.matchMedia !== "function") {
    return;
  }
  mediaListenerInstalled = true;
  try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyAll);
  } catch {
    // Older engines without addEventListener on MediaQueryList: Auto then
    // updates on the next settings change or page load.
  }
}

export function setAppearanceSettings(next: AppearanceSettings): void {
  settings = next;
  installMediaListener();
  applyAll();
}

/** Cheap to call repeatedly: it only writes when the host is out of date. */
export function registerAppearanceHost(host: HTMLElement): void {
  hosts.add(host);
  installMediaListener();
  applyAppearance(host, current());
}

/** Release a host as soon as its owner removes it, including its shadow styles. */
export function unregisterAppearanceHost(host: HTMLElement): void {
  cancelThemeUpdate(host.ownerDocument, host);
  hosts.delete(host);
}
