import type { GradeCategoryDefinition, GradeItem, GradeMetric, GradeSummary } from "@/lib/types";

export function scoreTone(pct: number): "good" | "ok" | "warn" {
  if (pct >= 90) return "good";
  if (pct >= 75) return "ok";
  return "warn";
}

export function displayMetricLabel(label: GradeMetric["label"]): string {
  if (label === "Official final calculated grade") {
    return "Official Brightspace Grade";
  }
  return label;
}

/**
 * The one grade to show for a course: Brightspace's own total when it has
 * released one, otherwise CourseView's estimate (flagged so the UI can mark
 * it with "≈").
 */
export function courseGradeDisplay(summary: GradeSummary): {
  text: string;
  estimated: boolean;
  title?: string;
} {
  const verified =
    summary.preferred ??
    summary.officialFinalCalculatedGrade ??
    summary.localCalculatedGrade;
  if (verified && verified.percentage !== null) {
    return { text: formatMetricPercentage(verified), estimated: false };
  }
  const estimate = summary.estimatedGrade;
  if (estimate && estimate.percentage !== null) {
    return {
      text: `≈ ${formatMetricPercentage(estimate)}`,
      estimated: true,
      title:
        "Estimated from your graded items. Brightspace has not released a course total for this class.",
    };
  }
  return { text: "—", estimated: false };
}

export function formatMetricPercentage(metric: GradeMetric | null): string {
  if (!metric || metric.percentage === null) {
    return "—";
  }
  return `${formatPercentage(metric.percentage)}%`;
}

export function formatMetricPoints(metric: GradeMetric | null): string | undefined {
  if (!metric) {
    return undefined;
  }
  if (typeof metric.earned !== "number" || typeof metric.possible !== "number") {
    return undefined;
  }
  return `${trimNumber(metric.earned)} / ${trimNumber(metric.possible)} points`;
}

export function formatGradeScore(
  grade: GradeItem,
  categoryWeight: number | null = null,
  categoryWeightDivisor: number | null = null,
): string {
  const rawPoints = formatNumericPoints(grade.earned, grade.possible);
  const weightedPoints = resolveDisplayWeightedPoints(
    grade,
    categoryWeight,
    categoryWeightDivisor,
  );
  if (rawPoints && weightedPoints) {
    return `Raw ${rawPoints} · Weighted ${weightedPoints}`;
  }
  if (rawPoints) {
    return rawPoints;
  }
  if (weightedPoints) {
    return `Weighted ${weightedPoints}`;
  }
  const parsedRawPoints = parseDisplayedGradePoints(grade.displayedGrade);
  if (parsedRawPoints) {
    return `Raw ${parsedRawPoints}`;
  }
  if (grade.status === "ungraded" && typeof grade.possible === "number") {
    return `-/${trimNumber(grade.possible)}`;
  }
  if (grade.status === "exempt") {
    return "-/-";
  }
  return grade.displayedGrade ?? "—";
}

export function resolveDisplayWeightedPoints(
  grade: GradeItem,
  categoryWeight: number | null,
  categoryWeightDivisor: number | null,
): string | null {
  const derivedScore = deriveWeightedScoreFromItemWeight(
    grade,
    categoryWeight,
    categoryWeightDivisor,
  );
  const apiScore = getUsableApiWeightedScore(grade);

  if (derivedScore && apiScore && weightedScoresApproximatelyEqual(derivedScore, apiScore)) {
    return formatWeightedScore(apiScore);
  }

  if (derivedScore) {
    return formatWeightedScore(derivedScore);
  }

  if (apiScore) {
    return formatWeightedScore(apiScore);
  }

  return null;
}

export function getUsableApiWeightedScore(
  grade: GradeItem,
): { earned: number; possible: number } | null {
  if (
    typeof grade.weightedEarned !== "number" ||
    !Number.isFinite(grade.weightedEarned) ||
    typeof grade.weightedPossible !== "number" ||
    !Number.isFinite(grade.weightedPossible) ||
    grade.weightedPossible <= 0
  ) {
    return null;
  }

  if (
    typeof grade.weight === "number" &&
    Number.isFinite(grade.weight) &&
    grade.weight > 0 &&
    Math.abs(grade.weightedPossible - grade.weight) < 1e-6
  ) {
    return null;
  }

  return {
    earned: grade.weightedEarned,
    possible: grade.weightedPossible,
  };
}

