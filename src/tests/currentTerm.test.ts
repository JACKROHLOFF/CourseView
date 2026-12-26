import { describe, expect, it } from "vitest";
import { filterCurrentTermSnapshots } from "@/lib/brightspace/currentTerm";
import type { Course, CourseSnapshot } from "@/lib/types";

describe("filterCurrentTermSnapshots", () => {
  it("keeps only the current USC term code when it is present", () => {
    const snapshots = [
      snapshot({ id: "fall", name: "Fall 2025 Orientation", code: "PROVOST_20253_00001" }),
      snapshot({ id: "spring-a", name: "OT-310 20261_10001" }),
      snapshot({ id: "spring-b", name: "ECON-351", code: "ECON-351_20261_10001" }),
    ];

    expect(
      filterCurrentTermSnapshots(snapshots, new Date("2026-05-08T12:00:00-07:00"))
        .map((item) => item.course.id),
    ).toEqual(["spring-a", "spring-b"]);
  });

  it("keeps date-bound current courses that do not expose a term code", () => {
    const snapshots = [
      snapshot({ id: "spring", name: "POSC-340 20261_10001" }),
      snapshot({
        id: "studio",
        name: "Current Studio",
        startDate: "2026-01-08T00:00:00.000Z",
        endDate: "2026-05-15T23:59:59.000Z",
      }),
      snapshot({
        id: "old",
        name: "Old Seminar",
        startDate: "2025-08-20T00:00:00.000Z",
        endDate: "2025-12-20T23:59:59.000Z",
      }),
    ];

    expect(
      filterCurrentTermSnapshots(snapshots, new Date("2026-05-08T12:00:00-07:00"))
        .map((item) => item.course.id),
    ).toEqual(["spring", "studio"]);
  });

  it("falls back to the newest detected term code when no current term is present", () => {
    const snapshots = [
      snapshot({ id: "older", name: "Archived 20252_11111" }),
      snapshot({ id: "newer", name: "Recent 20253_22222" }),
    ];

    expect(
      filterCurrentTermSnapshots(snapshots, new Date("2026-05-08T12:00:00-07:00"))
        .map((item) => item.course.id),
    ).toEqual(["newer"]);
  });
});

function snapshot(course: Partial<Course> & Pick<Course, "id" | "name">): CourseSnapshot {
  return {
    course: {
      isActive: true,
      homeUrl: `/d2l/home/${course.id}`,
      ...course,
    },
    assignments: [],
    quizzes: [],
    announcements: [],
    grades: [],
    gradeCategories: [],
    gradeSummary: {
      preferred: null,
      lmsCurrentGrade: null,
      localCalculatedGrade: null,
      officialFinalCalculatedGrade: null,
      warning: null,

    },
    content: [],
  };
}
