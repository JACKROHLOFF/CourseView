import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import globalStyles from "@/styles/global.css?inline";
import { motionTokensCss } from "@/lib/motion";
import { normalizeSettings, type ExtensionSettings } from "@/lib/config";
import { getSettings, saveSettings } from "@/lib/storage";
import { SettingsPanel } from "@/settings/SettingsPanel";
import { SettingsSkeleton } from "@/settings/SettingsSkeleton";
import { ThemeEditorFrame } from "./ThemeEditorFrame";

const EDITOR_HOST_ID = "courseview-editor-root";
const SAVE_DELAY_MS = 120;
const EDITOR_STYLES = (motionTokensCss() + globalStyles)
  .replace(/:root\[([^\]]+)\]/g, ":host([$1])")
  .replace(/:root\b/g, ":host");

export default function ThemeEditorBody({ onClose }: { onClose: () => void }) {
  useLayoutEffect(() => {
    const shadow = document.getElementById(EDITOR_HOST_ID)?.shadowRoot;
    if (!shadow || shadow.querySelector('style[data-cp-editor]')) return;
    const style = document.createElement("style");
    style.dataset.cpEditor = "";
    style.textContent = EDITOR_STYLES;
    shadow.prepend(style);
    return () => style.remove();
  }, []);
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const opened = useRef<ExtensionSettings | null>(null);
  const latest = useRef<ExtensionSettings | null>(null);
  /** The settings this editor last read or wrote: what its next change is measured against. */
  const base = useRef<ExtensionSettings | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    void getSettings().then((stored) => {
      if (!cancelled) {
        opened.current = stored;
        latest.current = stored;
        base.current = stored;
        setSettings(stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Serialized, so a fast drag on a slider can never land out of order. Only
  // what this editor changed is written, onto the settings as stored now, so
  // a change made meanwhile in the popup or another tab is kept.
  const write = useCallback((next: ExtensionSettings) => {
    chain.current = chain.current.then(async () => {
      const before = base.current;
      const stored = await getSettings();
      const merged: Record<string, unknown> = { ...stored };
      for (const key of Object.keys(next) as (keyof ExtensionSettings)[]) {
        if (!before || JSON.stringify(next[key]) !== JSON.stringify(before[key])) {
          merged[key] = next[key];
        }
      }
      base.current = next;
      await saveSettings(merged as ExtensionSettings);
    }).catch(() => undefined);
  }, []);

  const flush = useCallback(() => {
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      if (latest.current) {
        write(latest.current);
      }
    }
  }, [write]);

  const change = useCallback((next: ExtensionSettings) => {
    const normalized = normalizeSettings(next);
    latest.current = normalized;
    setSettings(normalized);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      write(normalized);
    }, SAVE_DELAY_MS);
  }, [write]);

  const done = useCallback(() => {
    flush();
    onClose();
  }, [flush, onClose]);

  // Cancel undoes the look only. Saved themes and any other setting changed
  // while the editor was open are kept.
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const appearance = opened.current?.appearance;
    if (appearance) {
      chain.current = chain.current.then(async () => {
        const stored = await getSettings();
        await saveSettings({ ...stored, appearance });
      }).catch(() => undefined);
    }
    onClose();
  }, [onClose]);

  // Leaving the page mid-edit keeps what was changed, like Done.
  useEffect(() => () => flush(), [flush]);

  useEffect(() => {
    // Only an Escape pressed inside the editor: Brightspace's own menus and
    // dialogs use Escape too.
    const onKey = (event: KeyboardEvent) => {
      const inEditor = event.composedPath()
        .some((node) => node instanceof Element && node.id === EDITOR_HOST_ID);
      if (event.key === "Escape" && inEditor && !event.defaultPrevented) {
        done();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [done]);

  const changed = settings !== null && opened.current !== null &&
    JSON.stringify(settings) !== JSON.stringify(opened.current);

  return (
    <ThemeEditorFrame onDone={done} onCancel={changed ? cancel : undefined}>
        {settings ? (
          <SettingsPanel settings={settings} onChange={change} studio initialSection="appearance" />
        ) : (
          <SettingsSkeleton />
        )}
    </ThemeEditorFrame>
  );
}
