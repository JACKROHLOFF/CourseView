import { SkeletonBlock, SkeletonStyles } from "@/content/features/shared/LoadingSkeleton";

/** Matches the four section headers; the editor starts with Appearance expanded. */
export function SettingsSkeleton({ compact = false }: { compact?: boolean }) {
  return <div className={compact ? "sp-root sp-compact" : "sp-root"}
    role="status" aria-busy="true" aria-label="Loading settings"
    style={{ display: "flex", flexDirection: "column", gap: compact ? 4 : 8 }}>
    <SkeletonStyles />
    {["68%", "46%", "58%", "50%"].map((width, index) => <div key={index}
      className="sp-accordion" aria-hidden="true" style={{ overflow: "hidden", borderRadius: 16 }}>
      <div className="sp-accordion-header" style={{
        display: "flex", alignItems: "center", gap: compact ? 8 : 12, boxSizing: "border-box",
        minHeight: compact ? 36 : 52, padding: compact ? "0.4rem 0.6rem" : "0.75rem 1rem",
      }}>
        <SkeletonBlock width={compact ? 12 : 16} height={compact ? 12 : 16} />
        <SkeletonBlock width={width} height={compact ? 12 : 14} />
      </div>
      {!compact && index === 0 && <div className="sp-accordion-body" style={{
        display: "flex", flexDirection: "column", gap: 12, padding: "8px 16px 16px",
      }}>
        <SkeletonBlock height={100} style={{ borderRadius: 12 }} />
        {Array.from({ length: 5 }, (_, row) => <div key={row} style={{
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 40,
        }}>
          <SkeletonBlock width={`${32 + row % 2 * 12}%`} />
          <SkeletonBlock width="42%" height={30} />
        </div>)}
      </div>}
    </div>)}
  </div>;
}
