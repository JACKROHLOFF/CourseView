import type { CSSProperties } from "react";

/** Small, self-styled placeholders also work before an optional tool's CSS arrives. */
export function SkeletonBlock({ width = "100%", height = 12, style }: {
  width?: CSSProperties["width"]; height?: CSSProperties["height"]; style?: CSSProperties;
}) {
  return <span className="cp-loading-block" aria-hidden="true" style={{
    display: "block", flexShrink: 0, width, height, borderRadius: 6,
    backgroundColor: "color-mix(in srgb, var(--courseview-text-primary, #211d19) 9%, transparent)",
    backgroundImage: "linear-gradient(100deg, transparent 20%, color-mix(in srgb, var(--courseview-background-surface, #fff) 65%, transparent) 50%, transparent 80%)",
    backgroundSize: "220% 100%", ...style,
  }} />;
}

export function SkeletonStyles() {
  return <style>{`
    @keyframes cp-loading-shimmer { to { background-position: -220% 0; } }
    .cp-loading-block { animation: cp-loading-shimmer 1.4s ease-in-out infinite; }
    @media (prefers-reduced-motion: reduce) { .cp-loading-block { animation: none; } }
  `}</style>;
}
