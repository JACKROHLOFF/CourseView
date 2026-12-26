import { describe, expect, it } from "vitest";
import {
  courseDiscussionsHref,
  nativeRouteCourseHref,
  nativeRouteLabel,
  parseBrightspaceRoute,
} from "@/lib/brightspaceRoutes";

const ORIGIN = "https://brightspace.usc.edu";

describe("parseBrightspaceRoute", () => {
  it("detects the course home page", () => {
    expect(parseBrightspaceRoute(`${ORIGIN}/d2l/home/12345`)).toEqual({
      courseId: "12345",
      pageKind: "home",
    });
  });

  it("detects grades, assignments, and content pages", () => {
    expect(
      parseBrightspaceRoute(`${ORIGIN}/d2l/lms/grades/my_grades/main.d2l?ou=12345`).pageKind,
    ).toBe("grades");
    expect(
      parseBrightspaceRoute(`${ORIGIN}/d2l/lms/dropbox/user/folders_list.d2l?ou=12345`).pageKind,
    ).toBe("assignments");
    expect(
      parseBrightspaceRoute(`${ORIGIN}/d2l/le/content/12345/Home`).pageKind,
    ).toBe("content");
  });

  it("detects the discussions list and recovers the course id", () => {
    expect(parseBrightspaceRoute(`${ORIGIN}/d2l/le/12345/discussions/List`)).toEqual({
      courseId: "12345",
      pageKind: "discussions",
    });
  });

  it("detects versioned and nested discussion routes", () => {
    expect(
      parseBrightspaceRoute(`${ORIGIN}/d2l/le/1.93/12345/discussions/List`),
    ).toEqual({ courseId: "12345", pageKind: "discussions" });

    const topic = parseBrightspaceRoute(
      `${ORIGIN}/d2l/le/12345/discussions/topics/678/View`,
    );
    expect(topic.pageKind).toBe("discussions");
    expect(topic.courseId).toBe("12345");
  });

  it("prefers an explicit ou parameter for the course id", () => {
    expect(
      parseBrightspaceRoute(`${ORIGIN}/d2l/le/999/discussions/List?ou=12345`).courseId,
    ).toBe("12345");
  });

  it("uses the course id after the user id on course progress pages", () => {
    expect(parseBrightspaceRoute(`${ORIGIN}/d2l/le/userprogress/98765/12345/Summary?searchString=&sortField=SortLastName`)).toEqual({
      courseId: "12345",
      pageKind: "other",
    });
    expect(parseBrightspaceRoute(`${ORIGIN}/d2l/le/userprogress/98765/12345/Summary?ou=24680`).courseId).toBe("24680");
  });

  it("falls back to other for unrelated pages", () => {
    expect(parseBrightspaceRoute(`${ORIGIN}/d2l/lp/ouHome/home.d2l`).pageKind).toBe("other");
  });
});

describe("course shortcut hrefs", () => {
  it("builds the Brightspace discussions list URL", () => {
    expect(courseDiscussionsHref(ORIGIN, "12345")).toBe(
      `${ORIGIN}/d2l/le/12345/discussions/List`,
    );
  });

  it("keeps the current page kind when switching courses", () => {
    expect(nativeRouteCourseHref(ORIGIN, "discussions", "777")).toBe(
      `${ORIGIN}/d2l/le/777/discussions/List`,
    );
    expect(nativeRouteCourseHref(ORIGIN, "grades", "777")).toBe(
      `${ORIGIN}/d2l/lms/grades/my_grades/main.d2l?ou=777`,
    );
    expect(nativeRouteCourseHref(ORIGIN, "other", "777")).toBe(`${ORIGIN}/d2l/home/777`);
  });

  it("labels the course home route as an overview", () => {
    expect(nativeRouteLabel("home")).toBe("Course overview");
    expect(nativeRouteLabel("discussions")).toBe("Discussions");
  });
});
