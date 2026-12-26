// @courseview-main:start
import { useId, type ReactNode } from "react";
import { Download } from "lucide-react";
import { cleanCourseTitle } from "@/lib/courseLabels";
import type { Course } from "@/lib/types";
import { Disclosure } from "./features/shared/ui";
import { SkeletonBlock, SkeletonStyles } from "./features/shared/LoadingSkeleton";

/** Shared shell keeps module loading and content loading in the same panel. */
export function CourseDownloadsFrame({ course, children }: { course: Course; children: ReactNode }) {
  const headingId = useId();
  return <section className="course-downloads native-widget" aria-labelledby={headingId}>
    <header className="download-head">
      <span className="download-head-icon" aria-hidden="true"><Download size={18} /></span>
      <div className="download-head-text">
        <h2 id={headingId}>Downloads</h2>
        <p className="download-course" title={course.name}>{cleanCourseTitle(course.name)}</p>
      </div>
    </header>
    <p className="download-lede">Pick files or whole modules. Shift-click to select a range.</p>
    {children}
    <Disclosure className="download-details" title="How downloads work">
      <ul>
        <li>Each module becomes a folder in a ZIP. Big classes are split into parts of about 250 MB, saved as each one finishes.</li>
        <li>Links and online activities are saved as shortcuts. Web pages may still need the internet for embedded media.</li>
        <li>Everything published to you is listed, even items you hid in CourseView.</li>
        <li>Chrome may ask once to allow multiple downloads. Allow it to get every part.</li>
      </ul>
    </Disclosure>
  </section>;
}

export function DownloadContentSkeleton() {
  return <div role="status" aria-busy="true" aria-label="Loading class content"
    style={{ display: "flex", flexDirection: "column", gap: "var(--cp-space-3, 12px)" }}>
    <SkeletonStyles />
    <div className="download-toolbar" aria-hidden="true">
      <div className="download-search" style={{ height: 38, boxSizing: "border-box" }}><SkeletonBlock width="65%" /></div>
      <span className="download-text-button"><SkeletonBlock width={50} /></span>
      <span className="download-text-button"><SkeletonBlock width={32} /></span>
    </div>
    <ul className="download-tree" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => <li key={index}>
        <div className="download-row" style={index ? { minHeight: 36 } : undefined}>
          <SkeletonBlock width={16} height={16} style={{ borderRadius: 3 }} />
          <SkeletonBlock width={15} height={15} />
          <SkeletonBlock width={`${64 - index % 3 * 12}%`} style={{ flexShrink: 1 }} />
        </div>
      </li>)}
    </ul>
    <div className="download-footer" aria-hidden="true">
      <SkeletonBlock width={110} />
      <SkeletonBlock width={128} height={36} style={{ borderRadius: 999 }} />
    </div>
  </div>;
}

export function CourseDownloadsSkeleton({ course }: { course: Course }) {
  return <CourseDownloadsFrame course={course}><DownloadContentSkeleton /></CourseDownloadsFrame>;
}
// @courseview-main:end
