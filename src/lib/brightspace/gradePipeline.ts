import type {
  GradeCategoryDefinition,
  GradeItem,
  GradeMetric,
  GradeSetupDefinition,
  GradeSummary,
} from "@/lib/types";
import { percent } from "@/lib/utils";
import {
  buildRunningTotalSnapshot,
} from "./runningTotal";

type ParsedMetric = Omit<GradeMetric, "label" | "source">;

type ParsedPageGrades = {
  items: GradeItem[];
  lmsCurrentGrade: ParsedMetric | null;
  officialFinalCalculatedGrade: ParsedMetric | null;
};

type MetricParseOptions = {
  requirePercentage?: boolean;
  maxPercentage?: number;
};

const BONUS_PATTERN = /\b(?:bonus|extra\s*credit|e\.?\s*c\.?)\b/i;
const EXEMPT_PATTERN = /\bexempt(?:ed)?\b/i;
const AGGREGATE_GRADE_PATTERN =
  /\b(?:final\s+(?:adjusted|calculated)?\s*grade|current\s+grade|overall\s+grade|course\s+grade)\b/i;
const SCORE_PATTERN = /(-|\d+(?:\.\d+)?)\s*\/\s*(-|\d+(?:\.\d+)?)/i;
const METRIC_PERCENT_PATTERN = /(\d+(?:\.\d+)?)\s*%/;

export function normalizeGrades(courseId: string, payload: any[]): GradeItem[] {
  const raw = payload ?? [];
  const structurallyDetectedRollups = findStructurallyDetectedRollups(raw);

  const items = raw.map((item) =>
    normalizeApiGradeItem(courseId, item, structurallyDetectedRollups),
  );
  return dedupeGradeItems(items);
}

export function normalizeOfficialFinalGrade(
  payload: any,
  gradeSetup?: GradeSetupDefinition | null,
): GradeMetric | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const earned = coerceNumber(payload.PointsNumerator ?? payload.pointsNumerator);
  const possible = coerceNumber(payload.PointsDenominator ?? payload.pointsDenominator);
  const weightedEarned = coerceNumber(
    payload.WeightedNumerator ?? payload.weightedNumerator,
  );
  const weightedPossible = coerceNumber(
    payload.WeightedDenominator ?? payload.weightedDenominator,
  );
  const useWeightedPair =
    gradeSetup?.gradingSystem === "Weighted" &&
    weightedEarned !== null &&
    weightedPossible !== null;
  const resolvedEarned = useWeightedPair ? weightedEarned : earned;
  const resolvedPossible = useWeightedPair ? weightedPossible : possible;
  const percentageValue =
    percent(resolvedEarned, resolvedPossible) ??
    percent(weightedEarned, weightedPossible) ??
    parsePercentage(payload.DisplayedGrade ?? payload.displayedGrade ?? null);

  if (
    earned === null &&
    possible === null &&
    weightedEarned === null &&
    weightedPossible === null &&
    percentageValue === null
  ) {
    return null;
  }

  return {
    label: "Official final calculated grade",
    percentage: percentageValue,
    earned: resolvedEarned,
    possible: resolvedPossible,
    source: "api",
  };
}

export function parseGradesPageHtml(courseId: string, html: string | null): ParsedPageGrades {
  if (!html) {
    return emptyPageGrades();
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  stripCourseViewInjectedNodes(doc);
  const items = dedupeGradeItems(collectGradeItemsFromDocument(courseId, doc));

  return {
    items,
    lmsCurrentGrade:
      findMetric(doc, /\brunning total grade\b/i, {
        maxPercentage: 100,
      }) ??
      findMetric(doc, /\bweight achieved\b/i, {
        maxPercentage: 100,
      }) ??
      findMetric(doc, /\bcurrent grade\b/i, {
        maxPercentage: 100,
      }),
    officialFinalCalculatedGrade: findMetric(doc, /\bfinal calculated grade\b/i),
  };
}

export function buildGradeSummary({
  items,
  lmsCurrentGrade,
  officialFinalCalculatedGrade,
  categories,
  gradeSetup,
  reconciliationStatus = "not-needed",
  exemptionLookupStatus = "not-needed",
}: {
  items: GradeItem[];
  lmsCurrentGrade: GradeMetric | null;
  officialFinalCalculatedGrade: GradeMetric | null;
  categories?: GradeCategoryDefinition[];
  gradeSetup?: GradeSetupDefinition | null;
  reconciliationStatus?: GradeSummary["reconciliationStatus"];
  exemptionLookupStatus?: GradeSummary["exemptionLookupStatus"];
}): GradeSummary {
  // Canonical Brightspace Running Total Grade: sums each item's pre-distributed
  // "Weight Achieved" (recovered from the rendered grades page or recomputed
  // from category metadata + raw points). This matches what Brightspace shows
  // at the top of the gradebook.
  const canonical = buildRunningTotalSnapshot(items, categories ?? []);
  const canonicalMetric: GradeMetric | null = canonical.total
    ? {
        label: "Calculated from graded items",
        percentage: canonical.total.percentage,
        earned: canonical.total.earned,
        possible: canonical.total.possible,
        source: "local",
      }
    : null;

  // Conservative fallbacks. The simple leaf sum can never be "wrong" in the
  // sense of randomly dropping items — it sums every included leaf as-is. The
  // category-aware and weighted-running calculators are kept for API-only
  // gradebooks that don't expose per-row Weight Achieved values.
  let fallbacks: [GradeMetric | null, GradeMetric | null, GradeMetric | null] | undefined;
  const fallbackGrade = (official: GradeMetric | null) => {
    fallbacks ??= [
      calculateLocalGrade(items),
      categories && categories.length > 0 ? calculateLocalGradeWithCategories(items, categories) : null,
      calculateWeightedRunningGrade(items, categories ?? []),
    ];
    return chooseLocalGrade(...fallbacks, official);
  };

  const localCalculationUnsupported = !localCalculationIsSupported(
    gradeSetup,
    canonical,
    items,
  );
  const localCalculatedGrade = localCalculationUnsupported
    ? null
    : canonicalMetric ??
      fallbackGrade(officialFinalCalculatedGrade);

  const warning = buildMismatchWarning(
    localCalculatedGrade,
    officialFinalCalculatedGrade,
  );

  const preferred =
    officialFinalCalculatedGrade ?? lmsCurrentGrade ?? localCalculatedGrade;
  // Nothing official and nothing verified, but graded rows exist: offer a
  // clearly-labelled estimate instead of a blank. Formula gradebooks are
  // skipped because their totals do not follow from the rows at all.
  const estimateSource =
    preferred ||
    gradeSetup?.gradingSystem === "Formula" ||
    items.some((item) => item.gradeObjectType === 6)
      ? null
      : canonicalMetric ??
        fallbackGrade(null);
  const estimatedGrade: GradeMetric | null =
    estimateSource && estimateSource.percentage !== null
      ? { ...estimateSource, label: "Estimated from graded items" }
      : null;

  return {
    preferred,
    estimatedGrade,
    lmsCurrentGrade,
    localCalculatedGrade,
    officialFinalCalculatedGrade,
    warning,
    reconciliationStatus,
    exemptionLookupStatus,
  };
}

function localCalculationIsSupported(
  setup: GradeSetupDefinition | null | undefined,
  baseline: ReturnType<typeof buildRunningTotalSnapshot>,
  items: GradeItem[],
): boolean {
  // `null` means the production setup request failed. `undefined` is retained
  // for isolated callers/tests that predate setup metadata.
  if (setup === null) return false;
  if (setup?.gradingSystem === "Formula" || setup?.isNullGradeZero === true) {
    return false;
  }
  if (items.some((item) => item.gradeObjectType === 5 || item.gradeObjectType === 6)) {
    return false;
  }
  if (setup?.gradingSystem !== "Weighted") {
    return true;
  }

  for (const category of baseline.categories) {
    if (category.category?.excludeFromFinalGrade === true) continue;
    for (const row of category.rows) {
      const item = row.item;
      if (item.status !== "graded" || item.isOfficiallyExcluded) continue;
      if (item.isBonus) {
        if (typeof item.weightedEarned !== "number") return false;
        continue;
      }
      const hasPublishedWeight =
        typeof item.weightedEarned === "number" &&
        typeof item.weightedPossible === "number" &&
        item.weightedPossible > 0;
      if (hasPublishedWeight) continue;
      const definition = category.category;
      if (
        !definition ||
        typeof category.weight !== "number" ||
        category.weight <= 0 ||
        ![0, 1, 2].includes(definition.distributionType ?? -1) ||
        (definition.distributionType === 0 && typeof item.weight !== "number")
      ) {
        return false;
      }
    }
  }

  return baseline.standalone.every((row) => {
    const item = row.item;
    if (item.status !== "graded" || item.isOfficiallyExcluded) return true;
    if (item.isBonus) return typeof item.weightedEarned === "number";
    return (
      typeof item.weightedEarned === "number" &&
      typeof item.weightedPossible === "number" &&
      item.weightedPossible > 0
    );
  });
}

// Picks whichever local candidate is the best match for the official total.
// Rules:
//   1. If there's an official percentage, prefer whichever local candidate
//      is closer to it (within reason) — the category-aware calc is more
//      accurate when categories/drops matter, but can also be WRONG when
//      schema metadata is incomplete or CategoryIds don't match. The simple
//      leaf sum is conservative and almost always close.
//   2. If there's no official to compare against, prefer the category-aware
//      total when it's available (it understands drop-lowest / caps).
//   3. If one candidate is null, use the other.
function chooseLocalGrade(
  simple: GradeMetric | null,
  categoryAware: GradeMetric | null,
  weightedRunning: GradeMetric | null,
  official: GradeMetric | null,
): GradeMetric | null {
  const candidates = [weightedRunning, categoryAware, simple].filter(
    (candidate): candidate is GradeMetric => Boolean(candidate),
  );
  if (!candidates.length) return null;

  if (official && typeof official.percentage === "number") {
    // If Brightspace gives explicit points (earned/possible), use those first
    // to decide which local candidate is more trustworthy. This prevents
    // "percentage-close but point-wrong" picks such as 75.36/78 vs official
    // 83/86 (where denominator is clearly off despite a small % delta).
    const officialEarned = official.earned;
    const officialPossible = official.possible;

    const hasOfficialPoints =
      typeof officialEarned === "number" && typeof officialPossible === "number";

    if (hasOfficialPoints) {
      const pointDistance = (candidate: GradeMetric) => {
        if (
          typeof candidate.earned !== "number" ||
          typeof candidate.possible !== "number"
        ) {
          return Number.POSITIVE_INFINITY;
        }
        const earned = candidate.earned;
        const possible = candidate.possible;
        const earnedDelta = Math.abs(earned - (officialEarned as number));
        const possibleDelta = Math.abs(possible - (officialPossible as number));
        // Denominator mismatch is usually the primary correctness failure, so
        // weight it a bit more heavily than numerator drift.
        return earnedDelta + possibleDelta * 2;
      };

      const sortedByPoints = [...candidates].sort(
        (a, b) => pointDistance(a) - pointDistance(b),
      );
      const best = sortedByPoints[0];
      const second = sortedByPoints[1];
      if (
        best &&
        (!second || Math.abs(pointDistance(best) - pointDistance(second)) > 1e-9)
      ) {
        return best;
      }
      // If point distance ties, break the tie by percentage.
    }

    return [...candidates].sort((a, b) => {
      const aDelta =
        typeof a.percentage === "number"
          ? Math.abs(a.percentage - official.percentage!)
          : Number.POSITIVE_INFINITY;
      const bDelta =
        typeof b.percentage === "number"
          ? Math.abs(b.percentage - official.percentage!)
          : Number.POSITIVE_INFINITY;
      return aDelta - bDelta;
    })[0];
  }

  return weightedRunning ?? categoryAware ?? simple;
}

// -----------------------------------------------------------------------------
// Grade-object schema + category metadata integration
// -----------------------------------------------------------------------------

export function normalizeGradeCategories(payload: any): GradeCategoryDefinition[] {
  const list = unwrapList(payload);
  const categories: GradeCategoryDefinition[] = [];
  for (const entry of list) {
    const id = coerceNumber(entry?.Id ?? entry?.id);
    if (typeof id !== "number") {
      continue;
    }
    categories.push({
      id,
      name: String(entry?.Name ?? entry?.name ?? "Category"),
      weight: coerceNumber(entry?.Weight ?? entry?.weight),
      maxPoints: coerceNumber(entry?.MaxPoints ?? entry?.maxPoints),
      autoPoints:
        typeof (entry?.AutoPoints ?? entry?.autoPoints) === "boolean"
          ? (entry?.AutoPoints ?? entry?.autoPoints)
          : null,
      canExceedMax:
        (entry?.CanExceedMax ?? entry?.canExceedMax ?? null) === true,
      excludeFromFinalGrade:
        (entry?.ExcludeFromFinalGrade ?? entry?.excludeFromFinalGrade ?? null) ===
        true,
      numberOfLowestNonBonusToDrop: coerceNumber(
        entry?.NumberOfLowestNonBonusToDrop ??
          entry?.numberOfLowestNonBonusToDrop ??
          entry?.NumberOfLowestToDrop ??
          entry?.numberOfLowestToDrop ??
          entry?.NumLowestGradesToDrop ??
          entry?.numLowestGradesToDrop,
      ),
      numberOfHighestNonBonusToDrop: coerceNumber(
        entry?.NumberOfHighestNonBonusToDrop ??
          entry?.numberOfHighestNonBonusToDrop ??
          entry?.NumberOfHighestToDrop ??
          entry?.numberOfHighestToDrop ??
          entry?.NumHighestGradesToDrop ??
          entry?.numHighestGradesToDrop,
      ),
      distributionType: coerceNumber(
        entry?.WeightDistributionType ??
          entry?.weightDistributionType ??
          entry?.DistributionType ??
          entry?.distributionType,
      ),
    });
  }
  return categories;
}

export function normalizeGradeSetup(payload: any): GradeSetupDefinition | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const rawSystem = String(
    payload.GradingSystem ?? payload.gradingSystem ?? "",
  ).trim();
  const gradingSystem: GradeSetupDefinition["gradingSystem"] =
    rawSystem === "Points" || rawSystem === "Weighted" || rawSystem === "Formula"
      ? rawSystem
      : "Unknown";
  const rawNullGradeZero =
    payload.IsNullGradeZero ?? payload.isNullGradeZero ?? null;
  return {
    gradingSystem,
    isNullGradeZero:
      typeof rawNullGradeZero === "boolean" ? rawNullGradeZero : null,
  };
}

