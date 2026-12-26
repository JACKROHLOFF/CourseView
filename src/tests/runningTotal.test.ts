import { describe, expect, it } from "vitest";
import {
  buildRunningTotalSnapshot,
} from "@/lib/brightspace/runningTotal";
import type { GradeCategoryDefinition, GradeItem } from "@/lib/types";

function leaf(
  id: string,
  title: string,
  earned: number,
  possible: number,
  weightedEarned: number,
  weightedPossible: number,
  category: string,
): GradeItem {
  return {
    id,
    courseId: "c",
    title,
    name: title,
    category,
    displayedGrade: `${earned} / ${possible}`,
    earned,
    possible,
    score: earned,
    outOf: possible,
    weight: null,
    maxPoints: possible,
    scorePct: (earned / possible) * 100,
    status: "graded",
    isBonus: false,
    isOfficiallyExcluded: false,
    isCategoryRollup: false,
    includedInLocalCalculation: true,
    source: "page",
    pageParseTier: "structured",
    url: "",
    weightedEarned,
    weightedPossible,
  };
}

describe("buildRunningTotalSnapshot structured rollup residual", () => {
  it("aligns category Weight Achieved to rollup when rollup exceeds published leaf sum", () => {
    const rollup: GradeItem = {
      id: "rollup-ica",
      courseId: "c",
      title: "In Class Activities Attendance and Participation",
      name: "In Class Activities Attendance and Participation",
      displayedGrade: "",
      earned: null,
      possible: null,
      score: null,
      outOf: null,
      weight: null,
      scorePct: null,
      status: "graded",
      isBonus: false,
      isOfficiallyExcluded: true,
      isCategoryRollup: true,
      includedInLocalCalculation: false,
      source: "page",
      pageParseTier: "structured",
      url: "",
      weightedEarned: 13.95,
      weightedPossible: 15,
    };

    const items: GradeItem[] = [
      rollup,
      leaf("a", "Case Study: Colonies", 2, 2, 0.75, 0.75, "In Class Activities Attendance and Participation"),
      leaf("b", "Participation Points I", 9, 10, 9.45, 10.5, "In Class Activities Attendance and Participation"),
    ];

    const snap = buildRunningTotalSnapshot(items, []);
    const cat = snap.categories.find((c) => c.name.includes("In Class Activities"));
    expect(cat).toBeDefined();
    expect(cat!.weightedEarned).toBeCloseTo(13.95, 4);
    expect(cat!.weightedPossible).toBeCloseTo(15, 4);
    expect(cat!.rollupHiddenResidual?.weightedEarned).toBeCloseTo(3.75, 4);
    expect(cat!.rollupHiddenResidual?.weightedPossible).toBeCloseTo(3.75, 4);
  });
});

function ungradedLeaf(
  id: string,
  title: string,
  possible: number,
  category?: string,
): GradeItem {
  return {
    id,
    courseId: "c",
    title,
    name: title,
    category,
    displayedGrade: `- / ${possible}`,
    earned: null,
    possible,
    score: null,
    outOf: possible,
    weight: null,
    maxPoints: possible,
    scorePct: null,
    status: "ungraded",
    isBonus: false,
    isOfficiallyExcluded: false,
    isCategoryRollup: false,
    includedInLocalCalculation: false,
    source: "api",
    url: "",
    weightedEarned: null,
    weightedPossible: null,
  };
}

describe("buildRunningTotalSnapshot ungraded leaf rows", () => {
  it("surfaces ungraded leaves as rows without contributing to the total", () => {
    const items: GradeItem[] = [
      leaf("graded", "Quiz 1", 9, 10, 9, 10, "Quizzes"),
      ungradedLeaf("future", "Final Exam", 100),
      ungradedLeaf("future-cat", "Quiz 2", 10, "Quizzes"),
    ];

    const snap = buildRunningTotalSnapshot(items, []);

    // The ungraded standalone row is now visible…
    const standaloneIds = snap.standalone.map((row) => row.item.id);
    expect(standaloneIds).toContain("future");

    // …and the ungraded category sibling renders inside its category…
    const quizzes = snap.categories.find((c) => c.name === "Quizzes");
    const quizRowIds = quizzes!.rows.map((row) => row.item.id);
    expect(quizRowIds).toContain("future-cat");

    // …but only the graded quiz contributes to the running total (9 / 10).
    expect(snap.total?.earned).toBeCloseTo(9, 4);
    expect(snap.total?.possible).toBeCloseTo(10, 4);
  });

  it("still hides bonus, exempt, and officially-excluded rows", () => {
    const bonus = { ...ungradedLeaf("bonus", "Extra credit", 5), isBonus: true };
    const exempt: GradeItem = {
      ...ungradedLeaf("exempt", "Excused quiz", 10),
      status: "exempt",
    };
    const excluded: GradeItem = {
      ...ungradedLeaf("agg", "Final Adjusted Grade", 100),
      isOfficiallyExcluded: true,
    };

    const snap = buildRunningTotalSnapshot([bonus, exempt, excluded], []);
    const allRowIds = [
      ...snap.standalone.map((row) => row.item.id),
      ...snap.categories.flatMap((c) => c.rows.map((row) => row.item.id)),
    ];
    expect(allRowIds).not.toContain("bonus");
    expect(allRowIds).not.toContain("exempt");
    expect(allRowIds).not.toContain("agg");
  });
});

