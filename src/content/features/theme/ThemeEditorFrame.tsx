import type { CSSProperties, ReactNode } from "react";

// Shared by the module-loading shell and the loaded editor. Inline geometry
// keeps the dock in place even before its optional stylesheet has arrived.
const frameStyle: CSSProperties = {
  position: "fixed", top: 12, right: 12, bottom: 12, display: "flex", flexDirection: "column",
  width: 380, maxWidth: "calc(100vw - 24px)", borderRadius: "var(--radius, 18px)",
  background: "var(--courseview-background-primary, #efe9e0)",
  boxShadow: "var(--courseview-shadow-lg, 0 8px 28px #0003), 0 0 0 1px var(--courseview-border-default, #ddd5c8)",
  color: "var(--courseview-text-primary, #211d19)",
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  fontSize: 15, lineHeight: 1.5, pointerEvents: "auto", overflow: "hidden",
};
const buttonStyle: CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 4, padding: "0.4rem 0.85rem",
  border: "1px solid var(--courseview-border-default, #ddd5c8)", borderRadius: 999,
  color: "inherit", font: "inherit", fontSize: "0.78rem", fontWeight: 700, cursor: "pointer",
};

export function ThemeEditorFrame({ children, onDone, onCancel }: {
  children: ReactNode; onDone: () => void; onCancel?: () => void;
}) {
  return <aside className="cp-editor" role="dialog" aria-label="CourseView theme editor" style={frameStyle}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault(); event.stopPropagation(); onDone();
      }
    }}>
    <header className="cp-editor-head" style={{
      display: "flex", alignItems: "center", gap: 8, padding: "10px 12px",
      borderBottom: "1px solid var(--courseview-border-default, #ddd5c8)",
    }}>
      <h2 style={{ flex: "1 1 auto", margin: 0, fontSize: "0.95rem", fontWeight: 650 }}>Customize</h2>
      {onCancel && <button type="button" className="sp-pill-btn" style={buttonStyle} onClick={onCancel}>Cancel</button>}
      <button type="button" className="sp-pill-btn" style={buttonStyle} onClick={onDone}>Done</button>
    </header>
    <div className="cp-editor-body" style={{ flex: "1 1 auto", minHeight: 0, padding: 8, overflowY: "auto", overscrollBehavior: "contain" }}>
      {children}
    </div>
    <footer className="cp-editor-foot" style={{
      padding: "8px 12px", borderTop: "1px solid var(--courseview-border-default, #ddd5c8)",
      color: "var(--courseview-text-muted, #5f584f)", fontSize: "0.76rem",
    }}>
      Changes show on this page as you make them. Cancel puts back the look you had.
    </footer>
  </aside>;
}
