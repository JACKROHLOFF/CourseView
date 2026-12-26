// Canonical Brightspace "Running Total Grade" engine.
//
// Source of truth: the structured grades table that Brightspace renders at
// /d2l/lms/grades/my_grades/main.d2l. Each row in that table already carries
// the values the LMS will use for its own calculation:
//
//   - Points          — raw score (e.g., "59 / 60")
//   - Weight Achieved — Brightspace's pre-distributed contribution to the
//                       Running Total Grade (e.g., "19.67 / 20" or "0.46 / 0.46")
//   - Grade           — the percentage shown to the student (e.g., "98.33 %")
//
// The Running Total Grade is the sum of every leaf item's "Weight Achieved"
// pair, with categories that have no graded children excluded from both
// numerator and denominator.
//
// When a gradebook publishes no per-row weights at all (pure points
// gradebooks, or synthetic API-only data), we fall back to summing raw
// earned/possible — every "graded" item still contributes, every ungraded
// item is excluded.

import type {
  GradeCategoryDefinition,
  GradeItem,
} from "@/lib/types";

export type RunningTotal = {
  earned: number;
  possible: number;
  percentage: number;
};

export type GradeRowContribution = {
  item: GradeItem;
  weightedEarned: number | null;
  weightedPossible: number | null;
  scorePct: number | null;
};

export type GradeCategorySnapshot = {
  rollup: GradeItem | null;
  category: GradeCategoryDefinition | null;
  name: string;
  /** Total category weight slot (e.g., 6 for "Quizzes" worth 6%). */
  weight: number | null;
  /** Items inside this category, in source order. */
  rows: GradeRowContribution[];
  /** Aggregated weighted earned/possible for this category. */
  weightedEarned: number;
  weightedPossible: number;
  /**
   * When a structured Brightspace category rollup shows more Weight Achieved
   * than the sum of published leaf rows (hidden/unparsed items), this is the
   * gap we keep so the category line matches Brightspace. Row contributions
   * still reflect visible items only.
   */
  rollupHiddenResidual?: {
    weightedEarned: number;
    weightedPossible: number;
  };
};

export type RunningTotalSnapshot = {
  total: RunningTotal | null;
  categories: GradeCategorySnapshot[];
  /** Standalone (non-categorised) leaf items in source order. */
  standalone: GradeRowContribution[];
};

const EPSILON = 1e-6;

