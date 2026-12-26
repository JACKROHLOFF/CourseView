/**
 * Brightspace page types the skin knows about. Anything else is "other" and
 * gets the conservative generic sheet treatment.
 */
export const SKIN_PAGE_TYPES = [
  "home",
  "course-home",
  "grades",
  "assignments",
  "content",
  "discussions",
  "progress",
  "announcements",
  "quizzes",
  // Measured from the 2026-11-25 site capture (scripts/capture).
  "calendar",
  "groups",
  "settings",
  "media",
  "discovery",
  "other",
] as const;

export type SkinPageType = (typeof SKIN_PAGE_TYPES)[number];

/** Assessment forms keep an opaque sheet and their stock input motion. */
export function isAssessmentPage(url: string | URL): boolean {
  try {
    const path = new URL(String(url), "https://brightspace.usc.edu").pathname.toLowerCase();
    return path.startsWith("/d2l/lms/quizzing/") ||
      /^\/d2l\/lms\/dropbox\/user\/folder_submit(?:_[a-z]+)*\.d2l\/?$/.test(path);
  } catch {
    return false;
  }
}

// These are the indicator links in the learner's Class Progress sidebar.
const PROGRESS_DETAIL = /^(grades|outcomes|content|discussions|assignments|quizzes|checklists|survey|courseaccess|systemaccess)\/details$/;

export function pageTypeForUrl(url: string | URL): SkinPageType {
  let pathname: string;
  try {
    pathname = new URL(String(url), "https://brightspace.usc.edu").pathname.toLowerCase();
  } catch {
    return "other";
  }
  const route = pathname.replace(/\/$/, "");
  if (route === "/d2l/home") {
    return "home";
  }
  if (/^\/d2l\/home\/\d+$/.test(route)) {
    return "course-home";
  }
  if (pathname.startsWith("/d2l/lms/grades/")) {
    return "grades";
  }
  if (pathname.startsWith("/d2l/lms/dropbox/")) {
    return "assignments";
  }
  if (pathname.startsWith("/d2l/le/content/")) {
    return "content";
  }
  if (route === "/d2l/lms/discussions/admin/subscriptions.d2l"
    || /^\/d2l\/le\/\d+\/discussions\/(?:list|(?:topics|threads)\/\d+\/view)$/.test(route)) {
    return "discussions";
  }
  const progress = route.match(/^\/d2l\/le\/(?:classprogress\/)?userprogress\/\d+\/\d+\/(.+)$/);
  if (progress && (progress[1] === "summary" || PROGRESS_DETAIL.test(progress[1]))) {
    return "progress";
  }
  if (pathname.startsWith("/d2l/lms/quizzing/")) {
    return "quizzes";
  }
  if (route === "/d2l/lms/news/main.d2l" || /^\/d2l\/le\/news\/\d+\/\d+\/view$/.test(route)) {
    return "announcements";
  }
  if (/^\/d2l\/le\/calendar(?:\/|$)/.test(route)) {
    return "calendar";
  }
  if (pathname.startsWith("/d2l/lms/group/")) {
    return "groups";
  }
  if (route === "/d2l/notifications/settings" || pathname.startsWith("/d2l/lp/preferences/")) {
    return "settings";
  }
  if (pathname.startsWith("/d2l/wcs/media-library")) {
    return "media";
  }
  if (pathname.startsWith("/d2l/le/discovery/")) {
    return "discovery";
  }
  return "other";
}
