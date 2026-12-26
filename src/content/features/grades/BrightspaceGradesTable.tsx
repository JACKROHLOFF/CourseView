import clsx from "clsx";
import { explainCategoryDrops } from "@/lib/brightspace/dropExplainer";
import type { GradeCategorySnapshot, GradeRowContribution, RunningTotalSnapshot } from "@/lib/brightspace/runningTotal";
import type { GradeItem } from "@/lib/types";
import { formatPercentage, trimNumber } from "./gradeFormatting";

// Preserve Brightspace's four data columns, category headers, and indented rows.
export function BrightspaceGradesTable({ snapshot }: { snapshot: RunningTotalSnapshot }) {
  return (
    <div className="brightspace-grades-table-wrap">
      <table className="brightspace-grades-table" summary="List of grade items and their values">
        <thead>
          <tr className="brightspace-grades-header">
            <th aria-hidden className="brightspace-grades-thead-indent" />
            <th scope="col" className="brightspace-grades-col-name">Grade Item</th>
            <th scope="col" className="brightspace-grades-col-points">Points</th>
            <th scope="col" className="brightspace-grades-col-weight">Weight Achieved</th>
            <th scope="col" className="brightspace-grades-col-grade">Grade</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.categories.map((category) => <BrightspaceCategoryRows key={`cat-${category.name}`} category={category} />)}
          {snapshot.standalone.map((row) => <BrightspaceItemRow key={`item-${row.item.id}`} row={row} indented={false} />)}
        </tbody>
      </table>
    </div>
  );
}

export function BrightspaceCategoryRows({ category }: { category: GradeCategorySnapshot }) {
  const earned = category.weightedEarned;
  const possible = category.weightedPossible;
  const hasGraded = possible > 0;
  const weightText = hasGraded
    ? `${trimNumber(earned)} / ${trimNumber(possible)}`
    : typeof category.weight === "number" ? `- / ${trimNumber(category.weight)}` : "—";
  const pctText = hasGraded ? `${formatPercentage((earned / possible) * 100)}%` : "—%";
  const dropNote = explainCategoryDrops(category);
  return (
    <>
      <tr className={clsx("brightspace-grades-category-header", !hasGraded && "brightspace-grades-category-header-pending")}>
        <th scope="row" colSpan={2} className="brightspace-grades-name">
          <span className="brightspace-grades-category-heading">
            <span>{category.name}</span>
            {dropNote && <span className="brightspace-grades-drop-note">{dropNote}</span>}
          </span>
        </th>
        <td className="brightspace-grades-points" />
        <td className="brightspace-grades-weight">{weightText}</td>
        <td className="brightspace-grades-grade">
          {hasGraded ? pctText : (
            <span className="brightspace-grades-not-counted">
              <span className="brightspace-grades-not-counted-label">Not counted yet</span>
              <span className="brightspace-grades-not-counted-values">{pctText}</span>
            </span>
          )}
        </td>
      </tr>
      {category.rows.map((row) => <BrightspaceItemRow key={`item-${row.item.id}`} row={row} indented />)}
    </>
  );
}

export function BrightspaceItemRow({ row, indented }: { row: GradeRowContribution; indented: boolean }) {
  const grade = row.item;
  return (
    <tr className={clsx("brightspace-grades-row", indented && "brightspace-grades-row-indented", grade.status === "exempt" && "brightspace-grades-row-exempt", grade.isBonus && "brightspace-grades-row-bonus")}>
      <td className={clsx("brightspace-grades-indent", !indented && "brightspace-grades-indent-spacer")} aria-hidden />
      <th scope="row" className={clsx("brightspace-grades-name", !indented && "brightspace-grades-name-standalone")} colSpan={1}>
        <span className="brightspace-grades-name-inner">
          <span>{grade.name}</span>
          {grade.isBonus && <span className="brightspace-grades-tag brightspace-grades-tag-bonus">Bonus</span>}
          {grade.status === "exempt" && <span className="brightspace-grades-tag brightspace-grades-tag-mute">Exempt</span>}
          {grade.status === "ungraded" && <span className="brightspace-grades-tag brightspace-grades-tag-mute">Ungraded</span>}
          {grade.droppedByCategoryRule && <span className="brightspace-grades-tag brightspace-grades-tag-mute">Dropped</span>}
        </span>
      </th>
      <td className="brightspace-grades-points">{formatBrightspacePointsText(grade)}</td>
      <td className="brightspace-grades-weight">{formatBrightspaceWeightText(row)}</td>
      <td className="brightspace-grades-grade">{formatBrightspaceGradeText(row, grade)}</td>
    </tr>
  );
}

export function formatBrightspacePointsText(grade: GradeItem): string {
  if (grade.status === "exempt") return "- / -";
  if (grade.status === "bonus" && grade.earned === null) {
    return `- / ${trimNumber(grade.possible ?? 0)}`;
  }
  const earned =
    typeof grade.earned === "number" ? trimNumber(grade.earned) : "-";
  const possible =
    typeof grade.possible === "number" ? trimNumber(grade.possible) : "-";
  return `${earned} / ${possible}`;
}

export function formatBrightspaceWeightText(row: GradeRowContribution): string {
  if (
    typeof row.weightedEarned === "number" &&
    typeof row.weightedPossible === "number" &&
    row.weightedPossible > 0
  ) {
    return `${trimNumber(row.weightedEarned)} / ${trimNumber(row.weightedPossible)}`;
  }
  if (
    typeof row.weightedPossible === "number" &&
    row.weightedPossible > 0
  ) {
    return `- / ${trimNumber(row.weightedPossible)}`;
  }
  if (
    typeof row.item.weightedPossible === "number" &&
    row.item.weightedPossible > 0
  ) {
    return `- / ${trimNumber(row.item.weightedPossible)}`;
  }
  return "—";
}

export function formatBrightspaceGradeText(
  row: GradeRowContribution,
  grade: GradeItem,
): string {
  if (grade.status === "exempt") return "—";
  if (typeof row.scorePct === "number" && Number.isFinite(row.scorePct)) {
    return `${formatPercentage(row.scorePct)}%`;
  }
  if (typeof grade.scorePct === "number" && Number.isFinite(grade.scorePct)) {
    return `${formatPercentage(grade.scorePct)}%`;
  }
  return "-%";
}