// Build the current running total and table rows from published grades.
export function buildRunningTotalSnapshot(
  items: GradeItem[],
  categories: GradeCategoryDefinition[] = [],
): RunningTotalSnapshot {
  const categoriesById = new Map<number, GradeCategoryDefinition>();
  const categoriesByName = new Map<string, GradeCategoryDefinition>();
  for (const category of categories) {
    if (typeof category.id === "number") {
      categoriesById.set(category.id, category);
    }
    const key = normalizeCategoryName(category.name);
    if (key) {
      categoriesByName.set(key, category);
    }
  }

  // Group leaf items by category. Bonus items are tracked separately so they
  // can boost the numerator without inflating the denominator.
  const buckets = new Map<string, GradeItem[]>();
  const rollups = new Map<string, GradeItem>();
  const standaloneItems: GradeItem[] = [];
  const orderedKeys: string[] = [];
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (item.isCategoryRollup) {
      const key = categoryKeyFor(item, categoriesByName, /* asRollup */ true);
      if (key) {
        rollups.set(key, item);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          orderedKeys.push(key);
        }
      }
      continue;
    }

    // Officially excluded items (e.g., FinalCalculated, Final Adjusted Grade,
    // category subtotals) never participate in any running total — they're
    // aggregate rows that the LMS surfaces alongside the leaf items.
    if (item.isOfficiallyExcluded) {
      continue;
    }

    // A page item that was parsed via the loose heuristic scanner cannot be
    // trusted to be a real grade item — it might be a rubric row, a
    // "Final Adjusted Grade" row, or a category subtotal that the loose
    // parser couldn't distinguish from a leaf. Such rows would silently
    // expand the denominator. Only structured page items (from Brightspace's
    // canonical grades table) are admitted into the calculation.
    if (item.source === "page" && item.pageParseTier !== "structured") {
      continue;
    }

    // Ungraded leaf items (a teacher created the item but hasn't entered a
    // score yet) don't contribute to the running total, but we still surface
    // them as rows so the gradebook mirrors Brightspace — which lists
    // "- / 100" placeholders.
    // Bonus, exempt, and category-rule-dropped rows keep their historical
    // hidden-from-table behaviour.
    if (
      item.includedInLocalCalculation === false &&
      !isRenderableUngradedLeaf(item)
    ) {
      continue;
    }

    const key = categoryKeyFor(item, categoriesByName, false);
    if (key !== null) {
      const list = buckets.get(key) ?? [];
      list.push(item);
      buckets.set(key, list);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        orderedKeys.push(key);
      }
    } else {
      standaloneItems.push(item);
    }
  }

  const categoriesOut: GradeCategorySnapshot[] = [];
  for (const key of orderedKeys) {
    const rollup = rollups.get(key) ?? null;
    const bucket = buckets.get(key) ?? [];
    if (bucket.length === 0 && !rollup) {
      continue;
    }
    const definition = resolveCategoryDefinition(
      key,
      rollup,
      bucket,
      categoriesById,
      categoriesByName,
    );
    const snapshot = computeCategorySnapshot(rollup, bucket, definition);
    categoriesOut.push(snapshot);
  }

  const standaloneOut: GradeRowContribution[] = standaloneItems.map((item) =>
    leafContribution(item),
  );

  let earned = 0;
  let possible = 0;
  let observed = false;

  for (const category of categoriesOut) {
    if (category.category?.excludeFromFinalGrade === true) {
      continue;
    }
    if (category.weightedPossible <= EPSILON) {
      continue;
    }
    earned += category.weightedEarned;
    possible += category.weightedPossible;
    observed = true;
  }

  for (const row of standaloneOut) {
    if (
      typeof row.weightedPossible !== "number" ||
      row.weightedPossible <= EPSILON ||
      typeof row.weightedEarned !== "number"
    ) {
      continue;
    }
    earned += row.weightedEarned;
    possible += row.weightedPossible;
    observed = true;
  }

  const total: RunningTotal | null =
    observed && possible > EPSILON
      ? {
          earned,
          possible,
          percentage: (earned / possible) * 100,
        }
      : null;

  return {
    total,
    categories: categoriesOut,
    standalone: standaloneOut,
  };
}

function categoryKeyFor(
  item: GradeItem,
  categoriesByName: Map<string, GradeCategoryDefinition>,
  asRollup: boolean,
): string | null {
  if (typeof item.categoryId === "number") {
    return `id:${item.categoryId}`;
  }

  const fromCategory = normalizeCategoryName(item.category);
  if (fromCategory) {
    const definition = categoriesByName.get(fromCategory);
    return definition ? `id:${definition.id}` : `name:${fromCategory}`;
  }

  if (asRollup) {
    const fromTitle = normalizeCategoryName(item.title);
    if (fromTitle) {
      const definition = categoriesByName.get(fromTitle);
      return definition ? `id:${definition.id}` : `name:${fromTitle}`;
    }
  }

  return null;
}

function resolveCategoryDefinition(
  key: string,
  rollup: GradeItem | null,
  bucket: GradeItem[],
  categoriesById: Map<number, GradeCategoryDefinition>,
  categoriesByName: Map<string, GradeCategoryDefinition>,
): GradeCategoryDefinition | null {
  if (key.startsWith("id:")) {
    const id = Number(key.slice(3));
    if (Number.isFinite(id) && categoriesById.has(id)) {
      return categoriesById.get(id) ?? null;
    }
  }
  if (key.startsWith("name:")) {
    return categoriesByName.get(key.slice(5)) ?? null;
  }
  const sources: Array<string | null | undefined> = [
    rollup?.title,
    bucket[0]?.category,
  ];
  for (const source of sources) {
    const normalized = normalizeCategoryName(source);
    if (!normalized) continue;
    const definition = categoriesByName.get(normalized);
    if (definition) return definition;
  }
  return null;
}

function isStructuredCategoryRollup(rollup: GradeItem | null): boolean {
  return Boolean(
    rollup &&
      rollup.pageParseTier === "structured" &&
      rollup.isCategoryRollup === true &&
      typeof rollup.weightedEarned === "number" &&
      Number.isFinite(rollup.weightedEarned) &&
      typeof rollup.weightedPossible === "number" &&
      Number.isFinite(rollup.weightedPossible) &&
      rollup.weightedPossible > EPSILON,
  );
}

