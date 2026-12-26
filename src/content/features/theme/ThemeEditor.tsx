import { Suspense, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lazyModule, LazyModuleBoundary } from "../shared/LazyModuleBoundary";
import {
  extensionLocalGet,
  extensionLocalRemove,
  subscribeStorageChanged,
} from "@/lib/extensionApis";
import { registerAppearanceHost, unregisterAppearanceHost } from "../../appearance";
import { SettingsSkeleton } from "@/settings/SettingsSkeleton";
import { ThemeEditorFrame } from "./ThemeEditorFrame";

/**
 * The live theme editor: CourseView's settings, docked beside the real
 * Brightspace page, so every change is seen on the page it affects.
 *
 * The popup asks for it by writing a timestamp under THEME_EDITOR_FLAG and
 * focusing a Brightspace tab; the tab the student is looking at opens the
 * editor and clears the flag. Changes are saved as they are made (that is
 * what repaints the page); Cancel puts back the settings from when the
 * editor opened.
 */
export const THEME_EDITOR_FLAG = "themeEditor:open";
const EDITOR_HOST_ID = "courseview-editor-root";
/** A request older than this was for a tab that never came to the front. */
const FLAG_MAX_AGE_MS = 60_000;
const ThemeEditorBody = lazyModule(() => import("./ThemeEditorBody"));

export function ensureEditorMount(): HTMLElement | null {
  // CourseView's own host element, appended beside the page like the
  // other CourseView hosts. Nothing of Brightspace's is touched.
  const parent = document.documentElement;
  if (!parent) {
    return null;
  }
  let host = document.getElementById(EDITOR_HOST_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = EDITOR_HOST_ID;
    host.setAttribute("data-courseview-owned", "");
    // Set once: rewriting cssText later would wipe the appearance tokens.
    host.style.cssText =
      "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block;";
    parent.appendChild(host);
  }
  registerAppearanceHost(host);
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  let mount = shadow.querySelector<HTMLElement>("[data-courseview-editor='mount']");
  if (!mount) {
    mount = document.createElement("div");
    mount.dataset.courseviewEditor = "mount";
    shadow.appendChild(mount);
  }
  return mount;
}

function removeEditorMount(): void {
  const host = document.getElementById(EDITOR_HOST_ID);
  if (host) {
    unregisterAppearanceHost(host);
    host.remove();
  }
}

/** Opens the editor when the popup asks for it on the tab the student is looking at. */
export function ThemeEditorHost() {
  const [mount, setMount] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const open = (requestedAt: unknown) => {
      if (
        cancelled || typeof requestedAt !== "number" ||
        Date.now() - requestedAt > FLAG_MAX_AGE_MS || document.visibilityState !== "visible" ||
        // Two Brightspace windows side by side are both visible; only the
        // one the popup brought to the front opens the editor.
        !document.hasFocus()
      ) {
        return;
      }
      void extensionLocalRemove(THEME_EDITOR_FLAG).catch(() => undefined);
      setMount(ensureEditorMount());
    };
    const check = () => {
      void extensionLocalGet(THEME_EDITOR_FLAG).then((stored) => open(stored[THEME_EDITOR_FLAG]), () => undefined);
    };
    check();
    const unsubscribe = subscribeStorageChanged((changes, areaName) => {
      if (areaName === "local" && changes[THEME_EDITOR_FLAG]?.newValue !== undefined) {
        open(changes[THEME_EDITOR_FLAG].newValue);
      }
    });
    // The tab may come to the front a moment after the request was written.
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      unsubscribe();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      removeEditorMount();
    };
  }, []);

  const close = useCallback(() => {
    setMount(null);
    removeEditorMount();
  }, []);

  return mount ? createPortal(
    <LazyModuleBoundary variant="editor" onClose={close}>
      <Suspense fallback={<ThemeEditorFrame onDone={close}><SettingsSkeleton /></ThemeEditorFrame>}><ThemeEditorBody onClose={close} /></Suspense>
    </LazyModuleBoundary>, mount,
  ) : null;
}
