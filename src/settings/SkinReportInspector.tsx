import { useState } from "react";
import type { SkinReport } from "@/content/brightspaceSkin";

/**
 * Debug-mode "Skin report": which allow-listed Brightspace surfaces the skin
 * found and styled on the active tab. Names and counts only, never page text.
 * When D2L ships a change that breaks a surface, this shows which entry in
 * brightspaceSkin/surfaces.ts needs an update.
 */
export function SkinReportInspector() {
  const [report, setReport] = useState<SkinReport | null>(null);
  const [message, setMessage] = useState("");

  async function load() {
    setMessage("");
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const target = tabs[0]?.id;
      if (target === undefined) {
        throw new Error("Open a Brightspace tab first.");
      }
      const result = await chrome.tabs.sendMessage(target, { type: "SKIN_REPORT_READ" });
      if (result?.error) {
        throw new Error(result.error);
      }
      if (!Array.isArray(result?.surfaces)) {
        throw new Error("Open a Brightspace tab and refresh it first.");
      }
      setReport(result as SkinReport);
    } catch (error) {
      const text = error instanceof Error ? error.message : "";
      setMessage(
        /receiving end|establish connection/i.test(text)
          ? "Open a Brightspace tab and refresh it first."
          : text || "Could not read the skin report.",
      );
    }
  }

  return (
    <div className="debug-log-block cp-skin-report">
      <h3>Skin report</h3>
      <p className="settings-note">Lists the Brightspace surfaces the skin looks for on the active tab.</p>
      <button type="button" onClick={() => void load()}>Read skin report</button>
      {report && (
        <>
          <p>
            Page: {report.pageType} · {report.active ? `${report.mode} · ${report.tone}` : "skin off"}
            {report.autoTinted ? ` · auto-tinted (${report.glassSurfaces} glass surfaces)` : ""}
          </p>
          <ul>
            {report.surfaces.map((surface) => (
              <li key={surface.name}>
                {surface.found > 0 ? "✓" : "–"} {surface.name} ({surface.treatment}) · {surface.found} found
              </li>
            ))}
          </ul>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
