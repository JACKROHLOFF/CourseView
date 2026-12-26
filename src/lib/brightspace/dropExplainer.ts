import type { GradeItem } from "@/lib/types";
import type { GradeCategorySnapshot } from "@/lib/brightspace/runningTotal";

export function explainCategoryDrops(
  category: GradeCategorySnapshot,
): string | null {
  const dropped = category.rows.filter((row) => row.item.droppedByCategoryRule);
  if (dropped.length === 0) {
    return null;
  }

  const lowest = Math.max(0, category.category?.numberOfLowestNonBonusToDrop ?? 0);
  const highest = Math.max(0, category.category?.numberOfHighestNonBonusToDrop ?? 0);
  const names = dropped.map((row) => formatDroppedName(row.item));
  const verb = dropped.length === 1 ? "is currently dropped" : "are currently dropped";
  const listed =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

  const prefix = dropRulePrefix(lowest, highest);
  return `${prefix}${listed} ${verb}.`;
}

function dropRulePrefix(lowest: number, highest: number): string {
  if (lowest > 0 && highest > 0) {
    return `Drops the lowest ${lowest} and highest ${highest}: `;
  }
  if (lowest > 0) {
    return `Drops the lowest ${lowest}: `;
  }
  if (highest > 0) {
    return `Drops the highest ${highest}: `;
  }
  return "";
}

function formatDroppedName(item: GradeItem): string {
  const score = formatDroppedScore(item);
  const title = item.name || item.title;
  return score ? `${title} (${score})` : title;
}

function formatDroppedScore(item: GradeItem): string | null {
  const pct =
    typeof item.scorePct === "number" && Number.isFinite(item.scorePct)
      ? item.scorePct
      : typeof item.earned === "number" &&
          typeof item.possible === "number" &&
          item.possible > 0
        ? (item.earned / item.possible) * 100
        : null;
  if (pct === null) {
    return null;
  }
  const rounded = Math.round(pct * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text}%`;
}