export function deriveWeightedScoreFromItemWeight(
  grade: GradeItem,
  categoryWeight: number | null,
  categoryWeightDivisor: number | null,
): { earned: number; possible: number } | null {
  if (
    typeof grade.earned !== "number" ||
    !Number.isFinite(grade.earned) ||
    typeof grade.possible !== "number" ||
    !Number.isFinite(grade.possible) ||
    grade.possible <= 0
  ) {
    return null;
  }

  const itemWeight =
    typeof grade.weight === "number" &&
    Number.isFinite(grade.weight) &&
    grade.weight > 0
      ? grade.weight
      : null;

  let weightedPossible: number | null = null;

  if (
    itemWeight !== null &&
    typeof categoryWeight === "number" &&
    Number.isFinite(categoryWeight) &&
    categoryWeight > 0
  ) {
    // In D2L weighted-category gradebooks, `grade.weight` is the item's
    // percentage within its category. Converting to absolute course-level
    // points requires multiplying by the category weight.
    const divisor =
      typeof categoryWeightDivisor === "number" &&
      Number.isFinite(categoryWeightDivisor) &&
      categoryWeightDivisor > 0
        ? categoryWeightDivisor
        : 100;
    weightedPossible = (itemWeight / divisor) * categoryWeight;
  } else if (
    typeof grade.maxPoints === "number" &&
    Number.isFinite(grade.maxPoints) &&
    grade.maxPoints > 0
  ) {
    weightedPossible = grade.maxPoints;
  }

  if (weightedPossible === null || weightedPossible <= 0) {
    return null;
  }

  if (Math.abs(weightedPossible - grade.possible) < 1e-9) {
    return null;
  }

  const weightedEarned = (grade.earned / grade.possible) * weightedPossible;
  return { earned: weightedEarned, possible: weightedPossible };
}

export function weightedScoresApproximatelyEqual(
  first: { earned: number; possible: number },
  second: { earned: number; possible: number },
): boolean {
  return (
    Math.abs(first.earned - second.earned) < 0.05 &&
    Math.abs(first.possible - second.possible) < 0.05
  );
}

export function formatWeightedScore(score: { earned: number; possible: number }): string {
  return `${trimRoundedNumber(score.earned)}/${trimRoundedNumber(score.possible)}`;
}

export function formatNumericPoints(
  earned: number | null | undefined,
  possible: number | null | undefined,
): string | null {
  if (typeof earned !== "number" || typeof possible !== "number") {
    return null;
  }
  if (!Number.isFinite(earned) || !Number.isFinite(possible) || possible <= 0) {
    return null;
  }
  return `${trimNumber(earned)}/${trimNumber(possible)}`;
}

export function parseDisplayedGradePoints(
  displayedGrade: string | null | undefined,
): string | null {
  if (!displayedGrade) {
    return null;
  }

  const match = displayedGrade.match(/(-|\d+(?:\.\d+)?)\s*\/\s*(-|\d+(?:\.\d+)?)/i);
  if (!match) {
    return null;
  }

  const earned = parseDisplayedGradeToken(match[1]);
  const possible = parseDisplayedGradeToken(match[2]);
  if (earned === null || possible === null || possible <= 0) {
    return null;
  }
  return `${trimNumber(earned)}/${trimNumber(possible)}`;
}

