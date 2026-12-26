import clsx from "clsx";
import { AlertCircle, Minus, Plus } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { SyncNotice } from "@/lib/hooks/useBrightspaceData";
import { usePresence } from "./presence";
import { absoluteUrl } from "./urls";

export function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="metric">
      <span className="metric-value">{value}</span>
      <span className="metric-label">{label}</span>
      {detail && <span className="row-sub">{detail}</span>}
    </div>
  );
}

export function Section({
  id,
  title,
  icon,
  count,
  defaultOpen,
  actions,
  children,
}: {
  id: string;
  title: string;
  icon: React.ReactNode;
  count: number;
  defaultOpen?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const instanceId = useId();
  const contentId = `${id}-${instanceId}`;

  return (
    <section className={clsx("sheet", open && "is-open")}>
      <button type="button" className="sheet-head" aria-label={`${title} (${count})`} aria-expanded={open} aria-controls={contentId} onClick={() => setOpen((v) => !v)}>
        <DisclosureMark open={open} />
        <span className="sheet-icon">{icon}</span>
        <span className="sheet-title">{title}</span>
        {actions && <span className="sheet-actions">{actions}</span>}
        <span className="sheet-count">{count}</span>
      </button>
      <div id={contentId} hidden={!open} className={open ? "sheet-body" : undefined}>{open && children}</div>
    </section>
  );
}

export function DisclosureMark({ open }: { open: boolean }) {
  return <span className="cp-disclosure-mark" aria-hidden="true">{open ? <Minus size={13} /> : <Plus size={13} />}</span>;
}

/** A labelled button in place of the browser's small disclosure triangle. */
export function Disclosure({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return (
    <div className={clsx("cp-disclosure", className, open && "is-open")}>
      <button type="button" className="cp-disclosure-toggle" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen((current) => !current)}>
        <span>{title}</span><DisclosureMark open={open} />
      </button>
      <div id={contentId} className="cp-disclosure-content" aria-hidden={!open} inert={!open}>{children}</div>
    </div>
  );
}

export function HiddenItemPanel({
  title,
  items,
  origin,
  onRestore,
}: {
  title: string;
  items: { id: string; title: string; url: string }[];
  origin: string;
  onRestore: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const { present, state } = usePresence(open && items.length > 0, list);

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="hidden-panel compact-hidden-panel">
      <button
        className="hidden-panel-head hidden-panel-toggle"
        type="button"
        onClick={() => setOpen((current) => !current)}
      >
        <span>{title}</span>
        <span className="native-count">{items.length}</span>
      </button>
      {present && (
        <ul ref={list} className="hidden-list" data-presence={state} inert={state === "closing" || undefined}>
          {items.map((item) => (
            <li key={item.id}>
              <a href={absoluteUrl(origin, item.url)} target="_blank" rel="noreferrer">
                {item.title}
              </a>
              <button className="text-button" type="button" onClick={() => onRestore(item.id)}>
                Unhide
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Banner({
  children,
  tone = "info",
  onRetry,
}: {
  children: React.ReactNode;
  tone?: "info" | "warn";
  onRetry?: () => void;
}) {
  return (
    <div className={clsx("banner", tone)}>
      <AlertCircle size={14} />
      <span>{children}</span>
      {onRetry && (
        <button className="pill-button tight" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

/** One banner for problems that affect the whole sync, not per-section errors. */
export function SyncNoticeBanner({ notice }: { notice: SyncNotice }) {
  if (notice.kind === "session-expired") {
    return (
      <div className="banner warn" role="alert">
        <AlertCircle size={14} />
        <span>Session expired — sign in to Brightspace again. CourseView is showing your last synced data.</span>
        <button className="pill-button tight" onClick={() => window.location.reload()}>
          Sign in
        </button>
      </div>
    );
  }
  const time = new Date(notice.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <div className="banner info" role="status">
      <AlertCircle size={14} />
      <span>Brightspace asked us to slow down — next sync {time}.</span>
    </div>
  );
}

/* ─── Loading skeletons and empty states ────────────────────────────── */

export function SkeletonRows({ count = 4, label }: { count?: number; label: string }) {
  return (
    <ul className="cp-skeleton-list" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="cp-skeleton-row" aria-hidden="true">
          <span className="cp-skeleton is-title" style={{ maxWidth: `${62 - (index % 3) * 12}%` }} />
          <span className="cp-skeleton is-meta" />
          <span className="cp-skeleton is-pill" />
        </li>
      ))}
    </ul>
  );
}

export function SkeletonCards({ count = 4, label }: { count?: number; label: string }) {
  return (
    <div className="cp-skeleton-cards" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="cp-skeleton-card" aria-hidden="true">
          <span className="cp-skeleton is-thumbnail" />
          <span className="cp-skeleton-card-text">
            <span className="cp-skeleton is-title" />
            <span className="cp-skeleton is-meta" />
          </span>
          <span className="cp-skeleton is-pill" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonStrip() {
  return (
    <div className="cp-skeleton-strip" aria-hidden="true">
      <span className="cp-skeleton is-orb" />
      <span className="cp-skeleton is-picker" />
      <span className="cp-skeleton is-tabs" />
      <span className="cp-skeleton is-orb" />
      <span className="cp-skeleton is-orb" />
    </div>
  );
}

export function EmptyState({
  icon,
  children,
  tone = "done",
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  /** "done" reads as good news (green icon); "neutral" is just information. */
  tone?: "done" | "neutral";
}) {
  return (
    <p className={clsx("cp-empty-state", tone === "neutral" && "is-neutral")} role="status">
      {icon}
      <span>{children}</span>
    </p>
  );
}

/** A short notice over the page with one OK button. */
export function SimpleNoticeModal({
  open,
  titleId,
  body,
  onDismiss,
}: {
  open: boolean;
  titleId: string;
  body: string;
  onDismiss: () => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const { present, state } = usePresence(open, overlay);
  if (!present) {
    return null;
  }

  return (
    <div
      ref={overlay}
      className="cp-notice-overlay"
      data-presence={state}
      inert={state === "closing" || undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onDismiss();
        }
      }}
    >
      <section className="cp-notice" onClick={(event) => event.stopPropagation()}>
        <h2 id={titleId}>{body}</h2>
        <div className="cp-notice-actions">
          <button className="pill-button" type="button" onClick={onDismiss}>
            OK
          </button>
        </div>
      </section>
    </div>
  );
}
