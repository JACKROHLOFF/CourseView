import { PageBridgeClient } from "./bridge";
import { BrightspaceClient } from "./brightspace/client";
import { normalizeContentTree } from "./brightspace/normalizers";
import type { ContentNode } from "./types";

export type DownloadItem = {
  id: string;
  title: string;
  folders: string[];
  url: string | null;
  kind: "file" | "link" | "unavailable";
};

export async function loadDownloadContent(courseId: string): Promise<ContentNode[]> {
  const { le } = await new BrightspaceClient().getVersions();
  const payload = await new PageBridgeClient().fetchJson({
    path: `/d2l/api/le/${le}/${encodeURIComponent(courseId)}/content/toc`,
  });
  if (!payload || typeof payload !== "object" || !("Modules" in payload || "modules" in payload || Array.isArray(payload))) {
    throw new Error("Brightspace did not return a content list. Sign in and try again.");
  }
  return normalizeContentTree(courseId, payload);
}

export function downloadItems(nodes: ContentNode[], origin: string, folders: string[] = []): DownloadItem[] {
  return nodes.flatMap((node): DownloadItem[] => {
    if (node.type === "module") return downloadItems(node.children ?? [], origin, [...folders, node.title]);
    let url: URL | null = null;
    try {
      const raw = node.downloadUrl || node.url;
      if (raw) url = new URL(/\/content\/enforced\//i.test(raw) ? raw.replace(/#/g, "%23") : raw, origin);
      if (url && !["http:", "https:"].includes(url.protocol)) url = null;
    } catch { /* Show invalid content as unavailable. */ }
    // Only download actual hosted resources; activities and outside sites are shortcuts.
    const file = url?.origin === origin && (
      /^\/(?:d2l\/)?content\//i.test(url.pathname) ||
      (/^\/d2l\//i.test(url.pathname) && /\.(?:pdf|docx?|pptx?|xlsx?|csv|txt|rtf|zip|png|jpe?g|gif|mp[34]|html?)$/i.test(url.pathname))
    );
    return [{ id: node.id, title: node.title, folders, url: url?.href ?? null, kind: !url ? "unavailable" : file ? "file" : "link" }];
  });
}

export function selectDownloadRange(ids: string[], selected: Set<string>, anchor: string | null, id: string, shift: boolean): Set<string> {
  const next = new Set(selected);
  const target = ids.indexOf(id);
  if (target < 0) return next;
  const start = shift && anchor ? ids.indexOf(anchor) : -1;
  const range = start < 0 ? [id] : ids.slice(Math.min(start, target), Math.max(start, target) + 1);
  const checked = !selected.has(id);
  for (const key of range) checked ? next.add(key) : next.delete(key);
  return next;
}

export function safeDownloadName(value: string): string {
  const name = value.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_").replace(/^[. ]+|[. ]+$/g, "").slice(0, 120).trim();
  return !name ? "Untitled" : /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name;
}

/** Source bytes per ZIP part. A part is finished, saved, and freed at this size. */
export const DOWNLOAD_PART_LIMIT_BYTES = 250_000_000;
/** Same spacing the background budget uses for documents: 4–8 s between files. */
export const DOCUMENT_MIN_GAP_MS = 4000;
export const DOCUMENT_GAP_JITTER_MS = 4000;
const REPORT_NAME = "CourseView download report.txt";

export type DownloadFailure = { id: string; title: string; reason: string };

export type DownloadPart = {
  blob: Blob;
  partNumber: number;
  /** True for the last part of the download (also set when canceled). */
  final: boolean;
  /** Items saved in this part (files and shortcuts). */
  saved: number;
};

export type DownloadProgress = {
  completed: number;
  total: number;
  title: string;
  partNumber: number;
  /** Rough time left, from the request pacing and observed fetch times. */
  etaMs: number;
};

export type DownloadResult = {
  parts: number;
  saved: number;
  links: number;
  failures: DownloadFailure[];
};

/** `BUAD-280.zip` for a one-part download, `BUAD-280 (part 2).zip` otherwise. */
export function downloadPartName(courseName: string, part: Pick<DownloadPart, "partNumber" | "final">): string {
  const base = safeDownloadName(courseName);
  return part.final && part.partNumber === 1 ? `${base}.zip` : `${base} (part ${part.partNumber}).zip`;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Downloads the selected items into one or more ZIPs. When the next file
 * would push the current ZIP past `partLimitBytes`, that ZIP is finished and
 * handed to `onPart` (which saves it), and a new one starts, so memory stays
 * near one part's size however large the class is. File names stay unique
 * across parts, so extracting every part into one folder never overwrites.
 *
 * Cancel stops after the file being fetched; that file and everything
 * before it are still saved, then the promise rejects with the abort reason.
 */
export async function buildCourseDownload(items: DownloadItem[], options: {
  signal: AbortSignal;
  onProgress: (progress: DownloadProgress) => void;
  onPart: (part: DownloadPart) => void | Promise<void>;
  fetchBinary?: PageBridgeClient["fetchBinary"];
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  partLimitBytes?: number;
}): Promise<DownloadResult> {
  const { default: JSZip } = await import("jszip");
  const bridge = new PageBridgeClient();
  const fetchBinary = options.fetchBinary ?? bridge.fetchBinary.bind(bridge);
  const delay = options.delay ?? abortableDelay;
  const random = options.random ?? Math.random;
  const partLimit = options.partLimitBytes ?? DOWNLOAD_PART_LIMIT_BYTES;
  const failures: DownloadFailure[] = [];
  const names = new Set<string>();
  let saved = 0;
  let links = 0;
  let filesFetched = 0;
  let fetchMsTotal = 0;
  let partNumber = 1;
  let zip = new JSZip();
  let partBytes = 0;
  let partContents: string[] = [];
  const remainingFiles = (from: number) =>
    items.slice(from).filter((item) => item.kind === "file" && item.url).length;
  const etaMs = (from: number) => {
    const files = remainingFiles(from);
    const averageFetch = filesFetched ? fetchMsTotal / filesFetched : 1500;
    const averageGap = DOCUMENT_MIN_GAP_MS + DOCUMENT_GAP_JITTER_MS / 2;
    return Math.round(files * averageFetch + Math.max(0, files - (filesFetched ? 0 : 1)) * averageGap);
  };
  const uniquePath = (item: Pick<DownloadItem, "folders">, filename: string) => {
    // Keep files with duplicate names instead of silently overwriting them,
    // across every part of the download.
    const folder = item.folders.map(safeDownloadName).join("/");
    const base = `${folder ? `${folder}/` : ""}${safeDownloadName(filename)}`;
    let path = base;
    let suffix = 2;
    while (names.has(path.toLowerCase())) {
      const dot = base.lastIndexOf(".");
      const split = dot > base.lastIndexOf("/") ? dot : base.length;
      path = `${base.slice(0, split)} (${suffix++})${base.slice(split)}`;
    }
    names.add(path.toLowerCase());
    return path;
  };
  const finishPart = async (final: boolean, canceled = false) => {
    const lines = [
      `Part ${partNumber}: ${partContents.length} items.`,
      ...partContents.map((path) => `  ${path}`),
    ];
    if (final) {
      lines.push(
        "",
        canceled
          ? `Download canceled. Saved ${saved} items (${links} online shortcuts) in ${partNumber} part${partNumber === 1 ? "" : "s"}.`
          : `Saved ${saved} items (${links} online shortcuts)${partNumber > 1 ? ` across ${partNumber} parts` : ""}.`,
        "Shortcuts require an internet connection and may require a Brightspace sign-in.",
        "HTML pages may reference images or other resources that require an internet connection.",
        ...failures.map((failure) => `NOT SAVED: ${failure.title}: ${failure.reason}`),
      );
    } else {
      lines.push("", "More parts follow. The last part lists anything that could not be saved.");
    }
    // The report keeps its plain name in every part; it is not tracked as a
    // content name, so extracting parts together just keeps the last report.
    zip.file(REPORT_NAME, lines.join("\n"));
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE", mimeType: "application/zip" });
    const savedInPart = partContents.length;
    // Drop references before handing the part off so its bytes can be freed.
    zip = new JSZip();
    partBytes = 0;
    partContents = [];
    await options.onPart({ blob, partNumber, final, saved: savedInPart });
    partNumber += 1;
  };

  for (const [index, item] of items.entries()) {
    if (options.signal.aborted) {
      break;
    }
    options.onProgress({ completed: index, total: items.length, title: item.title, partNumber, etaMs: etaMs(index) });
    try {
      if (!item.url || item.kind === "unavailable") throw new Error("No downloadable URL is available.");
      if (item.kind === "link") {
        const path = uniquePath(item, `${item.title}.url`);
        zip.file(path, `[InternetShortcut]\r\nURL=${item.url}\r\n`);
        partContents.push(path);
        links++;
      } else {
        if (filesFetched > 0) {
          // Student-initiated, but still never a burst.
          await delay(DOCUMENT_MIN_GAP_MS + Math.floor(random() * DOCUMENT_GAP_JITTER_MS), options.signal);
        }
        const url = new URL(item.url);
        const startedAt = Date.now();
        const { data, contentType } = await fetchBinary({ path: url.pathname + url.search, budgetClass: "document" });
        filesFetched++;
        fetchMsTotal += Date.now() - startedAt;
        if (!data.byteLength) throw new Error("Brightspace returned an empty file.");
        const filename = decodeURIComponent(url.pathname.split("/").pop() || item.title);
        if (/text\/html/i.test(contentType)) {
          const html = new TextDecoder().decode(data.slice(0, 100_000));
          if (!/\.html?$/i.test(filename) || /<input[^>]+type=["']?password|<title[^>]*>[^<]*(?:sign in|log in|login|not authorized|access denied)/i.test(html)) {
            throw new Error("Brightspace returned a sign-in or preview page instead of the file.");
          }
        }
        // Roll over before this file would push the part past the limit. A
        // single file larger than the limit gets a part of its own.
        if (partBytes > 0 && partBytes + data.byteLength > partLimit) {
          await finishPart(false);
        }
        const path = uniquePath(item, filename);
        zip.file(path, new Uint8Array(data));
        partBytes += data.byteLength;
        partContents.push(path);
      }
      saved++;
    } catch (error) {
      if (options.signal.aborted) {
        break;
      }
      failures.push({ id: item.id, title: item.title, reason: error instanceof Error ? error.message : "Download failed." });
    }
    options.onProgress({ completed: index + 1, total: items.length, title: item.title, partNumber, etaMs: etaMs(index + 1) });
  }

  if (options.signal.aborted) {
    if (partContents.length > 0) {
      await finishPart(true, true);
    }
    options.signal.throwIfAborted();
  }
  if (!saved) throw new Error(failures[0]?.reason || "Select content to download.");
  await finishPart(true);
  return { parts: partNumber - 1, saved, links, failures };
}
