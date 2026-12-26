import { useEffect, useMemo, useRef, useState } from "react";
import { Download, ExternalLink, FileText, Folder, Link as LinkIcon, Search } from "lucide-react";
import {
  buildCourseDownload, downloadItems, downloadPartName, loadDownloadContent, selectDownloadRange,
  type DownloadItem, type DownloadProgress, type DownloadResult,
} from "@/lib/courseDownloads";
import { shortCourseLabel } from "@/lib/courseLabels";
import type { ContentNode, Course } from "@/lib/types";
import { CourseDownloadsFrame, DownloadContentSkeleton } from "./CourseDownloadsSkeleton";

function SelectionBox({ label, checked, mixed, disabled, onToggle }: {
  label: string; checked: boolean; mixed?: boolean; disabled?: boolean;
  onToggle: (shift: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const shift = useRef(false);
  useEffect(() => { if (ref.current) ref.current.indeterminate = Boolean(mixed); }, [mixed]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} disabled={disabled}
    onClick={(event) => { shift.current = event.shiftKey; }}
    onKeyDown={(event) => { shift.current = event.shiftKey; }}
    onChange={() => { onToggle(shift.current); shift.current = false; }} />;
}

type SavedPart = { partNumber: number; url: string; name: string };

function saveFile(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  link.click();
}

export function formatTimeLeft(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "less than a minute left";
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `about ${hours} h${rest ? ` ${rest} min` : ""} left`;
}

export function describeProgress(progress: DownloadProgress, fileTotal: number, filesDone: number): string {
  if (progress.completed === progress.total) return `Part ${progress.partNumber} · Creating ZIP…`;
  return `Part ${progress.partNumber} · ${filesDone} of ${fileTotal} files · ${formatTimeLeft(progress.etaMs)}`;
}

export function CourseDownloads({ course, origin }: { course: Course; origin: string }) {
  const [nodes, setNodes] = useState<ContentNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const anchor = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<DownloadResult | null>(null);
  const [savedParts, setSavedParts] = useState<SavedPart[]>([]);
  const partUrls = useRef<string[]>([]);
  const items = useMemo(() => downloadItems(nodes, origin), [nodes, origin]);
  const selectable = items.filter((item) => item.kind !== "unavailable");
  const visible = items.filter((item) => `${item.title} ${item.folders.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()));
  const visibleIds = visible.filter((item) => item.kind !== "unavailable").map((item) => item.id);
  const selectedCount = selectable.filter((item) => selected.has(item.id)).length;

  useEffect(() => {
    let active = true;
    mounted.current = true;
    setLoading(true); setLoadError(""); setNodes([]); setSelected(new Set()); anchor.current = null;
    void loadDownloadContent(course.id).then((content) => {
      if (active) setNodes(content);
    }).catch((reason: unknown) => {
      if (active) setLoadError(reason instanceof Error ? reason.message : "Could not load course content.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; mounted.current = false; controller.current?.abort(); };
  }, [course.id, reload]);

  const releaseParts = () => {
    partUrls.current.forEach((url) => URL.revokeObjectURL(url));
    partUrls.current = [];
  };
  useEffect(() => releaseParts, []);

  const toggleGroup = (ids: string[]) => {
    const all = ids.every((id) => selected.has(id));
    setSelected((current) => {
      const next = new Set(current);
      ids.forEach((id) => all ? next.delete(id) : next.add(id));
      return next;
    });
    anchor.current = null;
  };
  const startDownload = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    const abort = new AbortController();
    controller.current = abort;
    const chosen = selectable.filter((item) => selected.has(item.id));
    const fileTotal = chosen.filter((item) => item.kind === "file").length;
    let filesDone = 0;
    releaseParts();
    setSavedParts([]);
    setBusy(true); setError(""); setResult(null); setProgress(0);
    setStatus("Preparing download…");
    try {
      const archive = await buildCourseDownload(chosen, {
        signal: abort.signal,
        onProgress: (update) => {
          filesDone = chosen.slice(0, update.completed).filter((item) => item.kind === "file").length;
          setProgress(update.completed / update.total);
          setStatus(describeProgress(update, fileTotal, filesDone));
        },
        onPart: (part) => {
          // Save each part as soon as it's ready so students get files while
          // the rest is still downloading.
          const url = URL.createObjectURL(part.blob);
          const name = downloadPartName(shortCourseLabel(course), part);
          partUrls.current.push(url);
          if (mounted.current) setSavedParts((current) => [...current, { partNumber: part.partNumber, url, name }]);
          saveFile(url, name);
        },
      });
      if (abort.signal.aborted) return;
      setResult(archive);
      setStatus([
        `${archive.parts > 1 ? `${archive.parts} ZIPs` : "ZIP"} ready`,
        `${archive.saved} ${archive.saved === 1 ? "item" : "items"}`,
        ...(archive.links ? [`${archive.links} ${archive.links === 1 ? "shortcut" : "shortcuts"}`] : []),
      ].join(" · "));
    } catch (reason) {
      if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not create the download.");
    } finally {
      busyRef.current = false;
      if (mounted.current) {
        setBusy(false);
        if (abort.signal.aborted) setStatus(partUrls.current.length ? "Download canceled. Parts already saved are kept." : "Download canceled.");
      }
    }
  };

  const renderNodes = (tree: ContentNode[]): React.ReactNode => tree.map((node) => {
    const nodeItems = node.type === "module" ? downloadItems(node.children ?? [], origin) : items.filter((item) => item.id === node.id);
    const shownIds = new Set(visible.map((item) => item.id));
    if (!nodeItems.some((item) => shownIds.has(item.id))) return null;
    const ids = nodeItems.filter((item) => item.kind !== "unavailable").map((item) => item.id);
    const count = ids.filter((id) => selected.has(id)).length;
    if (node.type === "module") return <li key={node.id}>
      <div className={`download-row download-module${count > 0 && count === ids.length ? " is-selected" : ""}`}>
        <SelectionBox label={`Select module ${node.title}`} disabled={busy || !ids.length} checked={ids.length > 0 && count === ids.length} mixed={count > 0 && count < ids.length} onToggle={() => toggleGroup(ids)} />
        <Folder size={16} aria-hidden="true" /><span className="download-name">{node.title}</span>
        <small className="download-count" aria-label={`${count} of ${ids.length} selected`}>{count}/{ids.length}</small>
      </div>
      <ul>{renderNodes(node.children ?? [])}</ul>
    </li>;
    const item = nodeItems[0] as DownloadItem;
    return <li key={node.id}><div className={`download-row${selected.has(node.id) ? " is-selected" : ""}${item.kind === "unavailable" ? " is-unavailable" : ""}`}>
      <SelectionBox label={`Select ${node.title}`} checked={selected.has(node.id)} disabled={busy || item.kind === "unavailable"} onToggle={(shift) => {
        setSelected((current) => selectDownloadRange(visibleIds, current, anchor.current, node.id, shift));
        if (!shift || !anchor.current) anchor.current = node.id;
      }} />
      {item.kind === "file" ? <FileText size={15} aria-hidden="true" /> : <LinkIcon size={15} aria-hidden="true" />}
      <span className="download-name">{node.title}</span>
      {item.kind !== "file" && <small className="download-kind">{item.kind === "link" ? "Shortcut" : "Unavailable"}</small>}
      {item.url && <a className="download-open" href={item.url} target="_blank" rel="noreferrer" aria-label={`Open ${node.title}`} title="Open in Brightspace"><ExternalLink size={14} aria-hidden="true" /></a>}
    </div></li>;
  });

  return <CourseDownloadsFrame course={course}>
    {loading ? <DownloadContentSkeleton /> : loadError ? <div className="download-placeholder" role="alert"><p>{loadError}</p><button className="pill-button" onClick={() => setReload((value) => value + 1)}>Try again</button></div> : <>
      <div className="download-toolbar">
        <label className="download-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" aria-label="Search download content" placeholder="Search files and modules" value={query} onChange={(event) => { setQuery(event.target.value); anchor.current = null; }} />
        </label>
        <button className="download-text-button" disabled={busy || !selectable.length} onClick={() => { setSelected(new Set(selectable.map((item) => item.id))); anchor.current = null; }}>Select all</button>
        <button className="download-text-button" disabled={busy || !selectedCount} onClick={() => { setSelected(new Set()); anchor.current = null; }}>Clear</button>
      </div>
      {query && <p className="download-match">{visible.length} {visible.length === 1 ? "match" : "matches"} · a module's box selects all of it</p>}
      {!items.length ? <p className="download-placeholder">No published course content is available to download.</p> : !visible.length ? <p className="download-placeholder">No content matches your search.</p> : <ul className="download-tree">{renderNodes(nodes)}</ul>}
      <div className="download-footer">
        <span className="download-selection">{selectedCount} of {selectable.length} selected</span>
        <div className="download-actions">
          {savedParts.map((part) => <a key={part.url} className="download-text-button" href={part.url} download={part.name}>
            {savedParts.length === 1 && !busy ? "Save ZIP again" : `Save part ${part.partNumber} again`}
          </a>)}
          {busy && <button className="pill-button" onClick={() => { controller.current?.abort(); setStatus("Canceling download…"); }}>Cancel</button>}
          <button className="pill-button download-primary" disabled={busy || !selectedCount} onClick={() => void startDownload()}><Download size={15} aria-hidden="true" /> Download ({selectedCount})</button>
        </div>
      </div>
    </>}
    {busy && <progress aria-label="Download progress" value={progress} max={1} />}
    {status && <p className="download-status" role="status">{status}</p>}
    {busy && <p className="download-hint">Keep this page open. If Chrome asks, allow multiple downloads.</p>}
    {error && <p className="download-error" role="alert">{error}</p>}
    {result && result.failures.length > 0 && <div className="download-failures" role="alert">
      <strong>{result.failures.length} {result.failures.length === 1 ? "item" : "items"} could not be saved. Everything else is in the {result.parts > 1 ? "ZIPs" : "ZIP"}.</strong>
      <ul>{result.failures.map((failure) => <li key={failure.id}>{failure.title}: {failure.reason}</li>)}</ul>
      <button className="pill-button" disabled={busy} onClick={() => { setSelected(new Set(result.failures.map((failure) => failure.id))); anchor.current = null; }}>Select failed items to retry</button>
    </div>}
  </CourseDownloadsFrame>;
}
