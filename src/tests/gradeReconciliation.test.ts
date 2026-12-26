import { describe, expect, it } from "vitest";
import {
  applyLearnerGradeExemptions,
  canCountTowardPointsTotal,
  getSuspicionScore,
  parseLearnerGradeExemptions,
  reconcileGradesToOfficialTotal,
  resolveGradesToOfficialTotal,
} from "@/lib/brightspace/gradeReconciliation";
import { buildGradeSummary } from "@/lib/brightspace/gradePipeline";
import type { GradeItem, GradeMetric } from "@/lib/types";

function gradeRow(
  id: string,
  name: string,
  earned: number,
  possible: number,
  overrides: Partial<GradeItem> = {},
): GradeItem {
  return {
    id,
    courseId: "c",
    name,
    title: name,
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
    includedInLocalCalculation: true,
    source: "api",
    url: "",
    ...overrides,
  };
}

function sumCountedPoints(grades: GradeItem[]) {
  return grades.reduce(
    (sum, grade) => {
      if (
        grade.status === "graded" &&
        !grade.isBonus &&
        !grade.isOfficiallyExcluded &&
        !grade.isCategoryRollup &&
        typeof grade.earned === "number" &&
        typeof grade.possible === "number"
      ) {
        sum.earned += grade.earned;
        sum.possible += grade.possible;
      }
      return sum;
    },
    { earned: 0, possible: 0 },
  );
}