/** Sum of published Weight Achieved on graded leaves (excludes bonus). */
function sumPublishedLeafWeighted(items: GradeItem[]): {
  earned: number;
  possible: number;
} {
  let earned = 0;
  let possible = 0;
  for (const item of items) {
    if (item.isBonus) {
      continue;
    }
    if (!isGraded(item)) {
      continue;
    }
    const we = usableNumber(item.weightedEarned);
    const wp = usableNumber(item.weightedPossible);
    if (we !== null && wp !== null && wp > EPSILON) {
      earned += we;
      possible += wp;
    }
  }
  return { earned, possible };
}

function computeCategorySnapshot(
  rollup: GradeItem | null,
  items: GradeItem[],
  category: GradeCategoryDefinition | null,
): GradeCategorySnapshot {
  const name =
    rollup?.title ?? items[0]?.category ?? category?.name ?? "Category";
  const categoryWeight = resolveCategoryWeight(rollup, category);

  const nonBonus = items.filter((item) => !item.isBonus);
  const gradedBeforeDrops = nonBonus.filter(isGraded);
  const distribution = inferDistribution(gradedBeforeDrops, category);
  const droppedIds = selectDroppedItemIds(
    gradedBeforeDrops,
    category,
    distribution,
  );
  const graded = gradedBeforeDrops.filter((item) => !droppedIds.has(item.id));
  const mustRecomputeSlots =
    droppedIds.size > 0 ||
    graded.some(
      (item) =>
        usableNumber(item.weightedPossible) === null ||
        usableNumber(item.weightedEarned) === null,
    );

  const totalSlotForDistribution =
    categoryWeight ??
    graded.reduce(
      (sum, item) => sum + (usableNumber(item.weightedPossible) ?? 0),
      0,
    );

  const rows: GradeRowContribution[] = items.map((sourceItem) => {
    const item = droppedIds.has(sourceItem.id)
      ? {
          ...sourceItem,
          droppedByCategoryRule: true,
          includedInLocalCalculation: false,
        }
      : sourceItem;
    if (!isGraded(item)) {
      return {
        item,
        weightedEarned: null,
        weightedPossible: null,
        scorePct: null,
      };
    }

    if (item.isBonus) {
      // Bonus items lift the numerator only — possible stays 0.
      return {
        item,
        weightedEarned: bonusWeightedEarned(item),
        weightedPossible: 0,
        scorePct: typeof item.scorePct === "number" ? item.scorePct : null,
      };
    }

    if (droppedIds.has(item.id)) {
      return {
        item,
        weightedEarned: null,
        weightedPossible: null,
        scorePct:
          typeof item.scorePct === "number" ? item.scorePct : null,
      };
    }

    const publishedEarned = usableNumber(item.weightedEarned);
    const publishedPossible = usableNumber(item.weightedPossible);
    if (
      !mustRecomputeSlots &&
      publishedEarned !== null &&
      publishedPossible !== null &&
      publishedPossible > EPSILON
    ) {
      return {
        item,
        weightedEarned: publishedEarned,
        weightedPossible: publishedPossible,
        scorePct:
          typeof item.scorePct === "number"
            ? item.scorePct
            : (publishedEarned / publishedPossible) * 100,
      };
    }

    const slot = perItemSlot(
      item,
      graded,
      distribution,
      totalSlotForDistribution,
    );

    if (slot === null) {
      // Points-only gradebook fallback — sum raw earned/possible.
      return rawPointsContribution(item);
    }

    const ratio =
      typeof item.earned === "number" &&
      typeof item.possible === "number" &&
      item.possible > 0
        ? item.earned / item.possible
        : 0;

    return {
      item,
      weightedEarned: ratio * slot,
      weightedPossible: slot,
      scorePct:
        typeof item.scorePct === "number" ? item.scorePct : ratio * 100,
    };
  });

  let weightedEarned = 0;
  let weightedPossible = 0;
  for (const row of rows) {
    if (typeof row.weightedEarned === "number") {
      weightedEarned += row.weightedEarned;
    }
    if (typeof row.weightedPossible === "number") {
      weightedPossible += row.weightedPossible;
    }
  }

  let rollupHiddenResidual:
    | { weightedEarned: number; weightedPossible: number }
    | undefined;
  if (isStructuredCategoryRollup(rollup) && !mustRecomputeSlots) {
    const published = sumPublishedLeafWeighted(gradedBeforeDrops);
    const rollE = rollup!.weightedEarned as number;
    const rollP = rollup!.weightedPossible as number;
    if (
      published.possible > EPSILON &&
      rollP > published.possible + 1e-3
    ) {
      const resE = rollE - published.earned;
      const resP = rollP - published.possible;
      rollupHiddenResidual = { weightedEarned: resE, weightedPossible: resP };
      weightedEarned = rollE;
      weightedPossible = rollP;
    }
  }

  return {
    rollup,
    category,
    name,
    weight: categoryWeight,
    rows,
    weightedEarned,
    weightedPossible,
    ...(rollupHiddenResidual ? { rollupHiddenResidual } : {}),
  };
}