// Enriches value-items (from myGradeValues) with *structural* metadata from
// the /grades/ schema endpoint: the authoritative CategoryId, MaxPoints, and
// Weight. The value endpoint exposes current scores but not the schema-level
// relationships we need for category-aware calculation.
//
// We deliberately avoid broad schema status propagation here:
//
// - CanExceedMaxPoints is commonly true on ordinary items (instructors want
//   the option to grant > 100 %) — it is NOT a bonus marker.
// - ExcludeFromFinalGradeCalculation is honored only on an exact ID match;
//   title-only schema matches are too ambiguous for a destructive exclusion.
// - IsBonus is only honored on exact ID matches. Title-only schema matches can
//   be ambiguous in courses that reuse names like "Week 1".
//
// Status flags are still computed from the value item itself via inferBonus /
// inferOfficiallyExcluded, which handle reliable text + type-code signals.
export function applyGradeObjectMetadata(
  items: GradeItem[],
  gradeObjectsPayload: any,
): GradeItem[] {
  const index = indexGradeObjects(gradeObjectsPayload);
  if (index.size === 0) {
    return items;
  }

  return items.map((item) => {
    const idMeta = index.get(normalizeIdKey(item.id));
    const meta = idMeta ?? index.get(normalizeTitleKey(item.title));
    if (!meta) {
      return item;
    }

    const isBonus = idMeta?.isBonus === true ? true : item.isBonus;
    const isCategoryRollup =
      idMeta?.isCategoryRollup === true ? true : item.isCategoryRollup ?? false;
    const isOfficiallyExcluded =
      isCategoryRollup ||
      (item.isOfficiallyExcluded ?? false) ||
      idMeta?.excludeFromFinalGradeCalculation === true;
    const status =
      isBonus && item.status !== "exempt" ? "bonus" : item.status;

    return {
      ...item,
      categoryId: meta.categoryId ?? item.categoryId ?? null,
      // Keep the value-side `possible` sum untouched. MaxPoints from schema
      // is used by the category-aware calculator for category caps, not to
      // rewrite individual item denominators (which would drift the simple
      // leaf sum away from what the student actually sees on the page).
      maxPoints: item.maxPoints ?? meta.maxPoints ?? item.possible ?? null,
      weight: item.weight ?? meta.weight ?? null,
      gradeObjectType:
        item.gradeObjectType ?? meta.gradeObjectType ?? null,
      status,
      isBonus,
      isCategoryRollup,
      isOfficiallyExcluded,
      includedInLocalCalculation: isIncludedInLocalCalculation({
        status,
        isBonus,
        isOfficiallyExcluded,
        earned: item.earned ?? null,
        possible: item.possible ?? null,
      }),
    };
  });
}

// -----------------------------------------------------------------------------
// Category-aware local calculation
// -----------------------------------------------------------------------------

export function calculateLocalGradeWithCategories(
  items: GradeItem[],
  categories: GradeCategoryDefinition[],
): GradeMetric | null {
  // Split items into standalone (no category) and per-category buckets.
  // We consider an item "countable for grade" if it's API-sourced, graded,
  // has numeric earned/possible > 0, and isn't flagged bonus/excluded.
  const countable = items.filter((item) => isCountableForLocalGrade(item));
  if (!countable.length) {
    return null;
  }

  const categoriesById = new Map<number, GradeCategoryDefinition>();
  for (const cat of categories) {
    if (!cat.excludeFromFinalGrade) {
      categoriesById.set(cat.id, cat);
    }
  }

  const standalone: GradeItem[] = [];
  const byCategory = new Map<number, GradeItem[]>();
  for (const item of countable) {
    const categoryId =
      typeof item.categoryId === "number" ? item.categoryId : null;
    if (categoryId !== null && categoriesById.has(categoryId)) {
      const bucket = byCategory.get(categoryId) ?? [];
      bucket.push(item);
      byCategory.set(categoryId, bucket);
    } else {
      standalone.push(item);
    }
  }

  // Per-category subtotal honouring drop-lowest + MaxPoints caps.
  type Subtotal = { earned: number; possible: number; weight: number | null };
  const subtotals: Subtotal[] = [];

  for (const [categoryId, bucket] of byCategory.entries()) {
    const category = categoriesById.get(categoryId)!;
    const keep = applyDropRules(bucket, category);
    const rawEarned = keep.reduce((a, it) => a + (it.earned ?? 0), 0);
    const rawPossible = keep.reduce((a, it) => a + (it.possible ?? 0), 0);
    if (rawPossible <= 0) continue;

    // If the category has an explicit MaxPoints cap different from the raw
    // possible-point sum, scale the category subtotal to its MaxPoints. This
    // is what D2L does under the hood: each category has a fixed weight in
    // the course total, regardless of how many leaf points the instructor
    // decides to configure.
    let catEarned = rawEarned;
    let catPossible = rawPossible;
    if (
      typeof category.maxPoints === "number" &&
      category.maxPoints > 0 &&
      Math.abs(category.maxPoints - rawPossible) > 1e-6
    ) {
      const ratio = rawEarned / rawPossible;
      catEarned = ratio * category.maxPoints;
      catPossible = category.maxPoints;
    }

    subtotals.push({
      earned: catEarned,
      possible: catPossible,
      weight: category.weight ?? null,
    });
  }

  for (const item of standalone) {
    subtotals.push({
      earned: item.earned ?? 0,
      possible: item.possible ?? 0,
      weight: null,
    });
  }

  // If ANY subtotal has an explicit weight > 0 we treat the course as a
  // weighted-category gradebook: each category contributes weight × (earned
  // pct) and the grade is that weighted average (normalised to 100).
  const hasWeights = subtotals.some(
    (s) => typeof s.weight === "number" && s.weight > 0,
  );

  if (hasWeights) {
    let weightedEarned = 0;
    let weightedPossible = 0;
    for (const s of subtotals) {
      if (s.possible <= 0) continue;
      const pct = s.earned / s.possible;
      const weight = typeof s.weight === "number" && s.weight > 0 ? s.weight : 0;
      if (weight === 0) continue;
      weightedEarned += weight * pct;
      weightedPossible += weight;
    }
    if (weightedPossible <= 0) {
      return null;
    }
    const percentageValue = (weightedEarned / weightedPossible) * 100;
    return {
      label: "Calculated from graded items",
      percentage: percentageValue,
      earned: null,
      possible: null,
      source: "local",
    };
  }

  // Points-based total: sum the (possibly capped) category subtotals and the
  // standalone items.
  const earned = subtotals.reduce((a, s) => a + s.earned, 0);
  const possible = subtotals.reduce((a, s) => a + s.possible, 0);
  if (possible <= 0) {
    return null;
  }
  const percentageValue = (earned / possible) * 100;
  return {
    label: "Calculated from graded items",
    percentage: percentageValue,
    earned,
    possible,
    source: "local",
  };
}