describe("grade reconciliation", () => {
  it("reconciles parsed grades to the Brightspace official final total", () => {
    const officialFinalCalculatedGrade: GradeMetric = {
      label: "Official final calculated grade",
      percentage: 96.5116,
      earned: 83,
      possible: 86,
      source: "page",
    };

    const parsedGrades: GradeItem[] = [
      ...Array.from({ length: 19 }, (_, i) =>
        gradeRow(`item-${i}`, `Assignment ${i}`, 4, 4),
      ),
      gradeRow("mid", "Midterm", 7, 10),
      gradeRow("phantom", "Extra row", 1, 2, {
        source: "page",
        pageParseTier: "structured",
      }),
    ];

    const reconciledGrades = reconcileGradesToOfficialTotal(
      parsedGrades,
      officialFinalCalculatedGrade,
    );

    const total = sumCountedPoints(reconciledGrades);
    expect(total.earned).toBeCloseTo(83, 5);
    expect(total.possible).toBeCloseTo(86, 5);

    const phantom = reconciledGrades.find((g) => g.id === "phantom");
    expect(phantom?.isOfficiallyExcluded).toBe(true);
    expect(phantom?.includedInLocalCalculation).toBe(false);
    expect(phantom?.officialExclusionReason).toBe(
      "unique-exclusion-explanation-matching-brightspace-final-total",
    );
  });

  it("returns unchanged grades when local total already matches official", () => {
    const grades = [
      gradeRow("a", "A", 40, 40),
      gradeRow("b", "B", 43, 43),
    ];
    const official: GradeMetric = {
      label: "Official final calculated grade",
      percentage: 100,
      earned: 83,
      possible: 83,
      source: "page",
    };
    const out = reconcileGradesToOfficialTotal(grades, official);
    expect(out).toEqual(grades);
  });

  it("does not use suspicion to choose between equally valid explanations", () => {
    const clean = gradeRow("clean", "Homework bundle", 81, 84);
    const pageDup = gradeRow("page-dup", "Overall Total", 2, 2, {
      source: "page",
      pageParseTier: "structured",
    });
    const apiDup = gradeRow("api-dup", "Quiz 5", 2, 2, { source: "api" });

    expect(getSuspicionScore(pageDup)).toBeGreaterThan(getSuspicionScore(apiDup));

    const grades = [clean, pageDup, apiDup];
    const official: GradeMetric = {
      label: "Official final calculated grade",
      percentage: (83 / 86) * 100,
      earned: 83,
      possible: 86,
      source: "page",
    };

    const result = resolveGradesToOfficialTotal(grades, official);
    expect(result.status).toBe("ambiguous");
    expect(result.explanationCount).toBe(2);
    expect(result.grades.filter((g) => g.isOfficiallyExcluded)).toHaveLength(0);
  });

  it("clears grade summary mismatch warning after reconciliation when totals align", () => {
    const grades: GradeItem[] = [
      ...Array.from({ length: 19 }, (_, i) =>
        gradeRow(`item-${i}`, `Assignment ${i}`, 4, 4),
      ),
      gradeRow("mid", "Midterm", 7, 10),
      gradeRow("phantom", "Extra row", 1, 2, {
        source: "page",
        pageParseTier: "structured",
      }),
    ];
    const official: GradeMetric = {
      label: "Official final calculated grade",
      percentage: 96.51,
      earned: 83,
      possible: 86,
      source: "page",
    };

    const summaryBefore = buildGradeSummary({
      items: grades,
      lmsCurrentGrade: null,
      officialFinalCalculatedGrade: official,
      categories: [],
    });
    expect(summaryBefore.warning).not.toBeNull();

    const reconciled = reconcileGradesToOfficialTotal(grades, official);
    const summaryAfter = buildGradeSummary({
      items: reconciled,
      lmsCurrentGrade: null,
      officialFinalCalculatedGrade: official,
      categories: [],
    });
    expect(summaryAfter.warning).toBeNull();
  });

  it("applies category drops and authoritative exemptions before resolving OT-style totals", () => {
    const grades = [
      gradeRow("base", "Base", 8, 8, { categoryId: 10, category: "Weekly" }),
      gradeRow("drop", "Dropped", 0, 1, { categoryId: 10, category: "Weekly" }),
      gradeRow("exempt", "Exempt week", 1, 1, { categoryId: 10, category: "Weekly" }),
      gradeRow("other", "Other week", 1, 1, { categoryId: 10, category: "Weekly" }),
    ];
    const categories = [{
      id: 10,
      name: "Weekly",
      numberOfLowestNonBonusToDrop: 1,
      numberOfHighestNonBonusToDrop: 0,
      distributionType: 2,
    }];
    const official: GradeMetric = {
      label: "Official final calculated grade",
      percentage: 100,
      earned: 9,
      possible: 9,
      source: "api",
    };

    const withoutEvidence = resolveGradesToOfficialTotal(
      grades,
      official,
      categories,
    );
    expect(withoutEvidence.status).toBe("ambiguous");

    const withEvidence = applyLearnerGradeExemptions(
      grades,
      new Set(["exempt"]),
    );
    const resolved = resolveGradesToOfficialTotal(
      withEvidence,
      official,
      categories,
    );
    expect(resolved.status).toBe("not-needed");
    expect(resolved.grades.find((item) => item.id === "exempt")).toMatchObject({
      status: "exempt",
      isOfficiallyExcluded: true,
      officialExclusionReason: "learner-exemption",
    });
  });

  it("accepts only well-formed bulk learner exemption responses", () => {
    const parsed = parseLearnerGradeExemptions({
      Items: [
        { GradeObjectId: 11, IsExempt: true },
        { GradeObjectId: 12, IsExempt: false },
        { GradeObjectId: 13, IsExempt: null },
      ],
      ExemptionAccessDate: "2026-07-12T00:00:00Z",
    });
    expect(parsed.status).toBe("succeeded");
    expect([...parsed.exemptGradeObjectIds]).toEqual(["11"]);

    expect(parseLearnerGradeExemptions({ Items: [{ GradeObjectId: 11 }] }).status)
      .toBe("malformed");
    expect(parseLearnerGradeExemptions(null).status).toBe("malformed");
  });
});

describe("canCountTowardPointsTotal", () => {
  it("excludes bonus and rollup rows", () => {
    expect(
      canCountTowardPointsTotal(
        gradeRow("b", "Bonus", 1, 1, { isBonus: true }),
      ),
    ).toBe(false);
    expect(
      canCountTowardPointsTotal(
        gradeRow("r", "Rollup", 1, 1, { isCategoryRollup: true }),
      ),
    ).toBe(false);
  });
});