export function parseDisplayedGradeToken(token: string): number | null {
  if (token.trim() === "-") {
    return null;
  }
  const parsed = Number(token);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatPercentage(value: number): string {
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

export function trimNumber(value: number): string {
  const truncated = Math.trunc(value * 100) / 100;
  const normalized = Object.is(truncated, -0) ? 0 : truncated;
  if (Number.isInteger(normalized)) {
    return `${normalized}`;
  }
  return normalized.toFixed(2).replace(/\.?0+$/, "");
}

export function trimRoundedNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  if (Number.isInteger(normalized)) {
    return `${normalized}`;
  }
  return normalized.toFixed(2).replace(/\.?0+$/, "");
}

export function excludedGradeBadge(
  grade: GradeItem,
  resolvedCategoryWeight: number | null,
): { label: string; title: string } {
  const weight =
    typeof resolvedCategoryWeight === "number" &&
      Number.isFinite(resolvedCategoryWeight) &&
      resolvedCategoryWeight > 0
      ? `${trimNumber(resolvedCategoryWeight)}%`
      : null;

  // Category rollups should explain their role rather than just "Excluded".
  if (grade.isOfficiallyExcluded) {
    if (weight) {
      return {
        label: `Category ${weight}`,
        title:
          "Category rollup (weighted) - excluded from raw item sum to avoid double counting.",
      };
    }
    return {
      label: "Category",
      title: "Category rollup - excluded from raw item sum to avoid double counting.",
    };
  }

  if (grade.droppedByCategoryRule) {
    return {
      label: "Dropped",
      title: "Dropped by Brightspace category rules (drop lowest/highest).",
    };
  }

  return {
    label: "Excluded",
    title: "Excluded from Calculated from graded items (bonus or category rollup).",
  };
}

export function emptyMetric(label: GradeMetric["label"]): GradeMetric {
  return {
    label,
    percentage: null,
    earned: null,
    possible: null,
    source: "local",
  };
}

export type GradeRowGroup =
  | { type: "single"; item: GradeItem }
  | { type: "category"; parent: GradeItem; children: GradeItem[] };

export function buildGradeRows(
  grades: GradeItem[],
  categories: GradeCategoryDefinition[],
): GradeRowGroup[] {
  const consumed = new Set<string>();
  const rows: GradeRowGroup[] = [];
  const categoryNameToId = new Map<string, number>();
  const categoryIdToName = new Map<number, string>();
  for (const category of categories) {
    const key = normalizeCategoryLabel(category.name);
    if (key) {
      categoryNameToId.set(key, category.id);
      categoryIdToName.set(category.id, category.name);
    }
  }

  for (const grade of grades) {
    if (consumed.has(grade.id)) {
      continue;
    }

    const group = buildCategoryGroup(
      grade,
      grades,
      consumed,
      categoryNameToId,
      categoryIdToName,
    );
    if (group) {
      rows.push(group);
      continue;
    }

    consumed.add(grade.id);
    rows.push({ type: "single", item: grade });
  }

  return rows;
}

export function buildCategoryGroup(
  parent: GradeItem,
  grades: GradeItem[],
  consumed: Set<string>,
  categoryNameToId: Map<string, number>,
  categoryIdToName: Map<number, string>,
): Extract<GradeRowGroup, { type: "category" }> | null {
  if (!parent.isOfficiallyExcluded || parent.status !== "graded") {
    return null;
  }
  const categoryKey = resolveCategoryKey(parent, categoryNameToId, categoryIdToName);
  if (!categoryKey) {
    return null;
  }

  const children = grades.filter((grade) =>
    grade.id !== parent.id &&
    !consumed.has(grade.id) &&
    resolveCategoryKey(grade, categoryNameToId, categoryIdToName) === categoryKey &&
    !grade.isOfficiallyExcluded
  );

  if (children.length === 0) {
    return null;
  }

  consumed.add(parent.id);
  for (const child of children) {
    consumed.add(child.id);
  }
  return { type: "category", parent, children };
}

export function resolveCategoryKey(
  grade: GradeItem,
  categoryNameToId: Map<string, number>,
  categoryIdToName: Map<number, string>,
): string | null {
  if (typeof grade.categoryId === "number") {
    return `id:${grade.categoryId}`;
  }

  const normalizedCategory = normalizeCategoryLabel(grade.category);
  if (normalizedCategory) {
    const id = categoryNameToId.get(normalizedCategory);
    return typeof id === "number" ? `id:${id}` : `name:${normalizedCategory}`;
  }

  const idFromSelf = Number.parseInt(grade.id, 10);
  if (Number.isFinite(idFromSelf) && categoryIdToName.has(idFromSelf)) {
    return `id:${idFromSelf}`;
  }

  const normalizedTitle = normalizeCategoryLabel(grade.title);
  if (!normalizedTitle) {
    return null;
  }
  const idFromTitle = categoryNameToId.get(normalizedTitle);
  return typeof idFromTitle === "number"
    ? `id:${idFromTitle}`
    : `name:${normalizedTitle}`;
}

export function resolveCategoryWeight(
  grade: GradeItem,
  categoryWeightsById: Map<number, number>,
  categoryWeightsByName: Map<string, number>,
): number | null {
  if (typeof grade.weight === "number" && Number.isFinite(grade.weight)) {
    return grade.weight;
  }

  if (typeof grade.categoryId === "number") {
    const byId = categoryWeightsById.get(grade.categoryId);
    if (typeof byId === "number") {
      return byId;
    }
  }

  const key = normalizeCategoryLabel(grade.isOfficiallyExcluded ? grade.title : grade.category);
  if (!key) {
    return null;
  }
  return categoryWeightsByName.get(key) ?? null;
}

export function resolveItemCategoryWeight(
  grade: GradeItem,
  categoryWeightsById: Map<number, number>,
  categoryWeightsByName: Map<string, number>,
): number | null {
  if (typeof grade.categoryId === "number") {
    const byId = categoryWeightsById.get(grade.categoryId);
    if (typeof byId === "number" && Number.isFinite(byId)) {
      return byId;
    }
  }
  const key = normalizeCategoryLabel(grade.category);
  if (!key) {
    return null;
  }
  const byName = categoryWeightsByName.get(key);
  return typeof byName === "number" && Number.isFinite(byName) ? byName : null;
}

export function normalizeCategoryLabel(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.replace(/\s+/g, " ").trim().toLowerCase();
  return normalized || null;
}

export function formatCategoryPoints(children: GradeItem[]): string | undefined {
  const numeric = children.filter(
    (item) => typeof item.earned === "number" && typeof item.possible === "number",
  );
  if (numeric.length === 0) {
    return undefined;
  }
  const earned = numeric.reduce((sum, item) => sum + (item.earned ?? 0), 0);
  const possible = numeric.reduce((sum, item) => sum + (item.possible ?? 0), 0);
  if (possible <= 0) {
    return undefined;
  }
  return `${trimNumber(earned)}/${trimNumber(possible)}`;
}

export function formatCategoryWeightAchieved(
  category: GradeItem,
  categoryWeight: number | null,
): string | undefined {
  const apiScore = getUsableApiWeightedScore(category);
  if (apiScore) {
    return formatWeightedScore(apiScore);
  }

  if (
    typeof categoryWeight !== "number" ||
    !Number.isFinite(categoryWeight) ||
    categoryWeight <= 0 ||
    typeof category.scorePct !== "number" ||
    !Number.isFinite(category.scorePct)
  ) {
    return undefined;
  }

  return formatWeightedScore({
    earned: (category.scorePct / 100) * categoryWeight,
    possible: categoryWeight,
  });
}

export function sumCategoryItemWeights(children: GradeItem[]): number | null {
  const weightedChildren = children.filter(
    (item) =>
      typeof item.weight === "number" &&
      Number.isFinite(item.weight) &&
      item.weight > 0,
  );
  if (weightedChildren.length === 0) {
    return null;
  }
  return weightedChildren.reduce((sum, item) => sum + (item.weight ?? 0), 0);
}

export function formatCategorySummaryPill(
  pointsText: string | undefined,
  percentage: number | null | undefined,
): string | undefined {
  const pctText =
    typeof percentage === "number" && Number.isFinite(percentage)
      ? `${formatPercentage(percentage)}%`
      : undefined;
  if (pointsText && pctText) {
    return `${pointsText} · ${pctText}`;
  }
  return pointsText ?? pctText;
}

export function formatCategoryHeaderTitle(name: string, weight: number | null): string {
  if (typeof weight === "number" && Number.isFinite(weight) && weight > 0) {
    return `${trimNumber(weight)}% • ${name}`;
  }
  return name;
}