export function calculateWeightedRunningGrade(
  items: GradeItem[],
  categories: GradeCategoryDefinition[],
): GradeMetric | null {
  const categoryContexts = buildWeightedCategoryContexts(items, categories);
  const consumed = new Set<string>();
  let earned = 0;
  let possible = 0;
  let usedWeightedContribution = false;

  for (const context of categoryContexts) {
    const contribution = calculateWeightedCategoryContribution(context);
    if (!contribution) {
      continue;
    }

    earned += contribution.earned;
    possible += contribution.possible;
    usedWeightedContribution = true;
    consumed.add(context.parent.id);
    for (const child of context.children) {
      consumed.add(child.id);
    }
  }

  for (const item of items) {
    if (consumed.has(item.id)) {
      continue;
    }
    if (!isCountableForWeightedRunningGrade(item)) {
      continue;
    }

    const contribution = weightedContributionForItem(item);
    if (!contribution) {
      continue;
    }

    earned += contribution.earned;
    possible += contribution.possible;
    usedWeightedContribution = true;
  }

  if (!usedWeightedContribution || possible <= 0) {
    return null;
  }

  return {
    label: "Calculated from graded items",
    percentage: (earned / possible) * 100,
    earned,
    possible,
    source: "local",
  };
}

function applyDropRules(
  bucket: GradeItem[],
  category: GradeCategoryDefinition,
): GradeItem[] {
  const dropLowest = category.numberOfLowestNonBonusToDrop ?? 0;
  const dropHighest = category.numberOfHighestNonBonusToDrop ?? 0;
  if ((dropLowest ?? 0) <= 0 && (dropHighest ?? 0) <= 0) {
    return bucket;
  }

  const nonBonus = bucket.filter((item) => !item.isBonus);
  // Rank by ratio (earned/possible) — D2L drops the lowest-scoring items by
  // percentage, not by raw point value. In ties, smaller denominator first
  // (least impactful first).
  const sorted = [...nonBonus].sort((a, b) => {
    const ra = (a.earned ?? 0) / Math.max(a.possible ?? 1, 1e-9);
    const rb = (b.earned ?? 0) / Math.max(b.possible ?? 1, 1e-9);
    return ra - rb;
  });

  const droppedIds = new Set<string>();
  for (let i = 0; i < (dropLowest ?? 0) && i < sorted.length; i++) {
    droppedIds.add(sorted[i].id);
  }
  for (
    let i = 0;
    i < (dropHighest ?? 0) && i < sorted.length - droppedIds.size;
    i++
  ) {
    droppedIds.add(sorted[sorted.length - 1 - i].id);
  }

  // Mark dropped items (so the UI can surface it) without mutating the input.
  const annotated = bucket.map((item) =>
    droppedIds.has(item.id)
      ? { ...item, droppedByCategoryRule: true, includedInLocalCalculation: false }
      : item,
  );
  return annotated.filter((item) => !droppedIds.has(item.id));
}

type WeightedCategoryContext = {
  key: string;
  parent: GradeItem;
  category: GradeCategoryDefinition | null;
  children: GradeItem[];
};

function buildWeightedCategoryContexts(
  items: GradeItem[],
  categories: GradeCategoryDefinition[],
): WeightedCategoryContext[] {
  const categoriesById = new Map<number, GradeCategoryDefinition>();
  const categoryNameToId = new Map<string, number>();
  for (const category of categories) {
    categoriesById.set(category.id, category);
    const key = normalizeCategoryKey(category.name);
    if (key) {
      categoryNameToId.set(key, category.id);
    }
  }

  const parents = items.filter(
    (item) => item.isCategoryRollup === true && !item.isBonus,
  );
  const contexts: WeightedCategoryContext[] = [];
  for (const parent of parents) {
    const key = weightedCategoryKey(parent, categoryNameToId);
    if (!key) {
      continue;
    }

    const titleKey = normalizeCategoryKey(parent.title);
    const categoryIdFromTitle = titleKey ? categoryNameToId.get(titleKey) : undefined;
    const category =
      typeof parent.categoryId === "number"
        ? categoriesById.get(parent.categoryId) ?? null
        : typeof categoryIdFromTitle === "number"
          ? categoriesById.get(categoryIdFromTitle) ?? null
          : null;
    const children = items.filter(
      (item) =>
        item.id !== parent.id &&
        item.isCategoryRollup !== true &&
        !item.isOfficiallyExcluded &&
        !item.isBonus &&
        weightedCategoryKey(item, categoryNameToId) === key &&
        isPotentialWeightedCategoryChild(item),
    );

    if (children.length === 0 && !hasUsableWeightedPossible(parent)) {
      continue;
    }

    contexts.push({ key, parent, category, children });
  }

  return contexts;
}

function calculateWeightedCategoryContribution(
  context: WeightedCategoryContext,
): { earned: number; possible: number } | null {
  const includedChildren = context.children.filter(
    (item) =>
      item.status === "graded" &&
      typeof item.earned === "number" &&
      typeof item.possible === "number" &&
      item.possible > 0,
  );
  const categoryWeight =
    usablePositiveNumber(context.parent.weightedPossible) ??
    usablePositiveNumber(context.parent.weight) ??
    usablePositiveNumber(context.category?.weight ?? null);

  if (categoryWeight !== null && includedChildren.length > 0) {
    const childWeights = resolveWeightedCategoryChildWeights(
      includedChildren,
      categoryWeight,
    );
    const totalChildWeight = childWeights.reduce((sum, item) => sum + item.weight, 0);
    if (totalChildWeight > 0) {
      const earned = childWeights.reduce((sum, entry) => {
        const ratio =
          typeof entry.item.earned === "number" &&
          typeof entry.item.possible === "number" &&
          entry.item.possible > 0
            ? entry.item.earned / entry.item.possible
            : 0;
        return sum + ratio * (entry.weight / totalChildWeight) * categoryWeight;
      }, 0);

      return {
        earned,
        possible: categoryWeight,
      };
    }
  }

  if (hasValidWeightedScore(context.parent)) {
    return {
      earned: context.parent.weightedEarned as number,
      possible: context.parent.weightedPossible as number,
    };
  }

  return null;
}

function resolveWeightedCategoryChildWeights(
  children: GradeItem[],
  categoryWeight: number,
): Array<{ item: GradeItem; weight: number }> {
  const explicit = children
    .map((item) => ({
      item,
      weight: usablePositiveNumber(item.weight) ?? null,
    }))
    .filter((entry): entry is { item: GradeItem; weight: number } => entry.weight !== null);
  if (explicit.length === children.length && explicit.length > 0) {
    return explicit;
  }

  const rawPossible = children
    .map((item) => ({
      item,
      weight:
        usablePositiveNumber(item.possible ?? null) ??
        usablePositiveNumber(item.outOf ?? null) ??
        usablePositiveNumber(item.maxPoints ?? null) ??
        null,
    }))
    .filter((entry): entry is { item: GradeItem; weight: number } => entry.weight !== null);
  if (rawPossible.length === children.length && rawPossible.length > 0) {
    return rawPossible;
  }

  const weightedPossible = children
    .map((item) => ({
      item,
      weight: usablePositiveNumber(item.weightedPossible ?? null) ?? null,
    }))
    .filter((entry): entry is { item: GradeItem; weight: number } => entry.weight !== null);
  if (weightedPossible.length === children.length && weightedPossible.length > 0) {
    return weightedPossible;
  }

  return children.map((item) => ({
    item,
    weight: categoryWeight / Math.max(children.length, 1),
  }));
}

function weightedContributionForItem(
  item: GradeItem,
): { earned: number; possible: number } | null {
  if (
    typeof item.earned !== "number" ||
    typeof item.possible !== "number" ||
    item.possible <= 0
  ) {
    return null;
  }

  const weightedPossible =
    usablePositiveNumber(item.weightedPossible ?? null) ??
    usablePositiveNumber(item.weight ?? null);
  if (weightedPossible === null) {
    return null;
  }

  return {
    earned: (item.earned / item.possible) * weightedPossible,
    possible: weightedPossible,
  };
}

function isCountableForWeightedRunningGrade(item: GradeItem): boolean {
  if (item.isCategoryRollup === true) {
    return false;
  }
  return isIncludedInLocalCalculation({
    status: item.status,
    isBonus: item.isBonus,
    isOfficiallyExcluded: item.isOfficiallyExcluded ?? false,
    earned: item.earned ?? null,
    possible: item.possible ?? null,
  });
}

function isPotentialWeightedCategoryChild(item: GradeItem): boolean {
  const possible = item.possible ?? item.outOf ?? item.maxPoints ?? null;
  return typeof possible === "number" && Number.isFinite(possible) && possible > 0;
}

function hasUsableWeightedPossible(item: GradeItem): boolean {
  return usablePositiveNumber(item.weightedPossible ?? item.weight ?? null) !== null;
}

function usablePositiveNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function weightedCategoryKey(
  item: Pick<GradeItem, "categoryId" | "category" | "title" | "isCategoryRollup">,
  categoryNameToId: Map<string, number>,
): string | null {
  if (typeof item.categoryId === "number") {
    return `id:${item.categoryId}`;
  }

  const categoryKey = normalizeCategoryKey(item.category);
  if (categoryKey) {
    const id = categoryNameToId.get(categoryKey);
    return typeof id === "number" ? `id:${id}` : `name:${categoryKey}`;
  }

  if (item.isCategoryRollup) {
    const titleKey = normalizeCategoryKey(item.title);
    if (!titleKey) {
      return null;
    }
    const id = categoryNameToId.get(titleKey);
    return typeof id === "number" ? `id:${id}` : `name:${titleKey}`;
  }

  return null;
}

type GradeObjectMeta = {
  categoryId: number | null;
  maxPoints: number | null;
  weight: number | null;
  isBonus: boolean;
  isCategoryRollup: boolean;
  excludeFromFinalGradeCalculation: boolean;
  gradeObjectType: number | null;
};

function indexGradeObjects(payload: any): Map<string, GradeObjectMeta> {
  const list = unwrapList(payload);
  const index = new Map<string, GradeObjectMeta>();
  for (const obj of list) {
    const meta: GradeObjectMeta = {
      categoryId: coerceNumber(obj?.CategoryId ?? obj?.categoryId),
      maxPoints: coerceNumber(obj?.MaxPoints ?? obj?.maxPoints),
      weight: coerceNumber(obj?.Weight ?? obj?.weight),
      isBonus: (obj?.IsBonus ?? obj?.isBonus ?? null) === true,
      isCategoryRollup: inferCategoryRollup(obj, String(obj?.Name ?? obj?.name ?? ""), undefined, false),
      excludeFromFinalGradeCalculation:
        (obj?.ExcludeFromFinalGradeCalculation ??
          obj?.excludeFromFinalGradeCalculation ??
          null) === true,
      gradeObjectType: coerceNumber(
        obj?.GradeObjectType ?? obj?.gradeObjectType,
      ),
    };
    const id = coerceNumber(obj?.Id ?? obj?.id);
    if (typeof id === "number") {
      index.set(normalizeIdKey(String(id)), meta);
    }
    const name = obj?.Name ?? obj?.name;
    if (typeof name === "string") {
      index.set(normalizeTitleKey(name), meta);
    }
  }
  return index;
}

function normalizeIdKey(id: string): string {
  return `id:${id}`;
}
function normalizeTitleKey(title: string): string {
  return `title:${slugify(title)}`;
}

function unwrapList(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.Items)) return payload.Items;
  if (payload && Array.isArray(payload.items)) return payload.items;
  return [];
}

function findStructurallyDetectedRollups(raw: any[]): Set<string> {
  const categorySums = new Map<
    string,
    { earned: number; possible: number; count: number }
  >();

  for (const item of raw) {
    const categoryKey = normalizeCategoryKey(
      item?.CategoryName ?? item?.categoryName ?? null,
    );
    if (!categoryKey) {
      continue;
    }

    const earned = coerceNumber(
      item?.PointsNumerator ?? item?.pointsNumerator ?? item?.Score ?? item?.score,
    );
    const possible = coerceNumber(
      item?.PointsDenominator ??
        item?.pointsDenominator ??
        item?.MaxPoints ??
        item?.maxPoints,
    );
    if (typeof earned !== "number" || typeof possible !== "number") {
      continue;
    }

    const current = categorySums.get(categoryKey) ?? {
      earned: 0,
      possible: 0,
      count: 0,
    };
    current.earned += earned;
    current.possible += possible;
    current.count += 1;
    categorySums.set(categoryKey, current);
  }

  const rollups = new Set<string>();
  for (const item of raw) {
    const title = String(
      item?.GradeObjectName ?? item?.Name ?? item?.name ?? "",
    );
    const titleKey = normalizeCategoryKey(title);
    if (!titleKey) {
      continue;
    }

    const categoryKey = normalizeCategoryKey(
      item?.CategoryName ?? item?.categoryName ?? null,
    );
    if (categoryKey === titleKey) {
      continue;
    }

    const sum = categorySums.get(titleKey);
    if (!sum || sum.count === 0) {
      continue;
    }

    const earned = coerceNumber(
      item?.PointsNumerator ?? item?.pointsNumerator ?? item?.Score ?? item?.score,
    );
    const possible = coerceNumber(
      item?.PointsDenominator ??
        item?.pointsDenominator ??
        item?.MaxPoints ??
        item?.maxPoints,
    );

    if (
      typeof earned === "number" &&
      typeof possible === "number" &&
      numbersClose(earned, sum.earned) &&
      numbersClose(possible, sum.possible)
    ) {
      const id = String(item?.GradeObjectIdentifier ?? item?.Id ?? item?.id ?? title);
      rollups.add(normalizeIdKey(id));
    }
  }

  return rollups;
}

/** Stable string for earned/possible in duplicate-merge fingerprints. */
function fingerprintPointsToken(n: number): string {
  return String(Math.round(n * 1e6) / 1e6);
}

function assignmentTitleContentKey(item: GradeItem): string {
  const titleRaw =
    typeof item.title === "string"
      ? item.title
      : typeof item.name === "string"
        ? item.name
        : "";
  const cleanedTitle = titleRaw.replace(
    /\b(?:exempt(?:ed)?|bonus|extra\s*credit)\b/gi,
    " ",
  );
  return slugify(cleanedTitle);
}

function assignmentCategoryContentKey(item: GradeItem): string {
  const catNorm = normalizeCategoryKey(item.category);
  return catNorm ? slugify(catNorm) : "__nocat__";
}

function hasFinitePositivePointsPair(item: GradeItem): boolean {
  const earned = item.earned;
  const possible = item.possible;
  return (
    typeof earned === "number" &&
    Number.isFinite(earned) &&
    typeof possible === "number" &&
    Number.isFinite(possible) &&
    possible > 0
  );
}

/**
 * Assignment **content** only for API-vs-structured duplicate detection — not
 * mergeKey (title||id), gradeIdentityKey, source, row ids, or weighted fields.
 * Category is slugified after normalize so page vs API wording differences
 * still line up when possible.
 */
function assignmentDuplicateContentFingerprint(item: GradeItem): string | null {
  if (!hasFinitePositivePointsPair(item)) {
    return null;
  }
  const earned = item.earned as number;
  const possible = item.possible as number;
  const titleKey = assignmentTitleContentKey(item);
  const catKey = assignmentCategoryContentKey(item);
  return `${titleKey}|${catKey}|${fingerprintPointsToken(earned)}|${fingerprintPointsToken(possible)}`;
}

/** Title + raw points only (no category). Used when full fingerprint misses due to category text drift. */
function assignmentTitlePointsFingerprint(item: GradeItem): string | null {
  if (!hasFinitePositivePointsPair(item)) {
    return null;
  }
  const earned = item.earned as number;
  const possible = item.possible as number;
  return `${assignmentTitleContentKey(item)}|${fingerprintPointsToken(earned)}|${fingerprintPointsToken(possible)}`;
}

function isStructuredLeafForApiDedupe(item: GradeItem): boolean {
  return (
    item.pageParseTier === "structured" &&
    item.isCategoryRollup !== true &&
    hasFinitePositivePointsPair(item)
  );
}

/**
 * Patch 1 (IR-210): fingerprint for structured page leaves that can shadow
 * duplicate API rows.
 */
function structuredPageLeafDuplicateFingerprint(item: GradeItem): string | null {
  if (!isStructuredLeafForApiDedupe(item)) {
    return null;
  }
  return assignmentDuplicateContentFingerprint(item);
}

/** Same content fingerprint for unmatched API rows in merge step 2. */
function unmatchedApiDuplicateFingerprint(item: GradeItem): string | null {
  if (item.source !== "api" || item.isCategoryRollup === true) {
    return null;
  }
  return assignmentDuplicateContentFingerprint(item);
}

function unmatchedApiTitlePointsFingerprint(item: GradeItem): string | null {
  if (item.source !== "api" || item.isCategoryRollup === true) {
    return null;
  }
  return assignmentTitlePointsFingerprint(item);
}

