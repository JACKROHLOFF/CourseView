import { cleanCourseTitle, courseTitle, shortCourseCode, shortCourseLabel } from "@/lib/courseLabels";
import type { CoursePreferences } from "@/lib/storage";
import type { CourseSnapshot } from "@/lib/types";

/** Course cards and headings: nickname, else the cleaned official title. */
export function displayCourseName(
  snapshot: CourseSnapshot,
  preferences: CoursePreferences,
): string {
  return courseTitle(snapshot.course, preferences.nicknames[snapshot.course.id]);
}

/** Tight spots (To Do rows, week planner, search, palette): nickname, else "BUAD-280". */
export function displayCourseLabel(
  snapshot: CourseSnapshot,
  preferences: CoursePreferences,
): string {
  return shortCourseLabel(snapshot.course, preferences.nicknames[snapshot.course.id]);
}

/** The full official name, for hover titles. Keeps term and section codes. */
export function fullCourseName(snapshot: CourseSnapshot): string {
  return snapshot.course.name.trim();
}

export function formatCourseOptionLabel(
  snapshot: CourseSnapshot,
  preferences: CoursePreferences,
): string {
  const nickname = preferences.nicknames[snapshot.course.id]?.trim();
  const title = cleanCourseTitle(snapshot.course.name);
  if (nickname) {
    const code = shortCourseCode(snapshot.course);
    return code ? `${nickname} · ${code}` : nickname;
  }
  return title;
}

export function formatCourseName(name: string): string {
  return cleanCourseTitle(name);
}
