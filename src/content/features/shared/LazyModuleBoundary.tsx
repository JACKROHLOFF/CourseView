import { Component, lazy, type ComponentType, type CSSProperties, type ReactNode } from "react";

/** Keep ordinary fetch failures and programming errors out of update recovery. */
export function isModuleLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "TypeError" && /^(?:Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed)(?::|\.|$)/i.test(error.message)) return true;
  if (error.name === "ChunkLoadError" && /Loading (?:CSS )?chunk .+ failed/i.test(error.message)) return true;
  return /^Unable to preload CSS for\s+\S+/i.test(error.message);
}

class ModuleLoadFailure extends Error {
  constructor(cause: unknown) {
    super("CourseView could not load this module.", { cause });
    this.name = "ModuleLoadFailure";
  }
}

/** Tag only loader rejections; a render error with similar wording stays an error. */
export function lazyModule<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((error: unknown) => {
    if (isModuleLoadError(error)) throw new ModuleLoadFailure(error);
    throw error;
  }));
}

type Props = {
  children: ReactNode;
  variant?: "inline" | "editor";
  onClose?: () => void;
  onRefresh?: () => void;
};

const noticeStyle: CSSProperties = {
  boxSizing: "border-box", padding: 14, borderRadius: 12,
  border: "1px solid var(--courseview-border-strong, #b9b9b9)",
  background: "var(--courseview-background-elevated, #fff)",
  color: "var(--courseview-text-primary, #211d19)",
  font: '14px/1.5 Lato, "Lucida Sans Unicode", Arial, sans-serif',
  pointerEvents: "auto", overflowWrap: "anywhere",
};
const buttonStyle: CSSProperties = {
  padding: "6px 10px", borderRadius: 8, cursor: "pointer", font: "inherit",
  border: "1px solid var(--courseview-border-strong, #b9b9b9)",
  background: "var(--courseview-background-surface, #fff)", color: "inherit",
};

/** A missing extension chunk recovers locally without discarding Brightspace work. */
export class LazyModuleBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    if (!(error instanceof ModuleLoadFailure)) throw error;
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { variant = "inline", onClose, onRefresh } = this.props;
    return (
      <section role="alert" aria-label="CourseView tool unavailable" style={{
        ...noticeStyle,
        ...(variant === "editor" ? {
          position: "fixed", top: 16, right: 16, width: 340, maxWidth: "calc(100vw - 32px)",
          boxShadow: "0 8px 28px #0003",
        } : {}),
      }} onKeyDown={(event) => {
        if (event.key === "Escape" && onClose) { event.preventDefault(); event.stopPropagation(); onClose(); }
      }}>
        <p style={{ margin: "0 0 10px" }}>CourseView couldn’t load this tool. Refresh this page when you’re ready.</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" autoFocus={variant === "editor"} style={buttonStyle} onClick={() => {
            if (onRefresh) onRefresh(); else window.location.reload();
          }}>Refresh page</button>
          {onClose && <button type="button" style={buttonStyle} onClick={onClose}>Close</button>}
        </div>
      </section>
    );
  }
}
