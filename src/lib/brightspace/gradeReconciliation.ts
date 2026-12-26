import type {
  GradeCategoryDefinition,
  GradeItem,
  GradeMetric,
} from "@/lib/types";
import { buildRunningTotalSnapshot } from "./runningTotal";

const POINT_EPSILON = 0.01;
const PERCENT_EPSILON = 0.1;
const MAX_ENUMERATED_CANDIDATES = 16;

export type GradeReconciliationStatus =
  | "not-needed"
  | "resolved"
  | "ambiguous"
  | "unresolved";

export type GradeReconciliationResult = {
  grades: GradeItem[];
  status: GradeReconciliationStatus;
  explanationCount: 0 | 1 | 2;
};

export type LearnerExemptionParseResult =
  | { status: "succeeded"; exemptGradeObjectIds: Set<string> }
  | { status: "malformed"; exemptGradeObjectIds: Set<string> };

export function closeEnough(
  a: number,
  b: number,
  epsilon = POINT_EPSILON,
): boolean {
  return Math.abs(a - b) <= epsilon;
}

export function canCountTowardPointsTotal(grade: GradeItem): boolean {
  return (
    grade.status === "graded" &&
    !grade.isBonus &&
    !grade.isCategoryRollup &&
    !grade.isOfficiallyExcluded &&
    typeof grade.earned === "number" &&
    typeof grade.possible === "number" &&
    grade.possible > 0
  );
}

/**
 * Retained for diagnostics/backward compatibility. Suspicion never breaks a
 * reconciliation tie: two matching explanations are deliberately ambiguous.
 */
export function getSuspicionScore(grade: GradeItem): number {
  let score = 0;
  if (grade.source === "page") score += 3;
  if (grade.source === "page" && grade.pageParseTier !== "structured") score += 3;
  if (grade.source !== "api") score += 2;
  if (/category|total|final|calculated|overall/i.test(`${grade.name}\n${grade.title}`)) {
    score += 2;
  }
  return score;
}

/** Parse the documented bulk-exemption response without trusting partial data. */
export function parseLearnerGradeExemptions(
  payload: unknown,
): LearnerExemptionParseResult {
  if (!payload || typeof payload !== "object") {
    return { status: "malformed", exemptGradeObjectIds: new Set() };
  }

  const items = (payload as { Items?: unknown; items?: unknown }).Items ??
    (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    return { status: "malformed", exemptGradeObjectIds: new Set() };
  }

  const exemptGradeObjectIds = new Set<string>();
  for (const raw of items) {
    if (!raw || typeof raw !== "object") {
      return { status: "malformed", exemptGradeObjectIds: new Set() };
    }
    const item = raw as Record<string, unknown>;
    const id = item.GradeObjectId ?? item.gradeObjectId;
    const isExempt = "IsExempt" in item ? item.IsExempt : item.isExempt;
    if (
      (typeof id !== "string" && typeof id !== "number") ||
      (typeof isExempt !== "boolean" && isExempt !== null)
    ) {
      return { status: "malformed", exemptGradeObjectIds: new Set() };
    }
    if (isExempt) {
      exemptGradeObjectIds.add(String(id));
    }
  }

  return { status: "succeeded", exemptGradeObjectIds };
}

/** Apply only exact-ID learner exemptions as authoritative exclusions. */
export function applyLearnerGradeExemptions(
  grades: GradeItem[],
  exemptGradeObjectIds: ReadonlySet<string>,
): GradeItem[] {
  if (exemptGradeObjectIds.size === 0) return grades;

  return grades.map((grade) => {
    if (!exemptGradeObjectIds.has(String(grade.id))) return grade;
    return {
      ...grade,
      status: "exempt" as const,
      isOfficiallyExcluded: true,
      includedInLocalCalculation: false,
      officialExclusionReason: "learner-exemption",
    };
  });
}

/**
 * Resolve remaining exclusions only when exactly one bounded explanation
 * produces Brightspace's official total. Authoritative item/category
 * exclusions and category drop rules are already applied by the running-total
 * engine before candidates are selected.
 */
