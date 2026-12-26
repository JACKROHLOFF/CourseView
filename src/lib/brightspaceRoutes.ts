/**
 * Route parsing and course-shortcut URLs for the native Brightspace strip.
 *
 * These are navigation links into Brightspace's own pages. CourseView never
 * renders or posts discussions itself.
 */

export type BrightspacePageKind =
  | "home"
  | "grades"
  | "assignments"
  | "content"
  | "discussions"
  | "other";

export type BrightspaceRoute = {
  courseId: string | null;
  pageKind: BrightspacePageKind;
};

export function parseBrightspaceRoute(href: string): BrightspaceRoute {
  const url = new URL(href);
  const pathname = url.pathname.toLowerCase();
  const homeMatch = pathname.match(/\/d2l\/home\/(\d+)/);
  const contentMatch = pathname.match(/\/d2l\/le\/content\/(\d+)/);
  const calendarMatch = pathname.match(/\/d2l\/le\/calendar\/(\d+)/);
  const progressMatch = pathname.match(/\/d2l\/le\/userprogress\/\d+\/(\d+)(?:\/|$)/);
  const discussionsMatch = pathname.match(/\/d2l\/le\/(?:\d+(?:\.\d+)*\/)?(\d+)\/discussions/);
  const courseId =
    url.searchParams.get("ou") ??
    homeMatch?.[1] ??
    contentMatch?.[1] ??
    calendarMatch?.[1] ??
    progressMatch?.[1] ??
    discussionsMatch?.[1] ??
    null;

  let pageKind: BrightspacePageKind = "other";
  if (pathname.includes("/d2l/home")) {
    pageKind = "home";
  } else if (pathname.includes("/grades/")) {
    pageKind = "grades";
  } else if (pathname.includes("/dropbox/")) {
    pageKind = "assignments";
  } else if (pathname.includes("/content/")) {
    pageKind = "content";
  } else if (pathname.includes("/discussions")) {
    pageKind = "discussions";
  }

  return { courseId, pageKind };
}

export function nativeRouteLabel(pageKind: BrightspacePageKind): string {
  switch (pageKind) {
    case "grades":
      return "Grades";
    case "assignments":
      return "Assignments";
    case "content":
      return "Content";
    case "discussions":
      return "Discussions";
    case "home":
      return "Course overview";
    default:
      return "Course";
  }
}

export function courseDiscussionsHref(origin: string, courseId: string): string {
  return `${origin}/d2l/le/${courseId}/discussions/List`;
}

export function nativeRouteCourseHref(
  origin: string,
  pageKind: BrightspacePageKind,
  courseId: string,
): string {
  switch (pageKind) {
    case "grades":
      return `${origin}/d2l/lms/grades/my_grades/main.d2l?ou=${courseId}`;
    case "assignments":
      return `${origin}/d2l/lms/dropbox/user/folders_list.d2l?ou=${courseId}`;
    case "content":
      return `${origin}/d2l/le/content/${courseId}/Home`;
    case "discussions":
      return courseDiscussionsHref(origin, courseId);
    default:
      return `${origin}/d2l/home/${courseId}`;
  }
}

/** The read-only Brightspace hub pages CourseView may load ahead of a click. */
export type PreloadPage =
  | "home"
  | "course"
  | "grades"
  | "assignments"
  | "content"
  | "discussions"
  | "calendar"
  | "news"
  | "quizzes"
  | "groups";
export type PreloadTarget = { page: PreloadPage; courseId: string | null; url: string };