export function mergeGradeItems(apiItems: GradeItem[], pageItems: GradeItem[]): GradeItem[] {
  // Trust ordering:
  //
  // 1. Structured page rows (parsed from Brightspace's real
  //    /d2l/lms/grades/my_grades table) ARE canonical for which items appear
  //    in the gradebook AND for the pre-distributed "Weight Achieved" values
  //    that feed the Running Total Grade. These rows go into the merged
  //    output unchanged, with the API matched in only for stable
  //    `categoryId` / `MaxPoints` / schema-level bonus and excluded flags.
  //
  // 2. Loose page rows (the heuristic fallback that fires when no structured
  //    table is present) are NOT canonical. They commonly pick up rubric
  //    rows, category subtotals, and adjusted-grade lines. They are used
  //    only to override status (e.g., per-student exempt or bonus marks) on
  //    matching API items — never to expand the set of items.
  //
  // 3. API items that aren't covered by a structured page row still appear
  //    in the merged output. This handles gradebooks rendered via a
  //    non-table widget where the structured parser didn't find anything.

  const merged = new Map<string, GradeItem>();
  const apiByTitle = new Map<string, GradeItem[]>();
  for (const item of apiItems) {
    const key = mergeKey(item);
    const matches = apiByTitle.get(key);
    if (matches) matches.push(item);
    else apiByTitle.set(key, [item]);
  }
  const consumedApiKeys = new Set<string>();
  const structuredPageItems = pageItems.filter(
    (item) => item.pageParseTier === "structured",
  );
  const loosePageItems = pageItems.filter(
    (item) => item.pageParseTier !== "structured",
  );

  // 1. Structured page rows first. Each becomes a row in the merged output.
  for (const pageItem of structuredPageItems) {
    const apiMatch = findUnambiguousApiPageMatch(apiByTitle, pageItem);
    if (apiMatch) {
      consumedApiKeys.add(gradeIdentityKey(apiMatch));
      merged.set(gradeIdentityKey(pageItem), enrichPageWithApi(pageItem, apiMatch));
    } else {
      merged.set(gradeIdentityKey(pageItem), {
        ...pageItem,
        includedInLocalCalculation: pageRowCountsForLocal(pageItem),
      });
    }
  }

  const structuredLeafDuplicateFingerprints = new Set<string>();
  const structuredTitlePointsCounts = new Map<string, number>();
  for (const row of merged.values()) {
    const fp = structuredPageLeafDuplicateFingerprint(row);
    if (fp) {
      structuredLeafDuplicateFingerprints.add(fp);
    }
    if (isStructuredLeafForApiDedupe(row)) {
      const tp = assignmentTitlePointsFingerprint(row);
      if (tp) {
        structuredTitlePointsCounts.set(tp, (structuredTitlePointsCounts.get(tp) ?? 0) + 1);
      }
    }
  }

  // 2. API items that did not match a structured page row.
  for (const apiItem of apiItems) {
    const apiKey = gradeIdentityKey(apiItem);
    if (consumedApiKeys.has(apiKey) || merged.has(apiKey)) {
      continue;
    }
    const apiFp = unmatchedApiDuplicateFingerprint(apiItem);
    if (apiFp && structuredLeafDuplicateFingerprints.has(apiFp)) {
      consumedApiKeys.add(apiKey);
      continue;
    }
    const apiTp = unmatchedApiTitlePointsFingerprint(apiItem);
    if (apiTp && structuredTitlePointsCounts.get(apiTp) === 1) {
      consumedApiKeys.add(apiKey);
      continue;
    }
    merged.set(apiKey, apiItem);
  }

  // 3. Loose page items: status enrichment ONLY.
  for (const pageItem of loosePageItems) {
    const apiMatch = findUnambiguousApiPageMatch(apiByTitle, pageItem);
    if (!apiMatch) {
      continue;
    }
    const key = gradeIdentityKey(apiMatch);
    const existing = merged.get(key);
    if (!existing || existing.source !== "api") {
      continue;
    }
    merged.set(key, enrichApiWithLoosePage(existing, pageItem));
  }

  return dedupeGradeItems([...merged.values()]);
}

// Reconcile a loose page row against an API item it matched.
// - Honors per-student exempt / bonus status overrides
// - Adopts the page's "Weight Achieved" pair when the page published one
//   (Brightspace's rendered Weight Achieved is the canonical contribution
//   to the Running Total Grade — it can differ from the API's
//   WeightedNumerator / WeightedDenominator after the LMS has applied
//   distribution / drop-lowest rules)
// - Never adds new items: this function only enriches an existing API row.
function enrichApiWithLoosePage(apiItem: GradeItem, pageItem: GradeItem): GradeItem {
  const pageSaysExempt =
    apiItem.status === "exempt" ||
    pageItem.status === "exempt" ||
    EXEMPT_PATTERN.test(pageItem.displayedGrade ?? "");
  const pageSaysBonus = pageItem.status === "bonus" || pageItem.isBonus;
  const isBonus = apiItem.isBonus || pageSaysBonus;
  const isCategoryRollup =
    apiItem.isCategoryRollup === true || pageItem.isCategoryRollup === true;
  const isOfficiallyExcluded =
    isCategoryRollup ||
    (apiItem.isOfficiallyExcluded ?? false) ||
    (pageItem.isOfficiallyExcluded ?? false);

  const earned: number | null = pageSaysExempt ? null : apiItem.earned ?? null;
  const possible: number | null = pageSaysExempt
    ? null
    : apiItem.possible ?? null;
  const displayedGrade = pageSaysExempt
    ? pageItem.displayedGrade ?? "- / -"
    : apiItem.displayedGrade ?? null;
  const status: GradeItem["status"] = pageSaysExempt
    ? "exempt"
    : isBonus
      ? "bonus"
      : apiItem.status;

  const weightedScore = resolveWeightedScore(apiItem, pageItem);

  return {
    ...apiItem,
    displayedGrade,
    earned,
    possible,
    score: earned,
    outOf: possible,
    weightedEarned: weightedScore.earned,
    weightedPossible: weightedScore.possible,
    status,
    isBonus,
    isOfficiallyExcluded,
    includedInLocalCalculation: isIncludedInLocalCalculation({
      status,
      isBonus,
      isOfficiallyExcluded,
      earned,
      possible,
    }),
    scorePct: pageSaysExempt ? null : apiItem.scorePct ?? null,
  };
}

function enrichPageWithApi(pageItem: GradeItem, apiItem: GradeItem): GradeItem {
  // The page is canonical for: row identity, raw points, weighted score
  // (Weight Achieved), per-student exempt/bonus state, and category text.
  // The API supplements: stable categoryId, MaxPoints, schema-level bonus /
  // excluded flags.
  const pageSaysExempt =
    apiItem.status === "exempt" ||
    pageItem.status === "exempt" ||
    EXEMPT_PATTERN.test(pageItem.displayedGrade ?? "");
  const pageSaysBonus = pageItem.status === "bonus" || pageItem.isBonus;

  const isCategoryRollup =
    pageItem.isCategoryRollup === true || apiItem.isCategoryRollup === true;
  const isBonus = pageSaysBonus || apiItem.isBonus;
  const isOfficiallyExcluded =
    isCategoryRollup ||
    (pageItem.isOfficiallyExcluded ?? false) ||
    (apiItem.isOfficiallyExcluded ?? false);

  const earned = pageSaysExempt ? null : preferNumber(pageItem.earned, apiItem.earned);
  const possible = pageSaysExempt
    ? null
    : preferNumber(pageItem.possible, apiItem.possible);
  const displayedGrade = pageSaysExempt
    ? pageItem.displayedGrade ?? apiItem.displayedGrade ?? "- / -"
    : pageItem.displayedGrade ?? apiItem.displayedGrade ?? null;

  const status: GradeItem["status"] = pageSaysExempt
    ? "exempt"
    : resolveStatus(apiItem, pageItem, earned, possible, displayedGrade, isBonus);

  const weightedScore = resolveWeightedScore(apiItem, pageItem);

  return {
    ...pageItem,
    title: pageItem.title || apiItem.title,
    name: pageItem.name || apiItem.name,
    category: pageItem.category ?? apiItem.category,
    categoryId:
      typeof pageItem.categoryId === "number"
        ? pageItem.categoryId
        : (apiItem.categoryId ?? null),
    displayedGrade,
    earned,
    possible,
    weightedEarned: weightedScore.earned,
    weightedPossible: weightedScore.possible,
    score: earned,
    outOf: possible,
    weight: pageItem.weight ?? apiItem.weight ?? null,
    maxPoints: pageItem.maxPoints ?? apiItem.maxPoints ?? null,
    gradeObjectType:
      pageItem.gradeObjectType ?? apiItem.gradeObjectType ?? null,
    status,
    isBonus,
    isCategoryRollup,
    isOfficiallyExcluded,
    includedInLocalCalculation: isIncludedInLocalCalculation({
      status,
      isBonus,
      isOfficiallyExcluded,
      earned,
      possible,
    }),
    scorePct: pageSaysExempt
      ? null
      : pageItem.scorePct ?? apiItem.scorePct ?? percent(earned, possible),
    source: "api",
    url: apiItem.url || pageItem.url,
    id: apiItem.id || pageItem.id,
  };
}

function pageRowCountsForLocal(item: GradeItem): boolean {
  if (item.isCategoryRollup) return false;
  return isIncludedInLocalCalculation({
    status: item.status,
    isBonus: item.isBonus,
    isOfficiallyExcluded: item.isOfficiallyExcluded ?? false,
    earned: item.earned ?? null,
    possible: item.possible ?? null,
  });
}

function findUnambiguousApiPageMatch(
  apiByTitle: Map<string, GradeItem[]>,
  pageItem: GradeItem,
): GradeItem | null {
  const titleMatches = apiByTitle.get(mergeKey(pageItem)) ?? [];
  if (titleMatches.length === 0) {
    return null;
  }

  const pageCategory = normalizeCategoryKey(pageItem.category);
  if (pageCategory) {
    const categoryMatches = titleMatches.filter(
      (item) => normalizeCategoryKey(item.category) === pageCategory,
    );
    return categoryMatches.length === 1 ? categoryMatches[0] : null;
  }

  return titleMatches.length === 1 ? titleMatches[0] : null;
}

function normalizeApiGradeItem(
  courseId: string,
  item: any,
  structurallyDetectedRollups: Set<string> = new Set(),
): GradeItem {
  const title = String(
    item.GradeObjectName ?? item.Name ?? item.name ?? "Grade item",
  );
  const category = item.CategoryName ?? item.categoryName ?? undefined;
  const displayedGrade = toNullableString(
    item.DisplayedGrade ?? item.displayedGrade ?? null,
  );
  const earned = coerceNumber(
    item.PointsNumerator ?? item.pointsNumerator ?? item.Score ?? item.score,
  );
  const possible = coerceNumber(
    item.PointsDenominator ??
      item.pointsDenominator ??
      item.MaxPoints ??
      item.maxPoints,
  );
  const weightedEarned = coerceNumber(
    item.WeightedNumerator ?? item.weightedNumerator,
  );
  const weightedPossible = coerceNumber(
    item.WeightedDenominator ?? item.weightedDenominator,
  );
  const weight = coerceNumber(item.Weight ?? item.weight);
  const gradeObjectType = coerceNumber(
    item.GradeObjectType ?? item.gradeObjectType,
  );
  const hasExplicitLearnerExemption = inferExplicitLearnerExemption(item);
  const isBonus = inferBonus(item, title, category, displayedGrade, possible);
  const itemId = String(item.GradeObjectIdentifier ?? item.Id ?? item.id ?? title);
  const isCategoryParent = structurallyDetectedRollups.has(normalizeIdKey(itemId));
  const isCategoryRollup = inferCategoryRollup(
    item,
    title,
    category,
    isCategoryParent,
  );
  const isOfficiallyExcluded =
    isCategoryRollup ||
    hasExplicitLearnerExemption ||
    inferOfficiallyExcluded(item, title, category);
  const status = hasExplicitLearnerExemption
    ? "exempt"
    : resolveStatus(
        null,
        null,
        earned,
        possible,
        displayedGrade,
        isBonus,
      );

  return {
    id: itemId,
    courseId,
    title,
    name: title,
    category,
    displayedGrade,
    earned,
    possible,
    weightedEarned,
    weightedPossible,
    score: earned,
    outOf: possible,
    weight,
    gradeObjectType,
    scorePct:
      percent(
        weightedEarned,
        weightedPossible,
      ) ?? percent(earned, possible),
    status,
    isBonus,
    isOfficiallyExcluded,
    ...(hasExplicitLearnerExemption
      ? { officialExclusionReason: "grade-value-learner-exemption" }
      : {}),
    isCategoryRollup,
    includedInLocalCalculation: isIncludedInLocalCalculation({
      status,
      isBonus,
      isOfficiallyExcluded,
      earned,
      possible,
    }),
    source: "api",
    url: `/d2l/lms/grades/my_grades/main.d2l?ou=${courseId}`,
  };
}