type DistributionKind = "equal" | "by-points" | "manual" | "unknown";

function inferDistribution(
  graded: GradeItem[],
  category: GradeCategoryDefinition | null,
): DistributionKind {
  // Brightspace's category API uses 0 for manual weights, 1 for automatic
  // distribution by points, and 2 for automatic equal distribution.
  if (category?.distributionType === 0) return "manual";
  if (category?.distributionType === 1) return "by-points";
  if (category?.distributionType === 2) return "equal";

  if (graded.length === 0) {
    return "unknown";
  }

  const slots = graded
    .map((item) => usableNumber(item.weightedPossible))
    .filter((value): value is number => value !== null);
  if (slots.length !== graded.length) {
    return "unknown";
  }

  const total = slots.reduce((sum, value) => sum + value, 0);
  if (total <= EPSILON) {
    return "unknown";
  }

  const allEqual = slots.every((value) => Math.abs(value - slots[0]) < 0.05);
  if (allEqual) {
    return "equal";
  }

  const pointsByItem = graded.map(
    (item) =>
      usableNumber(item.possible) ?? usableNumber(item.maxPoints) ?? 0,
  );
  const totalPoints = pointsByItem.reduce((sum, value) => sum + value, 0);
  if (totalPoints > 0) {
    const matchesPoints = graded.every((item, index) => {
      const expected = (pointsByItem[index] / totalPoints) * total;
      const actual = slots[index];
      return Math.abs(actual - expected) < 0.05;
    });
    if (matchesPoints) {
      return "by-points";
    }
  }

  return "manual";
}

function perItemSlot(
  item: GradeItem,
  gradedItems: GradeItem[],
  distribution: DistributionKind,
  totalCategoryWeight: number,
): number | null {
  if (item.isOfficiallyExcluded || item.isCategoryRollup) {
    return null;
  }

  if (totalCategoryWeight <= EPSILON) {
    // No category weight published — caller should fall back to raw points.
    return null;
  }

  const observedSlot = usableNumber(item.weightedPossible);

  if (distribution === "manual") {
    const explicitWeights = gradedItems.map((candidate) =>
      usableNumber(candidate.weight),
    );
    if (explicitWeights.every((weight) => weight !== null)) {
      const totalExplicitWeight = explicitWeights.reduce(
        (sum, weight) => sum + (weight ?? 0),
        0,
      );
      const itemWeight = usableNumber(item.weight);
      if (itemWeight !== null && totalExplicitWeight > EPSILON) {
        return (itemWeight / totalExplicitWeight) * totalCategoryWeight;
      }
    }
    return observedSlot;
  }

  if (distribution === "equal" || distribution === "unknown") {
    if (gradedItems.length === 0) {
      return null;
    }
    return totalCategoryWeight / gradedItems.length;
  }

  if (distribution === "by-points") {
    const totalPoints = gradedItems.reduce(
      (sum, candidate) =>
        sum +
        (usableNumber(candidate.possible) ??
          usableNumber(candidate.maxPoints) ??
          0),
      0,
    );
    if (totalPoints <= EPSILON) {
      return observedSlot;
    }
    const points =
      usableNumber(item.possible) ?? usableNumber(item.maxPoints) ?? 0;
    return (points / totalPoints) * totalCategoryWeight;
  }

  return observedSlot;
}

