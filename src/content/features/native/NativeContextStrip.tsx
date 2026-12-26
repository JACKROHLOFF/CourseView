import clsx from "clsx";
import { EyeOff, House } from "lucide-react";
import { useEffect, useRef, useState } from "react";
// @courseview-main:start
import { Suspense } from "react";
import { lazyModule, LazyModuleBoundary } from "../shared/LazyModuleBoundary";
import { usePresence } from "../shared/presence";
import { CourseDownloadsSkeleton } from "@/content/CourseDownloadsSkeleton";
const loadCourseDownloads = () => import("@/content/CourseDownloads");
const CourseDownloads = lazyModule(() => loadCourseDownloads().then(module => ({ default: module.CourseDownloads })));
// @courseview-main:end
import { intentProps } from "@/content/navigationIntent";
import { countTodoItems } from "@/lib/brightspace/todoItems";
import {
  type BrightspaceRoute,
  courseDiscussionsHref,
} from "@/lib/brightspaceRoutes";
import type { ExtensionSettings } from "@/lib/config";
import type { CoursePreferences } from "@/lib/storage";
import type { CourseSnapshot } from "@/lib/types";
import { courseGradeDisplay } from "../grades/gradeFormatting";
import { absoluteUrl } from "../shared/urls";
import { NativeRefreshButton } from "./NativeRefreshButton";
import { CourseSwitcher } from "./CourseSwitcher";
import { SegmentedNav } from "./SegmentedNav";
import { useGlassLight, useRefraction } from "@/content/liquidGlass";