function collectGradeItemsFromDocument(courseId: string, doc: Document): GradeItem[] {
  const structuredTables = Array.from(doc.querySelectorAll("table")).filter(
    isStructuredGradesTable,
  );
  const structuredItems = structuredTables.flatMap((table) =>
    collectGradeItemsFromStructuredTable(courseId, table),
  );
  const rows = Array.from(
    doc.querySelectorAll("tr, [role='row'], li, .d2l-datalist-item, .d2l-grid-item"),
  ).filter(
    (row) => !structuredTables.some((table) => table.contains(row)),
  );

  const items: GradeItem[] = [...structuredItems];

  for (const row of rows) {
    const text = normalizeWhitespace(row.textContent);
    if (!text) {
      continue;
    }
    if (/\b(?:current grade|final calculated grade)\b/i.test(text)) {
      continue;
    }
    if (!SCORE_PATTERN.test(text) && !EXEMPT_PATTERN.test(text) && !BONUS_PATTERN.test(text)) {
      continue;
    }

    const displayedGrade = extractDisplayedGrade(text);
    const title = extractRowTitle(row, text, displayedGrade);
    if (!title) {
      continue;
    }

    const category = extractCategory(row);
    const parsedScores = parseScores(text);
    const rawScore = parsedScores[0] ?? parseScore(displayedGrade ?? text);
    const weightedScore = parsedScores[1] ?? null;
    const isBonus = inferBonus(
      null,
      title,
      category,
      text,
      rawScore?.possible ?? null,
    );
    const status = resolveStatus(
      null,
      null,
      rawScore?.earned ?? null,
      rawScore?.possible ?? null,
      displayedGrade ?? text,
      isBonus,
    );

    items.push({
      id: `page-loose-${slugify(title)}-${slugify(category ?? "")}`,
      courseId,
      title,
      name: title,
      category,
      displayedGrade: displayedGrade ?? null,
      earned: rawScore?.earned ?? null,
      possible: rawScore?.possible ?? null,
      weightedEarned: weightedScore?.earned ?? null,
      weightedPossible: weightedScore?.possible ?? null,
      score: rawScore?.earned ?? null,
      outOf: rawScore?.possible ?? null,
      weight: null,
      scorePct: percent(rawScore?.earned ?? null, rawScore?.possible ?? null),
      status,
      isBonus,
      isOfficiallyExcluded: false,
      isCategoryRollup: false,
      includedInLocalCalculation: isIncludedInLocalCalculation({
        status,
        isBonus,
        isOfficiallyExcluded: false,
        earned: rawScore?.earned ?? null,
        possible: rawScore?.possible ?? null,
      }),
      source: "page",
      pageParseTier: "loose",
      url: `/d2l/lms/grades/my_grades/main.d2l?ou=${courseId}`,
    });
  }

  return items;
}

function isStructuredGradesTable(table: Element): boolean {
  const headerText = normalizeWhitespace(table.textContent).toLowerCase();
  const summary = table.getAttribute("summary")?.toLowerCase() ?? "";
  const mentionsGradeItem =
    summary.includes("grade item") || headerText.includes("grade item");
  if (!mentionsGradeItem) {
    return false;
  }
  // Weighted gradebooks expose a "Weight Achieved" column; points-based
  // gradebooks expose only "Points" (plus "Grade"). Accept either shape so the
  // structured parser — which is dramatically more reliable than the loose
  // heuristic scanner — runs for both. Previously requiring "Weight Achieved"
  // forced every points-based course (a common instructor setup) through the
  // loose fallback, which is the main source of cross-course inconsistency.
  return (
    headerText.includes("weight achieved") || headerText.includes("points")
  );
}

function collectGradeItemsFromStructuredTable(
  courseId: string,
  table: Element,
): GradeItem[] {
  const rows = Array.from(table.querySelectorAll("tr"));
  const header = rows.find((row) =>
    normalizeWhitespace(row.textContent).toLowerCase().includes("grade item"),
  );
  const headerCells = header ? Array.from(header.children) : [];
  const pointsIndex = findColumnIndex(headerCells, /^points$/i);
  const weightIndex = findColumnIndex(headerCells, /^weight achieved$/i);
  const gradeIndex = findColumnIndex(headerCells, /^grade$/i);

  const dataRows = rows.filter((row) => row !== header);
  const items: GradeItem[] = [];
  let activeCategory: string | undefined;

  for (let index = 0; index < dataRows.length; index++) {
    const row = dataRows[index];
    const title = extractStructuredRowTitle(row);
    if (!title) {
      continue;
    }

    const isChild = isStructuredChildRow(row);
    const cells = Array.from(row.children);
    const columnShift = isChild && cells.length > headerCells.length ? 1 : 0;
    const pointsText = structuredCellText(cells, pointsIndex + columnShift);
    const weightText = structuredCellText(cells, weightIndex + columnShift);
    const gradeText = structuredCellText(cells, gradeIndex + columnShift);
    const nextDataRow = dataRows
      .slice(index + 1)
      .find((candidate) => Boolean(extractStructuredRowTitle(candidate)));
    const nextIsChild = nextDataRow ? isStructuredChildRow(nextDataRow) : false;
    // Brightspace marks category parent rows with `d_ggl1` in addition to the
    // empty-Points + Weight-Achieved + next-row-child heuristic. The `d_ggl1`
    // class identifies a category parent regardless of whether the gradebook
    // is weighted, so we no longer require a Weight Achieved value here —
    // points-only gradebooks have no such column but still nest children under
    // a `d_ggl1` parent. A following child row keeps this from matching a lone
    // top-level item.
    const brightspaceCategoryParentRow =
      row.classList.contains("d_ggl1") && !isChild && nextIsChild;
    const isCategoryRollup =
      (!isChild && !pointsText && Boolean(weightText) && nextIsChild) ||
      brightspaceCategoryParentRow;

    // Brightspace inserts "<Category Name> Total" rows immediately after a
    // category's children. They look like data rows (raw points and a "Grade"
    // percentage) but have no "Weight Achieved" — that column is empty
    // because the contribution is already counted by the rollup row above.
    // Including them would double-count the category in the Running Total.
    const isCategorySubtotal =
      !isChild &&
      !isCategoryRollup &&
      Boolean(pointsText) &&
      !weightText &&
      isStructuredSubtotalTitle(title, activeCategory);

    if (isCategorySubtotal) {
      // Skip subtotal rows entirely — they are render-only artefacts.
      continue;
    }

    const category = isChild ? activeCategory : undefined;
    if (isCategoryRollup) {
      activeCategory = title;
    } else if (!isChild) {
      activeCategory = undefined;
    }

    const rawScore = parseScore(pointsText) ?? parseScore(weightText);
    const weightedScore = parseScore(weightText);
    const displayedGrade =
      pointsText || weightText || (EXEMPT_PATTERN.test(gradeText) ? "- / -" : null);
    const isBonus = inferBonus(
      null,
      title,
      category,
      [pointsText, weightText, gradeText].filter(Boolean).join(" "),
      rawScore?.possible ?? null,
    );
    const status = resolveStatus(
      null,
      null,
      rawScore?.earned ?? null,
      rawScore?.possible ?? null,
      displayedGrade ?? gradeText,
      isBonus,
    );
    const isOfficiallyExcluded =
      isCategoryRollup || inferOfficiallyExcluded(null, title, category);

    items.push({
      id: `page-${slugify(title)}-${slugify(category ?? "")}-${index}`,
      courseId,
      title,
      name: title,
      category,
      displayedGrade,
      earned: isCategoryRollup ? null : rawScore?.earned ?? null,
      possible: isCategoryRollup ? null : rawScore?.possible ?? null,
      weightedEarned: weightedScore?.earned ?? null,
      weightedPossible: weightedScore?.possible ?? null,
      score: isCategoryRollup ? null : rawScore?.earned ?? null,
      outOf: isCategoryRollup ? null : rawScore?.possible ?? null,
      weight: isCategoryRollup ? weightedScore?.possible ?? null : null,
      maxPoints: rawScore?.possible ?? null,
      scorePct:
        parsePercentage(gradeText) ??
        percent(rawScore?.earned ?? null, rawScore?.possible ?? null),
      status,
      isBonus,
      isOfficiallyExcluded,
      isCategoryRollup,
      includedInLocalCalculation: isIncludedInLocalCalculation({
        status,
        isBonus,
        isOfficiallyExcluded,
        earned: isCategoryRollup ? null : rawScore?.earned ?? null,
        possible: isCategoryRollup ? null : rawScore?.possible ?? null,
      }),
      source: "page",
      pageParseTier: "structured",
      url: `/d2l/lms/grades/my_grades/main.d2l?ou=${courseId}`,
    });
  }

  return items;
}

function findColumnIndex(cells: Element[], pattern: RegExp): number {
  const index = cells.findIndex((cell) =>
    pattern.test(normalizeWhitespace(cell.textContent)),
  );
  return index >= 0 ? index : -1;
}

function structuredCellText(cells: Element[], index: number): string {
  if (index < 0 || index >= cells.length) {
    return "";
  }
  const text = normalizeWhitespace(cells[index].textContent);
  return text === "\u00a0" ? "" : text;
}