const ID = "(\\d+)";
const PRELOADABLE: Array<{
  page: PreloadPage;
  path: RegExp;
  ou?: true;
  optionalParams?: Readonly<Record<string, string>>;
}> = [
  { page: "home", path: /^\/d2l\/home\/?$/ },
  // Brightspace's top-left logo links here and redirects 302 -> /d2l/home.
  { page: "home", path: /^\/d2l\/lp\/ouhome\/defaulthome\.d2l$/ },
  { page: "course", path: new RegExp(`^/d2l/home/${ID}/?$`) },
  { page: "grades", path: /^\/d2l\/lms\/grades\/my_grades\/main\.d2l$/, ou: true },
  // Brightspace's navbar Grades link redirects 302 -> my_grades/main.d2l?ou=<id>.
  { page: "grades", path: /^\/d2l\/lms\/grades\/index\.d2l$/, ou: true },
  // Brightspace's live Assignments list URL includes `isprv=0`.
  { page: "assignments", path: /^\/d2l\/lms\/dropbox\/user\/folders_list\.d2l$/, ou: true, optionalParams: { isprv: "0" } },
  // Brightspace's navbar Assignments link redirects 302 -> folders_list.d2l?ou=<id>&isprv=0.
  { page: "assignments", path: /^\/d2l\/lms\/dropbox\/dropbox\.d2l$/, ou: true },
  { page: "content", path: new RegExp(`^/d2l/le/content/${ID}/home/?$`) },
  { page: "discussions", path: new RegExp(`^/d2l/le/(?:\\d+(?:\\.\\d+)*/)?${ID}/discussions/list/?$`) },
  { page: "calendar", path: new RegExp(`^/d2l/le/calendar/${ID}/?$`) },
  { page: "news", path: /^\/d2l\/lms\/news\/main\.d2l$/, ou: true },
  // Read-only Quizzes list hub page only (never quiz_summary or quiz attempts).
  { page: "quizzes", path: /^\/d2l\/lms\/quizzing\/user\/quizzes_list\.d2l$/, ou: true },
  { page: "quizzes", path: /^\/d2l\/lms\/quizzing\/quizzing\.d2l$/, ou: true },
  // Read-only Groups list hub page only.
  { page: "groups", path: /^\/d2l\/lms\/group\/user_group_list\.d2l$/, ou: true },
  { page: "groups", path: /^\/d2l\/lms\/group\/group_list\.d2l$/, ou: true },
];

/**
 * Whether a link may be prerendered or prefetched before it is clicked, and
 * which page it is. Only the read-only hub pages above qualify: loading them
 * changes nothing for the student. Never anything that records progress or
 * acts on a click (a content topic marks itself viewed, a thread marks posts
 * read, quiz summaries/attempts, submissions, logout), never another origin,
 * never a URL with a hash or unknown query parameters.
 */
export function preloadTarget(href: string, origin: string): PreloadTarget | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.protocol !== "https:" || url.hash || url.username || url.password) {
    return null;
  }
  const path = url.pathname.toLowerCase();
  const entries = [...url.searchParams.entries()];
  for (const rule of PRELOADABLE) {
    const match = path.match(rule.path);
    if (!match) continue;
    if (rule.ou) {
      let ou: string | null = null;
      const seen = new Set<string>();
      let valid = true;
      for (const [key, value] of entries) {
        if (seen.has(key)) { valid = false; break; }
        seen.add(key);
        if (key === "ou") {
          if (!/^\d+$/.test(value)) { valid = false; break; }
          ou = value;
        } else if (rule.optionalParams?.[key] !== value) {
          valid = false; break;
        }
      }
      if (!valid || !ou) return null;
      return { page: rule.page, courseId: ou, url: url.href };
    }
    if (entries.length) return null;
    return { page: rule.page, courseId: match[1] ?? null, url: url.href };
  }
  return null;
}

/** True when two preload targets represent the same canonical Brightspace hub page. */
export function samePreloadPage(a: PreloadTarget | null, b: PreloadTarget | null): boolean {
  return Boolean(a && b && a.page === b.page && a.courseId === b.courseId);
}

/** The canonical URL for a preloadable page (what a prediction preloads). */
export function preloadUrl(origin: string, page: PreloadPage, courseId: string | null): string | null {
  if (page === "home") return `${origin}/d2l/home`;
  if (!courseId || !/^\d+$/.test(courseId)) return null;
  switch (page) {
    case "course": return `${origin}/d2l/home/${courseId}`;
    case "grades": return nativeRouteCourseHref(origin, "grades", courseId);
    case "assignments": return nativeRouteCourseHref(origin, "assignments", courseId);
    case "content": return nativeRouteCourseHref(origin, "content", courseId);
    case "discussions": return courseDiscussionsHref(origin, courseId);
    case "calendar": return `${origin}/d2l/le/calendar/${courseId}`;
    case "news": return `${origin}/d2l/lms/news/main.d2l?ou=${courseId}`;
    case "quizzes": return `${origin}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${courseId}`;
    case "groups": return `${origin}/d2l/lms/group/user_group_list.d2l?ou=${courseId}`;
  }
}