export function NativeContextStrip({
  initialLoading = false,
  loading,
  origin,
  preferences,
  reload,
  route,
  snapshots,
  snapshot,
  modules,
  setCourseHidden,
}: {
  initialLoading?: boolean;
  loading: boolean;
  origin: string;
  preferences: CoursePreferences;
  reload: () => Promise<void>;
  route: BrightspaceRoute;
  snapshots: CourseSnapshot[];
  snapshot: CourseSnapshot;
  modules: ExtensionSettings["modules"];
  setCourseHidden: (courseId: string, hidden: boolean) => void;
  setAssignmentHidden: (courseId: string, assignmentId: string, hidden: boolean) => void;
  setContentHidden: (courseId: string, contentId: string, hidden: boolean) => void;
}) {
// @courseview-main:start
  const [downloadsOpen, setDownloadsOpen] = useState(() => window.location.hash === "#courseview-downloads");
  // The dashboard's Downloads link can land here with the page already open.
  useEffect(() => {
    const onHash = () => {
      setDownloadsOpen(window.location.hash === "#courseview-downloads");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const downloadsRef = useRef<HTMLDivElement>(null);
  const downloads = usePresence(!initialLoading && downloadsOpen && modules.content, downloadsRef);
// @courseview-main:end
  const homeRef = useRefraction<HTMLAnchorElement>(10);
  const hideRef = useRefraction<HTMLButtonElement>(10);
  const lightRef = useGlassLight<HTMLDivElement>();
  const todoCount = countTodoItems(snapshot.assignments, snapshot.quizzes);
  const gradesEnabled = modules.grades;
  const todoEnabled = modules.todo;
  const assignmentsEnabled = modules.assignments;
  const contentEnabled = modules.content;
  const customizationEnabled = modules.courseCustomization;
  const grade = courseGradeDisplay(snapshot.gradeSummary);

  const sawLoadingRef = useRef(initialLoading);
  if (initialLoading) sawLoadingRef.current = true;
  const revealing = !initialLoading && sawLoadingRef.current;

  return (
    <div className="native-context-shell" role={initialLoading ? "status" : undefined}
      aria-label={initialLoading ? "Loading course panel" : undefined} aria-busy={initialLoading || undefined}>
      <div ref={lightRef} className={clsx("native-context-strip cp-glass-light", initialLoading && "is-initial-loading", revealing && "is-revealing")} inert={initialLoading || undefined}>
        <div className="native-context-course-nav native-context-course-nav-left">
          <a
            ref={homeRef}
            className="native-icon-button cp-refract"
            href={`${origin}/d2l/home`}
            {...intentProps(`${origin}/d2l/home`)}
            aria-label="Go to Brightspace home"
            title="Brightspace home"
          >
            <House size={14} />
          </a>
        </div>
        <div className="native-context-main">
          <CourseSwitcher origin={origin} route={route} snapshots={snapshots} snapshot={snapshot} preferences={preferences} />
        </div>
        {(gradesEnabled || todoEnabled) && (
          <div className={clsx("native-context-metrics", gradesEnabled && todoEnabled && "has-both-metrics")}>
            {gradesEnabled && (
              <span className="native-context-metric native-context-grade" title={grade.title}>
                <strong className="native-context-metric-value">{grade.text}</strong>{" "}
                <span className="native-context-metric-label">Grade</span>
              </span>
            )}
            {todoEnabled && (
              <span className="native-context-metric native-context-todo">
                <strong className="native-context-metric-value">{todoCount}</strong>{" "}
                <span className="native-context-metric-label">To Do</span>
              </span>
            )}
          </div>
        )}
        <nav className="native-context-actions" aria-label="Course shortcuts">
          <SegmentedNav
            label="Course pages"
            segments={[
              {
                key: "home",
                label: "Overview",
                href: absoluteUrl(origin, snapshot.course.homeUrl),
                active: route.pageKind === "home",
              },
              ...(gradesEnabled
                ? [{
                    key: "grades",
                    label: "Grades",
                    href: `${origin}/d2l/lms/grades/my_grades/main.d2l?ou=${snapshot.course.id}`,
                    active: route.pageKind === "grades",
                  }]
                : []),
              ...(assignmentsEnabled
                ? [{
                    key: "assignments",
                    label: "Assign",
                    ariaLabel: "Assignments",
                    href: `${origin}/d2l/lms/dropbox/user/folders_list.d2l?ou=${snapshot.course.id}`,
                    active: route.pageKind === "assignments",
                  }]
                : []),
              ...(contentEnabled
                ? [{
                    key: "content",
                    label: "Content",
                    href: `${origin}/d2l/le/content/${snapshot.course.id}/Home`,
                    active: route.pageKind === "content",
                  }]
                : []),
              {
                key: "discussions",
                label: "Discuss",
                ariaLabel: "Discussions",
                href: courseDiscussionsHref(origin, snapshot.course.id),
                active: route.pageKind === "discussions",
              },
            ]}
          />
          <div className="cp-toggle-group">
          {/* @courseview-main:start */}
          {contentEnabled && (
            <button type="button" className={clsx(downloadsOpen && "is-active")} aria-expanded={downloadsOpen}
              // Start fetching the panel's code while the pointer is on its way.
              onPointerEnter={() => void loadCourseDownloads().catch(() => undefined)}
              onFocus={() => void loadCourseDownloads().catch(() => undefined)}
              onClick={() => {
                if (downloadsOpen && window.location.hash === "#courseview-downloads") {
                  // Clearing the consumed hash lets the same shortcut open it again.
                  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
                }
                setDownloadsOpen((open) => !open);
              }}>Downloads</button>
          )}
          {/* @courseview-main:end */}
          </div>
        </nav>
        {customizationEnabled && (
          <button
            ref={hideRef}
            className="native-icon-button cp-refract"
            type="button"
            aria-label="Hide course"
            title="Hide course"
            onClick={() => setCourseHidden(snapshot.course.id, true)}
          >
            <EyeOff size={15} />
          </button>
        )}
        <NativeRefreshButton loading={loading} reload={reload} />
      </div>

      {/* @courseview-main:start */}
      {downloads.present && <div ref={downloadsRef} className="course-downloads-presence" data-presence={downloads.state} inert={downloads.state === "closing" || undefined}>
        <LazyModuleBoundary onClose={() => setDownloadsOpen(false)}><Suspense fallback={<CourseDownloadsSkeleton course={snapshot.course} />}><CourseDownloads key={snapshot.course.id} course={snapshot.course} origin={origin} /></Suspense></LazyModuleBoundary>
      </div>}
      {/* @courseview-main:end */}

    </div>
  );
}