function extractStructuredRowTitle(row: Element): string | null {
  const label = row.querySelector("th label");
  const text = normalizeWhitespace(label?.textContent ?? "");
  if (text) {
    return text;
  }

  const header = row.querySelector("th");
  const fallback = normalizeWhitespace(header?.textContent ?? "");
  return fallback || null;
}

function isStructuredChildRow(row: Element): boolean {
  const firstCell = row.children[0];
  return Boolean(
    firstCell &&
      firstCell.tagName.toLowerCase() === "td" &&
      firstCell.classList.contains("d_g_treeNodeImage"),
  );
}

export function isStructuredSubtotalTitle(
  title: string,
  category: string | undefined,
): boolean {
  const trimmedTitle = title.replace(/\s+/g, " ").trim().toLowerCase();
  if (!trimmedTitle) {
    return false;
  }
  if (
    trimmedTitle === "subtotal" ||
    trimmedTitle.endsWith(" subtotal") ||
    trimmedTitle === "category subtotal" ||
    trimmedTitle.endsWith(" category subtotal")
  ) {
    return true;
  }
  if (category) {
    const trimmedCategory = category.replace(/\s+/g, " ").trim().toLowerCase();
    if (trimmedCategory && trimmedTitle === `${trimmedCategory} total`) {
      return true;
    }
  }
  // Final fallback: any "<X> Total" row that has no Weight Achieved is a
  // category aggregate. This also covers gradebooks where the parser entered
  // the table after the category rollup row was already passed (e.g., the
  // Quizzes Total appears as the first non-header row in a stripped-down
  // test fixture).
  return /\btotal\b$/.test(trimmedTitle);
}

function findMetric(
  doc: Document,
  labelPattern: RegExp,
  options: MetricParseOptions = {},
): ParsedMetric | null {
  const elements = Array.from(
    doc.querySelectorAll("h1, h2, h3, h4, h5, label, dt, th, td, div, span, p, strong"),
  );

  for (const element of elements) {
    const labelText = normalizeWhitespace(element.textContent);
    if (!labelText || !labelPattern.test(labelText)) {
      continue;
    }

    for (const candidate of metricTextCandidates(element)) {
      const metric = parseMetric(candidate, options);
      if (metric) {
        return metric;
      }
    }
  }

  return null;
}

function metricTextCandidates(element: Element): string[] {
  const candidates = new Set<string>();

  const parent = element.parentElement;
  const next = element.nextElementSibling;
  const elements = [element, next, parent].filter(
    (value): value is Element => Boolean(value),
  );

  for (const candidate of elements) {
    if (candidate !== element && !isLikelyMetricContext(candidate)) {
      continue;
    }
    const text = normalizeWhitespace(candidate.textContent);
    if (text) {
      candidates.add(text);
    }
  }

  return [...candidates];
}

function isLikelyMetricContext(element: Element): boolean {
  const text = normalizeWhitespace(element.textContent);
  if (!text) return false;
  if (text.length > 250) return false;
  const scoreMatches = [...text.matchAll(new RegExp(SCORE_PATTERN.source, "gi"))];
  if (scoreMatches.length > 2) return false;
  return true;
}

function stripCourseViewInjectedNodes(doc: Document): void {
  const injectedSelectors = [
    "#courseview-root",
    "#courseview-native-root",
    "[data-courseview]",
    "[data-courseview-native]",
    '[id^="courseview-"]',
    '[class*="courseview-"]',
    ".native-context-shell",
  ];
  for (const selector of injectedSelectors) {
    for (const node of Array.from(doc.querySelectorAll(selector))) {
      node.remove();
    }
  }
}

function parseMetric(text: string, options: MetricParseOptions = {}): ParsedMetric | null {
  if (!text) {
    return null;
  }

  const score = parseScore(text);
  const directPercentage = parsePercentage(text);
  const percentageValue =
    directPercentage ??
    (options.requirePercentage
      ? null
      : percent(score?.earned ?? null, score?.possible ?? null));

  if (score === null && percentageValue === null) {
    return null;
  }

  if (
    typeof options.maxPercentage === "number" &&
    percentageValue !== null &&
    percentageValue > options.maxPercentage
  ) {
    return null;
  }

  if (options.requirePercentage && directPercentage === null) {
    return null;
  }

  return {
    percentage: percentageValue,
    earned: score?.earned ?? null,
    possible: score?.possible ?? null,
  };
}

function calculateLocalGrade(items: GradeItem[]): GradeMetric | null {
  // Hard invariant: only items sourced from the authoritative API, whose status
  // is a finished graded value with numeric earned / numeric possible > 0 and
  // which are NOT bonus/extra-credit, contribute to the local grade. No
  // assignments, to-do items, calendar entries, scraped category subtotals,
  // rubric rows, adjusted-grade rows or planner items may alter the denominator.
  const graded = items.filter((item) => isCountableForLocalGrade(item));

  if (!graded.length) {
    return null;
  }

  const earned = graded.reduce((sum, item) => sum + (item.earned ?? 0), 0);
  const possible = graded.reduce((sum, item) => sum + (item.possible ?? 0), 0);
  const percentageValue = percent(earned, possible);

  if (percentageValue === null) {
    return null;
  }

  return {
    label: "Calculated from graded items",
    percentage: percentageValue,
    earned,
    possible,
    source: "local",
  };
}

function isCountableForLocalGrade(item: GradeItem): boolean {
  // Both API and page items are countable. Earlier code restricted this to
  // API-only items because the page parser sometimes picked up non-grade rows
  // with score-shaped text. The structured-table parser used today emits
  // explicit isCategoryRollup / isOfficiallyExcluded flags so we no longer
  // need a blanket source filter, and excluding the page would silently drop
  // the entire local calculation when the API is sparse or doesn't expose a
  // per-item category id.
  if (item.isCategoryRollup) {
    return false;
  }
  return isIncludedInLocalCalculation({
    status: item.status,
    isBonus: item.isBonus,
    isOfficiallyExcluded: item.isOfficiallyExcluded ?? false,
    earned: item.earned ?? null,
    possible: item.possible ?? null,
  });
}

function isIncludedInLocalCalculation({
  status,
  isBonus,
  isOfficiallyExcluded,
  earned,
  possible,
}: {
  status: GradeItem["status"];
  isBonus: boolean;
  isOfficiallyExcluded: boolean;
  earned: number | null;
  possible: number | null;
}): boolean {
  if (isBonus) return false;
  if (isOfficiallyExcluded) return false;
  if (status !== "graded") return false;
  if (typeof earned !== "number" || typeof possible !== "number") return false;
  if (possible <= 0) return false;
  return true;
}

function buildMismatchWarning(
  localCalculatedGrade: GradeMetric | null,
  officialFinalCalculatedGrade: GradeMetric | null,
): string | null {
  if (
    !localCalculatedGrade ||
    !officialFinalCalculatedGrade ||
    localCalculatedGrade.percentage === null ||
    officialFinalCalculatedGrade.percentage === null
  ) {
    return null;
  }

  const delta = Math.abs(
    localCalculatedGrade.percentage - officialFinalCalculatedGrade.percentage,
  );
  if (delta <= 0.1) {
    return null;
  }

  return `CourseView's calculated total (${formatDecimal(
    localCalculatedGrade.percentage,
  )}%) differs from the official final calculated grade (${formatDecimal(
    officialFinalCalculatedGrade.percentage,
  )}%) by ${formatDecimal(delta)}%. Trust the official total.`;
}

function formatDecimal(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(2);
}

function dedupeGradeItems(items: GradeItem[]): GradeItem[] {
  const seen = new Map<string, GradeItem>();

  for (const item of items) {
    const key = gradeIdentityKey(item);
    if (!seen.has(key)) {
      seen.set(key, item);
      continue;
    }

    const existing = seen.get(key)!;
    if (existing.source === "page" && item.source === "api") {
      seen.set(key, item);
    }
  }

  return [...seen.values()];
}

export function gradeIdentityKey(item: GradeItem): string {
  if (item.source === "api") {
    return `api:${item.id}`;
  }
  // Page items already encode title + category in their stable id (assigned
  // by the structured-table parser). Preserve the full id — earlier versions
  // of this function stripped parenthetical text from titles which collapsed
  // distinct rows like "Class Citizenship (Weeks 1-5)" / "(Weeks 7-10)" /
  // "(Weeks 11-15)" into a single identity and silently dropped two of three
  // graded items.
  return `page:${item.id}`;
}

// Used by `findUnambiguousApiPageMatch` to bridge page-side rows back to
// API-side rows when both sources are available. It is intentionally lossy —
// it strips status decorators like "(exempted)" so the page row "Week 1
// (exempted)" can attach to the API row "Week 1". It is NOT used for the
// page-side identity key.
function mergeKey(item: Pick<GradeItem, "id" | "title" | "category">): string {
  const cleanedTitle = (item.title || item.id).replace(
    /\b(?:exempt(?:ed)?|bonus|extra\s*credit)\b/gi,
    " ",
  );
  return slugify(cleanedTitle);
}

function resolveStatus(
  existing: GradeItem | null,
  pageItem: GradeItem | null,
  earned: number | null,
  possible: number | null,
  displayedGrade: string | null,
  isBonus: boolean,
): GradeItem["status"] {
  if (isBonus) {
    return "bonus";
  }
  if (existing?.status === "bonus" || pageItem?.status === "bonus") {
    return "bonus";
  }
  if (typeof earned === "number" && typeof possible === "number") {
    return "graded";
  }

  const rawText = normalizeWhitespace(
    [displayedGrade, existing?.displayedGrade, pageItem?.displayedGrade]
      .filter(Boolean)
      .join(" "),
  );

  if (EXEMPT_PATTERN.test(rawText)) {
    return "exempt";
  }

  const parsed = parseScore(rawText);
  if (parsed && parsed.earned === null && parsed.possible === null) {
    return "exempt";
  }
  if (parsed && parsed.earned === null && typeof parsed.possible === "number") {
    return "ungraded";
  }

  if (earned === null && possible === null) {
    return "exempt";
  }

  return "ungraded";
}