function category(
  overrides: Partial<GradeCategoryDefinition>,
): GradeCategoryDefinition {
  return {
    id: 1,
    name: "Quizzes",
    weight: 40,
    maxPoints: null,
    autoPoints: null,
    canExceedMax: false,
    excludeFromFinalGrade: false,
    numberOfLowestNonBonusToDrop: 0,
    numberOfHighestNonBonusToDrop: 0,
    distributionType: 2,
    ...overrides,
  };
}

describe("Brightspace category rule metadata", () => {
  it("reselects drop-lowest and drop-highest after score changes", () => {
    const items = [
      leaf("low", "Low", 5, 10, 5, 10, "Quizzes"),
      leaf("middle", "Middle", 8, 10, 8, 10, "Quizzes"),
      leaf("high", "High", 10, 10, 10, 10, "Quizzes"),
    ].map((item) => ({ ...item, categoryId: 1 }));
    const rules = category({
      numberOfLowestNonBonusToDrop: 1,
      numberOfHighestNonBonusToDrop: 1,
    });

    const baseline = buildRunningTotalSnapshot(items, [rules]);
    expect(baseline.total?.earned).toBeCloseTo(32, 6);
    expect(baseline.total?.possible).toBeCloseTo(40, 6);
    expect(
      baseline.categories[0].rows
        .filter((row) => row.item.droppedByCategoryRule)
        .map((row) => row.item.id),
    ).toEqual(["low", "high"]);

    const updatedItems = items.map((item) => item.id === "low"
      ? { ...item, earned: 9, score: 9, scorePct: 90, weightedEarned: 9 }
      : item);
    const changed = buildRunningTotalSnapshot(updatedItems, [rules]);
    expect(
      changed.categories[0].rows
        .filter((row) => row.item.droppedByCategoryRule)
        .map((row) => row.item.id),
    ).toEqual(["middle", "high"]);
    expect(changed.total?.earned).toBeCloseTo(36, 6);
  });

  it("uses by-points distribution type for unequal assignments", () => {
    const items = [
      { ...leaf("small", "Small", 10, 10, 0, 0, "Projects"), categoryId: 1 },
      { ...leaf("large", "Large", 10, 20, 0, 0, "Projects"), categoryId: 1 },
    ];
    const snapshot = buildRunningTotalSnapshot(items, [
      category({ name: "Projects", weight: 30, distributionType: 1 }),
    ]);

    expect(snapshot.total?.earned).toBeCloseTo(20, 6);
    expect(snapshot.total?.possible).toBeCloseTo(30, 6);
  });

  it("normalizes manual child weights within the category", () => {
    const items = [
      {
        ...leaf("small", "Small", 10, 10, 0, 0, "Projects"),
        categoryId: 1,
        weight: 25,
      },
      {
        ...leaf("large", "Large", 10, 20, 0, 0, "Projects"),
        categoryId: 1,
        weight: 75,
      },
    ];
    const snapshot = buildRunningTotalSnapshot(items, [
      category({ name: "Projects", weight: 40, distributionType: 0 }),
    ]);

    expect(snapshot.total?.earned).toBeCloseTo(25, 6);
    expect(snapshot.total?.possible).toBeCloseTo(40, 6);
  });

  it("preserves a zero-score hidden category residual", () => {
    const rollup: GradeItem = {
      ...leaf("rollup", "Quizzes", 0, 0, 8, 10, "Quizzes"),
      categoryId: 1,
      earned: null,
      possible: null,
      isCategoryRollup: true,
      isOfficiallyExcluded: true,
      includedInLocalCalculation: false,
    };
    const visible = {
      ...leaf("visible", "Visible", 8, 8, 8, 8, "Quizzes"),
      categoryId: 1,
    };
    const definition = category({ weight: 10 });
    const baseline = buildRunningTotalSnapshot([rollup, visible], [definition]);

    expect(baseline.categories[0].rollupHiddenResidual).toEqual({
      weightedEarned: 0,
      weightedPossible: 2,
    });
  });
});