function selectDroppedItemIds(
  graded: GradeItem[],
  category: GradeCategoryDefinition | null,
  distribution: DistributionKind,
): Set<string> {
  const dropped = new Set<string>();
  if (!category || distribution !== "equal") {
    return dropped;
  }

  const lowest = Math.max(0, category.numberOfLowestNonBonusToDrop ?? 0);
  const highest = Math.max(0, category.numberOfHighestNonBonusToDrop ?? 0);
  if (lowest === 0 && highest === 0) {
    return dropped;
  }

  const ranked = [...graded].sort((a, b) => {
    const aRatio = gradeRatio(a);
    const bRatio = gradeRatio(b);
    if (Math.abs(aRatio - bRatio) > EPSILON) {
      return aRatio - bRatio;
    }
    const aPossible = usableNumber(a.possible) ?? Number.POSITIVE_INFINITY;
    const bPossible = usableNumber(b.possible) ?? Number.POSITIVE_INFINITY;
    return aPossible - bPossible;
  });

  for (let index = 0; index < lowest && index < ranked.length; index += 1) {
    dropped.add(ranked[index].id);
  }
  for (
    let index = 0;
    index < highest && index < ranked.length - dropped.size;
    index += 1
  ) {
    dropped.add(ranked[ranked.length - 1 - index].id);
  }
  return dropped;
}

function gradeRatio(item: GradeItem): number {
  if (
    typeof item.earned === "number" &&
    typeof item.possible === "number" &&
    item.possible > EPSILON
  ) {
    return item.earned / item.possible;
  }
  return Number.POSITIVE_INFINITY;
}

function leafContribution(item: GradeItem): GradeRowContribution {
  if (!isGraded(item)) {
    return {
      item,
      weightedEarned: null,
      weightedPossible: null,
      scorePct: null,
    };
  }

  if (item.isBonus) {
    return {
      item,
      weightedEarned: bonusWeightedEarned(item),
      weightedPossible: 0,
      scorePct: typeof item.scorePct === "number" ? item.scorePct : null,
    };
  }

  const earned = usableNumber(item.weightedEarned);
  const possible = usableNumber(item.weightedPossible);
  // Only use the published weight slot when it actually carries weight. A
  // zero denominator typically signals a points-only gradebook with the
  // weighted columns left at 0/0, in which case we must fall back to raw
  // points or this item silently disappears from the total.
  if (
    typeof earned === "number" &&
    typeof possible === "number" &&
    possible > EPSILON
  ) {
    return {
      item,
      weightedEarned: earned,
      weightedPossible: possible,
      scorePct:
        typeof item.scorePct === "number"
          ? item.scorePct
          : (earned / possible) * 100,
    };
  }

  return rawPointsContribution(item);
}

function rawPointsContribution(item: GradeItem): GradeRowContribution {
  if (
    typeof item.earned === "number" &&
    typeof item.possible === "number" &&
    item.possible > 0
  ) {
    return {
      item,
      weightedEarned: item.earned,
      weightedPossible: item.possible,
      scorePct:
        typeof item.scorePct === "number"
          ? item.scorePct
          : (item.earned / item.possible) * 100,
    };
  }

  return {
    item,
    weightedEarned: null,
    weightedPossible: null,
    scorePct: null,
  };
}

function bonusWeightedEarned(item: GradeItem): number {
  const weightedEarned = usableNumber(item.weightedEarned);
  if (weightedEarned !== null) {
    return weightedEarned;
  }
  if (typeof item.earned === "number") {
    return item.earned;
  }
  return 0;
}

// An ungraded leaf the gradebook should still list (so the student can see
// upcoming work). Aggregate rows,
// bonus, and exempt rows are intentionally excluded — they have dedicated
// handling or should stay hidden.
function isRenderableUngradedLeaf(item: GradeItem): boolean {
  return (
    item.status === "ungraded" &&
    !item.isBonus &&
    !item.isCategoryRollup &&
    !item.isOfficiallyExcluded
  );
}

function isGraded(item: GradeItem): boolean {
  if (item.status !== "graded" && item.status !== "bonus") {
    return false;
  }
  if (typeof item.earned === "number" && typeof item.possible === "number") {
    return true;
  }
  // Some items only publish weighted scores (e.g., overall categories).
  return (
    typeof item.weightedEarned === "number" &&
    typeof item.weightedPossible === "number" &&
    item.weightedPossible > 0
  );
}

function resolveCategoryWeight(
  rollup: GradeItem | null,
  category: GradeCategoryDefinition | null,
): number | null {
  const fromRollup = usableNumber(rollup?.weightedPossible);
  if (fromRollup !== null) {
    return fromRollup;
  }
  return usableNumber(category?.weight ?? null);
}

function normalizeCategoryName(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.replace(/\s+/g, " ").trim().toLowerCase();
  return normalized || null;
}

function usableNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