function extractDisplayedGrade(text: string): string | null {
  const matches = [...text.matchAll(new RegExp(SCORE_PATTERN.source, "gi"))];
  const lastMatch = matches.at(-1);
  if (lastMatch) {
    return normalizeWhitespace(lastMatch[0]);
  }
  if (EXEMPT_PATTERN.test(text)) {
    return "- / -";
  }
  return null;
}

function extractRowTitle(
  row: Element,
  fallbackText: string,
  displayedGrade: string | null,
): string | null {
  const selectors = [
    "[data-grade-title]",
    ".d2l-link",
    ".d2l-body-standard",
    "th",
    "td",
    "a",
    "strong",
    "span",
    "div",
  ];

  for (const selector of selectors) {
    const candidates = Array.from(row.querySelectorAll(selector));
    for (const candidate of candidates) {
      const text = normalizeWhitespace(candidate.textContent);
      if (!text || text === fallbackText) {
        continue;
      }
      if (displayedGrade && text === displayedGrade) {
        continue;
      }
      if (SCORE_PATTERN.test(text)) {
        continue;
      }
      if (/^(current grade|final calculated grade)$/i.test(text)) {
        continue;
      }
      return text;
    }
  }

  const cleaned = normalizeWhitespace(
    displayedGrade ? fallbackText.replace(displayedGrade, " ") : fallbackText,
  )
    .replace(BONUS_PATTERN, " ")
    .replace(EXEMPT_PATTERN, " ")
    .trim();

  return cleaned || null;
}

function extractCategory(row: Element): string | undefined {
  const category =
    row.getAttribute("data-category") ??
    row.closest("[data-category]")?.getAttribute("data-category") ??
    undefined;
  return toNullableString(category) ?? undefined;
}

function inferBonus(
  item: any,
  title: string,
  category: string | undefined,
  displayedGrade: string | null,
  possible?: number | null,
): boolean {
  // 1. Explicit D2L flag. Trust the LMS when it explicitly marks an item
  //    as bonus.
  //
  //    NOTE: `CanExceedMaxPoints` is deliberately NOT used as a bonus
  //    marker. D2L instructors commonly enable "can exceed max" on normal
  //    assignments so they can grant > 100 % on a one-off basis — that
  //    does not make the item extra credit, and treating it as such
  //    caused normal items (e.g., "In-class Participation Assignment") to
  //    be wrongly dropped from the base denominator.
  const explicitBonusFlag =
    item?.IsBonus ??
    item?.isBonus ??
    item?.Bonus ??
    item?.bonus ??
    item?.GradeObject?.IsBonus ??
    item?.gradeObject?.isBonus;
  if (explicitBonusFlag === true) {
    return true;
  }

  // 2. Text signals. "bonus", "extra credit", "E.C.", "E C", short "EC"
  //    prefixes. Only trust the more aggressive short-form patterns
  //    ("ec", "xc", "adjustment", "curve") when the rest of the title
  //    doesn't look like a normal coursework item — otherwise "Week 5 EC"
  //    wouldn't be needed; a clearer "Week 5 Extra Credit" would exist.
  if (
    BONUS_PATTERN.test([title, category ?? "", displayedGrade ?? ""].join(" "))
  ) {
    return true;
  }

  // 3. A possible-points denominator of exactly zero cannot contribute to
  //    a base total — by definition anything earned against it is extra
  //    credit. We intentionally do NOT treat a zero `WeightedDenominator`
  //    as a bonus signal because points-based gradebooks legitimately
  //    leave weighted numerator/denominator null or zero on every leaf.
  if (typeof possible === "number" && possible === 0) {
    return true;
  }
  return false;
}

function inferCategoryRollup(
  item: any,
  title: string,
  category: string | undefined,
  structurallyDetected: boolean,
): boolean {
  if (structurallyDetected) {
    return true;
  }

  const rawType = item?.GradeObjectType ?? item?.gradeObjectType;
  if (typeof rawType === "number" && rawType === 9) {
    return true;
  }

  const objectType = String(
    item?.GradeObjectTypeName ??
      item?.gradeObjectTypeName ??
      rawType ??
      "",
  ).toLowerCase();
  if (
    objectType.includes("category") ||
    objectType.includes("subtotal") ||
    objectType === "group"
  ) {
    return true;
  }

  return false;
}


function inferOfficiallyExcluded(
  item: any,
  title: string,
  category: string | undefined,
): boolean {
  const explicitFlag = readGradeValueBoolean(item, [
    "ExcludeFromFinalGradeCalculation",
    "excludeFromFinalGradeCalculation",
    "IsExcluded",
    "isExcluded",
  ]);
  if (explicitFlag === true) {
    return true;
  }

  const titleContext = `${title} ${category ?? ""}`;
  if (AGGREGATE_GRADE_PATTERN.test(titleContext)) {
    return true;
  }

  // D2L GradeObjectType enum:
  //   1 Numeric, 2 PassFail, 3 SelectBox, 4 Text,
  //   5 Calculated (category subtotal), 6 Formula,
  //   7 FinalCalculated, 8 FinalAdjusted,
  //   9 Category (an explicit category rollup that shares a denominator with
  //     its constituent leaves).
  // Aggregate types (5-9) must never be summed alongside their constituent
  // items or they double-count the category's points.
  const rawType = item?.GradeObjectType ?? item?.gradeObjectType;
  if (typeof rawType === "number" && rawType >= 5 && rawType <= 9) {
    return true;
  }

  const objectType = String(
    item?.GradeObjectTypeName ??
      item?.gradeObjectTypeName ??
      rawType ??
      "",
  ).toLowerCase();
  if (
    objectType.includes("final") ||
    objectType.includes("overall") ||
    objectType.includes("current") ||
    objectType.includes("calculated") ||
    objectType.includes("formula") ||
    objectType.includes("category") ||
    objectType.includes("subtotal") ||
    objectType === "group"
  ) {
    return true;
  }

  return false;
}

/**
 * Some Brightspace deployments include learner-specific flags directly on a
 * grade value or one wrapper level below it, despite those fields not being
 * part of the standard GradeValue shape. Preserve only explicit booleans.
 */
function inferExplicitLearnerExemption(item: any): boolean {
  return (
    readGradeValueBoolean(item, [
      "IsExempt",
      "isExempt",
      "Exempt",
      "exempt",
      "IsExempted",
      "isExempted",
    ]) === true
  );
}

function readGradeValueBoolean(
  item: any,
  keys: string[],
): boolean | null {
  const containers = [
    item,
    item?.GradeValue,
    item?.gradeValue,
    item?.Value,
    item?.value,
    item?.UserGradeValue,
    item?.userGradeValue,
  ];
  for (const container of containers) {
    if (!container || typeof container !== "object") continue;
    for (const key of keys) {
      if (typeof container[key] === "boolean") {
        return container[key];
      }
    }
  }
  return null;
}

function normalizeCategoryKey(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.replace(/\s+/g, " ").trim().toLowerCase();
  return trimmed || null;
}

function parseScore(text: string | null): { earned: number | null; possible: number | null } | null {
  if (!text) {
    return null;
  }

  const matches = [...text.matchAll(new RegExp(SCORE_PATTERN.source, "gi"))];
  const match = matches.at(-1);
  if (!match) {
    return null;
  }

  return {
    earned: parseScoreToken(match[1]),
    possible: parseScoreToken(match[2]),
  };
}

function parseScores(
  text: string | null,
): Array<{ earned: number | null; possible: number | null }> {
  if (!text) {
    return [];
  }

  const matches = [...text.matchAll(new RegExp(SCORE_PATTERN.source, "gi"))];
  return matches.map((match) => ({
    earned: parseScoreToken(match[1]),
    possible: parseScoreToken(match[2]),
  }));
}

function hasValidWeightedScore(grade: Pick<GradeItem, "weightedEarned" | "weightedPossible">): boolean {
  return (
    typeof grade.weightedEarned === "number" &&
    Number.isFinite(grade.weightedEarned) &&
    typeof grade.weightedPossible === "number" &&
    Number.isFinite(grade.weightedPossible) &&
    grade.weightedPossible > 0
  );
}

function resolveWeightedScore(
  existing: GradeItem,
  pageItem: GradeItem,
): { earned: number | null; possible: number | null } {
  if (hasValidWeightedScore(pageItem)) {
    return {
      earned: pageItem.weightedEarned ?? null,
      possible: pageItem.weightedPossible ?? null,
    };
  }
  if (hasValidWeightedScore(existing)) {
    return {
      earned: existing.weightedEarned ?? null,
      possible: existing.weightedPossible ?? null,
    };
  }
  return {
    earned: existing.weightedEarned ?? pageItem.weightedEarned ?? null,
    possible: existing.weightedPossible ?? pageItem.weightedPossible ?? null,
  };
}

function parseScoreToken(value: string): number | null {
  if (value.trim() === "-") {
    return null;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parsePercentage(text: string | null): number | null {
  if (!text) {
    return null;
  }
  const match = text.match(/(\d[\d,.]*\d|\d)\s*%/);
  if (!match) {
    return null;
  }
  const raw = match[1];
  let normalized = raw;
  if (raw.includes(",") && raw.includes(".")) {
    normalized = raw.replace(/,/g, "");
  } else if (raw.includes(",")) {
    const parts = raw.split(",");
    const lastPart = parts.at(-1) ?? "";
    normalized =
      lastPart.length <= 2 ? `${parts.slice(0, -1).join("")}.${lastPart}` : parts.join("");
  }
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function preferNumber(primary: number | null | undefined, fallback: number | null | undefined) {
  return typeof primary === "number" ? primary : typeof fallback === "number" ? fallback : null;
}

function toNullableString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = normalizeWhitespace(value);
  return normalized || null;
}

function normalizeWhitespace(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function numbersClose(left: number, right: number): boolean {
  return Math.abs(left - right) < 1e-6;
}

function slugify(value: string): string {
  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function emptyPageGrades(): ParsedPageGrades {
  return {
    items: [],
    lmsCurrentGrade: null,
    officialFinalCalculatedGrade: null,
  };
}
