import type { Course, CourseSnapshot } from "@/lib/types";

const TERM_CODE_RE = /(?:^|[^0-9])(20[0-9]{2}[1-3])(?=[^0-9]|$)/g;

export function filterCurrentTermSnapshots(
  snapshots: CourseSnapshot[],
  now = new Date(),
): CourseSnapshot[] {
  const keep = new Set(
    filterCurrentTermCourses(snapshots.map((snapshot) => snapshot.course), now).map(
      (course) => course.id,
    ),
  );
  return snapshots.filter((snapshot) => keep.has(snapshot.course.id));
}

/**
 * Current-term courses. Used before a sync so old-term enrollments that
 * Brightspace still reports as "active" are never fetched.
 */
export function filterCurrentTermCourses(courses: Course[], now = new Date()): Course[] {
  if (courses.length <= 1) {
    return courses;
  }

  const currentTerm = currentAcademicTermCode(now);
  const currentByCode = courses.filter((course) =>
    courseTermCodes(course).includes(currentTerm),
  );
  if (currentByCode.length > 0) {
    const currentIds = new Set(currentByCode.map((course) => course.id));
    return courses.filter(
      (course) => currentIds.has(course.id) || isDateBoundCurrentCourse(course, now),
    );
  }

  const currentByDate = courses.filter((course) => isDateBoundCurrentCourse(course, now));
  if (currentByDate.length > 0) {
    return currentByDate;
  }

  const newestTerm = newestDetectedTermCode(courses);
  if (!newestTerm) {
    return courses;
  }
  return courses.filter((course) => courseTermCodes(course).includes(newestTerm));
}

function currentAcademicTermCode(now: Date): string {
  const year = now.getFullYear();
  const month = now.getMonth();
  const term = month <= 4 ? "1" : month <= 6 ? "2" : "3";
  return `${year}${term}`;
}

function newestDetectedTermCode(courses: Course[]): string | null {
  const codes = courses.flatMap(courseTermCodes);
  if (codes.length === 0) {
    return null;
  }
  return codes.sort((a, b) => Number(b) - Number(a))[0] ?? null;
}

function courseTermCodes(course: Course): string[] {
  const values = [course.code, course.name].filter(
    (value): value is string => typeof value === "string",
  );
  return [...new Set(values.flatMap(extractTermCodes))];
}

function extractTermCodes(value: string): string[] {
  return [...value.matchAll(TERM_CODE_RE)].map((match) => match[1]);
}

function isDateBoundCurrentCourse(course: Course, now: Date): boolean {
  const start = parseCourseDate(course.startDate);
  const end = parseCourseDate(course.endDate);
  if (!start || !end) {
    return false;
  }
  return start.getTime() <= now.getTime() && now.getTime() <= end.getTime();
}

function parseCourseDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
