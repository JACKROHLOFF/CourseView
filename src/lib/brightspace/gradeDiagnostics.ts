import type { GradeItem } from "@/lib/types";
import {
  gradeIdentityKey,
  isStructuredSubtotalTitle,
} from "@/lib/brightspace/gradePipeline";

export type GradeDebugRow = {
  title: string;
  category: string;
  categoryId: string;
  source: string;
  identityKey: string;
  isCategoryRollup: boolean;
  isOfficiallyExcluded: boolean;
  includedInLocalCalculation: boolean;
  droppedByCategoryRule: boolean;
  status: string;
  earned: string | number;
  possible: string | number;
  weightedEarned: string | number;
  weightedPossible: string | number;
};

function normTitle(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

function fingerprintNumber(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) {
    return "_";
  }
  return String(v);
}

/** Fingerprint for duplicate merge detection (plan §3). */
export function gradeDuplicateFingerprint(item: GradeItem): string {
  return `${normTitle(item.title)}|${normTitle(item.category ?? "")}|${fingerprintNumber(item.possible)}|${fingerprintNumber(item.weightedPossible)}`;
}

/**
 * One row per GradeItem, used by tests only. Grade rows are education records,
 * so this must not be logged from runtime code paths.
 */
export function describeGradesForDebug(items: GradeItem[]): GradeDebugRow[] {
  return items.map((item) => ({
    title: item.title,
    category: item.category ?? "",
    categoryId: item.categoryId != null ? String(item.categoryId) : "",
    source: item.source,
    identityKey: gradeIdentityKey(item),
    isCategoryRollup: Boolean(item.isCategoryRollup),
    isOfficiallyExcluded: Boolean(item.isOfficiallyExcluded),
    includedInLocalCalculation: item.includedInLocalCalculation,
    droppedByCategoryRule: Boolean(item.droppedByCategoryRule),
    status: item.status,
    earned: item.earned ?? "",
    possible: item.possible ?? "",
    weightedEarned: item.weightedEarned ?? "",
    weightedPossible: item.weightedPossible ?? "",
  }));
}

/**
 * Same assignment appearing more than once under different identity keys
 * after API/page merge (plan §3).
 */
export function findMergeDuplicateFingerprintWarnings(items: GradeItem[]): string[] {
  const byPrint = new Map<string, Set<string>>();
  for (const item of items) {
    // Rows with no points and no weight (for example an empty category header
    // that both the page and the API report) cannot change any total.
    if (!carriesPointsOrWeight(item)) {
      continue;
    }
    const fp = gradeDuplicateFingerprint(item);
    const key = gradeIdentityKey(item);
    const set = byPrint.get(fp) ?? new Set<string>();
    set.add(key);
    byPrint.set(fp, set);
  }

  const warnings: string[] = [];
  for (const [fp, keys] of byPrint) {
    if (keys.size <= 1) {
      continue;
    }
    warnings.push(
      `Duplicate grade fingerprint with different identity keys: fingerprint=${JSON.stringify(fp)} keys=${[...keys].join(", ")}`,
    );
  }
  return warnings;
}

function carriesPointsOrWeight(item: GradeItem): boolean {
  const positive = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  return positive(item.possible) || positive(item.weightedPossible);
}

/**
 * Rows that look like category aggregates but are not flagged as rollups
 * (plan todo: check-rollup-flags).
 */
export function findAggregateRollupFlagWarnings(items: GradeItem[]): string[] {
  const warnings: string[] = [];
  for (const item of items) {
    if (item.isCategoryRollup) {
      continue;
    }
    if (item.isBonus) {
      continue;
    }
    const wP =
      typeof item.weightedPossible === "number" &&
      Number.isFinite(item.weightedPossible) &&
      item.weightedPossible > 0;
    if (!wP) {
      continue;
    }
    const looksParent = items.some(
      (d) =>
        d !== item &&
        typeof d.category === "string" &&
        d.category.trim() === item.title.trim(),
    );
    const rollupLikePoints =
      item.earned == null && item.possible == null;
    if (looksParent && rollupLikePoints) {
      warnings.push(
        `Possible misclassified category parent (not isCategoryRollup): identityKey=${gradeIdentityKey(item)} title=${JSON.stringify(item.title)} weighted=${item.weightedEarned}/${item.weightedPossible}`,
      );
    }
  }
  return warnings;
}