export function resolveGradesToOfficialTotal(
  grades: GradeItem[],
  official: GradeMetric | null,
  categories: GradeCategoryDefinition[] = [],
): GradeReconciliationResult {
  if (!hasComparableOfficialTotal(official)) {
    return { grades, status: "not-needed", explanationCount: 0 };
  }

  const baseline = buildRunningTotalSnapshot(grades, categories);
  if (snapshotMatchesOfficial(baseline.total, official)) {
    return { grades, status: "not-needed", explanationCount: 0 };
  }

  const contributingIds = new Set<string>();
  const contributions = new Map<
    string,
    { earned: number; possible: number }
  >();
  for (const category of baseline.categories) {
    if (category.category?.excludeFromFinalGrade === true) continue;
    for (const row of category.rows) {
      if (
        typeof row.weightedEarned === "number" &&
        typeof row.weightedPossible === "number" &&
        row.weightedPossible > 0 &&
        !row.item.isBonus &&
        !row.item.isOfficiallyExcluded &&
        !row.item.droppedByCategoryRule
      ) {
        contributingIds.add(row.item.id);
        contributions.set(row.item.id, {
          earned: row.weightedEarned,
          possible: row.weightedPossible,
        });
      }
    }
  }
  for (const row of baseline.standalone) {
    if (
      typeof row.weightedEarned === "number" &&
      typeof row.weightedPossible === "number" &&
      row.weightedPossible > 0 &&
      !row.item.isBonus &&
      !row.item.isOfficiallyExcluded
    ) {
      contributingIds.add(row.item.id);
      contributions.set(row.item.id, {
        earned: row.weightedEarned,
        possible: row.weightedPossible,
      });
    }
  }

  let candidates = grades.filter(
    (grade) =>
      contributingIds.has(grade.id) &&
      grade.status === "graded" &&
      !grade.isCategoryRollup &&
      !grade.isOfficiallyExcluded &&
      !grade.isBonus,
  );

  // Exclusions cannot remove more non-negative contribution than the entire
  // observed excess. This safely shrinks large points gradebooks before the
  // bounded subset search (and keeps ordinary 20+ item courses tractable).
  if (
    baseline.total &&
    typeof official?.earned === "number" &&
    typeof official.possible === "number"
  ) {
    const excessEarned = baseline.total.earned - official.earned;
    const excessPossible = baseline.total.possible - official.possible;
    if (excessEarned >= -POINT_EPSILON && excessPossible >= -POINT_EPSILON) {
      candidates = candidates.filter((grade) => {
        const contribution = contributions.get(grade.id);
        return Boolean(
          contribution &&
            contribution.earned <= excessEarned + POINT_EPSILON &&
            contribution.possible <= excessPossible + POINT_EPSILON,
        );
      });
    }
  }

  if (
    candidates.length === 0 ||
    candidates.length > MAX_ENUMERATED_CANDIDATES
  ) {
    return { grades, status: "unresolved", explanationCount: 0 };
  }

  const matchingExplanations: Set<string>[] = [];
  const selected = new Set<string>();

  const search = (index: number) => {
    if (matchingExplanations.length >= 2) return;
    if (index === candidates.length) {
      if (selected.size === 0) return;
      const proposed = markInferredExclusions(grades, selected);
      const snapshot = buildRunningTotalSnapshot(proposed, categories);
      if (snapshotMatchesOfficial(snapshot.total, official)) {
        matchingExplanations.push(new Set(selected));
      }
      return;
    }

    search(index + 1);
    selected.add(candidates[index].id);
    search(index + 1);
    selected.delete(candidates[index].id);
  };

  search(0);

  if (matchingExplanations.length === 0) {
    return { grades, status: "unresolved", explanationCount: 0 };
  }
  if (matchingExplanations.length > 1) {
    return { grades, status: "ambiguous", explanationCount: 2 };
  }

  return {
    grades: markInferredExclusions(grades, matchingExplanations[0]),
    status: "resolved",
    explanationCount: 1,
  };
}

/** Null means the available data cannot be compared safely. */
export function gradeItemsMatchOfficialTotal(
  grades: GradeItem[],
  official: GradeMetric | null,
  categories: GradeCategoryDefinition[] = [],
): boolean | null {
  if (!hasComparableOfficialTotal(official)) return null;
  const total = buildRunningTotalSnapshot(grades, categories).total;
  if (!total) return null;
  return snapshotMatchesOfficial(total, official);
}

/** Backward-compatible array-only wrapper. */
export function reconcileGradesToOfficialTotal(
  grades: GradeItem[],
  official: GradeMetric | null,
  categories: GradeCategoryDefinition[] = [],
): GradeItem[] {
  return resolveGradesToOfficialTotal(grades, official, categories).grades;
}

function markInferredExclusions(
  grades: GradeItem[],
  excludedIds: ReadonlySet<string>,
): GradeItem[] {
  return grades.map((grade) =>
    excludedIds.has(grade.id)
      ? {
          ...grade,
          isOfficiallyExcluded: true,
          includedInLocalCalculation: false,
          officialExclusionReason:
            "unique-exclusion-explanation-matching-brightspace-final-total",
        }
      : grade,
  );
}

function hasComparableOfficialTotal(official: GradeMetric | null): boolean {
  return Boolean(
    official &&
      (typeof official.percentage === "number" ||
        (typeof official.earned === "number" &&
          typeof official.possible === "number")),
  );
}

function snapshotMatchesOfficial(
  total: { earned: number; possible: number; percentage: number } | null,
  official: GradeMetric | null,
): boolean {
  if (!total || !official) return false;

  if (
    typeof official.earned === "number" &&
    typeof official.possible === "number"
  ) {
    return (
      closeEnough(total.earned, official.earned) &&
      closeEnough(total.possible, official.possible)
    );
  }

  return (
    typeof official.percentage === "number" &&
    closeEnough(total.percentage, official.percentage, PERCENT_EPSILON)
  );
}
