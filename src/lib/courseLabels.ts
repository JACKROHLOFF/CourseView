/**
 * Display names for courses.
 *
 * Brightspace names carry USC term and section codes, for example
 * "20263_10001 BUAD-280: Introduction to Financial Accounting",
 * "20263 ECON-352: Macroeconomics for Business, Merged Sections", or
 * "WRIT-340 … Moot Court 20263_10001". CourseView shows the subject code
 * ("BUAD-280") where space is tight and the cleaned title elsewhere. The raw
 * name stays available for hover titles so sections can still be told apart.
 */

type CourseLike = { name: string; code?: string | null };

/** "20263_10001 " or "20263 " at the start of a name. */
const LEADING_TERM_RE = /^\s*20\d{2}[1-3](?:_\d+)?\s+/;
/** " 20263_10001" at the end of a name, optionally in brackets or after a dash. */
const TRAILING_SECTION_RE = /\s*[-–—(\[]?\s*20\d{2}[1-3]_\d+\s*[)\]]?\s*$/;
/** Subject + number, e.g. BUAD-280, WRIT-340, CSCI-103L, "PPD 225". */
const SUBJECT_CODE_RE = /(?<![A-Za-z])([A-Z]{2,5})[- ]?(\d{3}[A-Z]?)(?![0-9A-Za-z])/;

export function cleanCourseTitle(name: string): string {
  let cleaned = name.replace(LEADING_TERM_RE, "");
  cleaned = cleaned.replace(TRAILING_SECTION_RE, "");
  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  return cleaned || name.trim();
}

/** "BUAD-280", or null when neither the name nor the code has one. */
export function shortCourseCode(course: CourseLike): string | null {
  for (const value of [course.name, course.code]) {
    const match = typeof value === "string" ? value.match(SUBJECT_CODE_RE) : null;
    if (match) {
      return `${match[1]}-${match[2]}`;
    }
  }
  return null;
}

/** Nickname, then subject code, then the cleaned title. */
export function shortCourseLabel(course: CourseLike, nickname?: string | null): string {
  const trimmedNickname = nickname?.trim();
  if (trimmedNickname) {
    return trimmedNickname;
  }
  return shortCourseCode(course) ?? cleanCourseTitle(course.name);
}

/** Nickname, then the cleaned official title. */
export function courseTitle(course: CourseLike, nickname?: string | null): string {
  const trimmedNickname = nickname?.trim();
  return trimmedNickname || cleanCourseTitle(course.name);
}

/**
 * The descriptive half of a title once the subject code is shown separately:
 * "BUAD-280: Introduction to Financial Accounting" → "Introduction to
 * Financial Accounting". Null when nothing is left after the code.
 */
export function courseSubtitle(course: CourseLike): string | null {
  const title = cleanCourseTitle(course.name);
  const match = title.match(SUBJECT_CODE_RE);
  if (!match || match.index === undefined) {
    return null;
  }
  const rest = (title.slice(0, match.index) + title.slice(match.index + match[0].length))
    .replace(/^[\s:–—-]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return rest || null;
}