function reclassifyAsCategoryRollup(item: GradeItem): GradeItem {
  return {
    ...item,
    isCategoryRollup: true,
    isOfficiallyExcluded: true,
    includedInLocalCalculation: false,
  };
}

function excludeAsNonLeafAggregate(item: GradeItem): GradeItem {
  return {
    ...item,
    isOfficiallyExcluded: true,
    includedInLocalCalculation: false,
    officialExclusionReason:
      item.officialExclusionReason ?? "category_subtotal_or_aggregate_row",
  };
}

/**
 * Conservative post-parse guard (plan §4): warn on ambiguous aggregates;
 * auto-fix only for known subtotal/title patterns or structured child evidence
 * with rollup-shaped points (null earned/possible, weighted slot).
 */
export function applyConservativePostParseRollupGuard(items: GradeItem[]): {
  items: GradeItem[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const next = items.map((item) => ({ ...item }));

  for (let i = 0; i < next.length; i++) {
    const item = next[i];
    if (item.isCategoryRollup) {
      continue;
    }

    const knownSubtotal = isStructuredSubtotalTitle(
      item.title,
      item.category ?? undefined,
    );

    // A top-level item can legitimately share its own title with its category
    // (for example, an ungraded "Final Exam" worth 100 points). Only a
    // different row is evidence that this item is a category parent.
    const hasStructuredChildWithThisTitle =
      item.pageParseTier === "structured" &&
      next.some(
        (candidate, candidateIndex) =>
          candidateIndex !== i &&
          typeof candidate.category === "string" &&
          candidate.category.trim() === item.title.trim(),
      );

    const rollupPointsShape =
      item.earned == null &&
      item.possible == null &&
      typeof item.weightedPossible === "number" &&
      Number.isFinite(item.weightedPossible) &&
      item.weightedPossible > 0;

    if (knownSubtotal) {
      next[i] = excludeAsNonLeafAggregate(item);
      continue;
    }

    if (hasStructuredChildWithThisTitle && rollupPointsShape) {
      next[i] = reclassifyAsCategoryRollup(item);
      continue;
    }

    const ambiguousAggregate =
      typeof item.weightedPossible === "number" &&
      item.weightedPossible > 0 &&
      !item.isBonus &&
      // `earned=null, possible=<number>` is the normal shape of an ungraded
      // leaf, not evidence of an aggregate row.
      item.possible == null &&
      (hasStructuredChildWithThisTitle ||
        /\btotal\b/i.test(item.title) ||
        /\bsubtotal\b/i.test(item.title));

    if (ambiguousAggregate) {
      warnings.push(
        `Aggregate-like grade row not auto-fixed (no known subtotal pattern and no rollup-shaped points + child evidence): identityKey=${gradeIdentityKey(item)} title=${JSON.stringify(item.title)} category=${JSON.stringify(item.category)} earned=${item.earned} possible=${item.possible} weighted=${item.weightedEarned}/${item.weightedPossible}`,
      );
    }
  }

  return { items: next, warnings };
}

/**
 * Run duplicate warnings, aggregate-flag scan, and rollup guard.
 *
 * Only counts reach the console. Warning text includes grade titles and
 * scores, which are education records and must not be written to the shared
 * browser console (see IT_REVIEW_PACKET.md §8). Use the warning functions
 * directly in tests to inspect details.
 */
export function finalizeGradesAfterMerge(items: GradeItem[]): GradeItem[] {
  const duplicateCount = findMergeDuplicateFingerprintWarnings(items).length;
  const rollupFlagCount = findAggregateRollupFlagWarnings(items).length;
  const { items: guarded, warnings } = applyConservativePostParseRollupGuard(items);
  if (duplicateCount + rollupFlagCount + warnings.length > 0) {
    console.warn(
      `[CourseView grades] merge checks flagged ${duplicateCount} possible duplicate(s), ` +
        `${rollupFlagCount} unflagged category parent(s), ${warnings.length} unresolved aggregate row(s).`,
    );
  }
  return guarded;
}
