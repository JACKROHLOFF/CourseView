import { useMemo } from "react";
import { buildRunningTotalSnapshot, type RunningTotalSnapshot } from "@/lib/brightspace/runningTotal";
import type { CourseSnapshot, GradeMetric } from "@/lib/types";
import { BrightspaceGradesTable } from "./BrightspaceGradesTable";
import { formatMetricPercentage, formatMetricPoints, trimNumber } from "./gradeFormatting";

export function GradesList({ snapshot }: { snapshot: CourseSnapshot }) {
  const { grades, gradeCategories: categories, gradeSummary } = snapshot;
  const baseline = useMemo(() => buildRunningTotalSnapshot(grades, categories), [grades, categories]);
  const baselineMetric = gradeSummary.preferred ??
    gradeSummary.officialFinalCalculatedGrade ?? gradeSummary.localCalculatedGrade;

  return (
    <div className="grades-panel brightspace-grades-shell">
      <BrightspaceRunningTotalSummary baseline={baseline} baselineMetric={baselineMetric} gradeSummary={gradeSummary} />
      {grades.length === 0 ? <p className="mute">No grades posted yet.</p> : <BrightspaceGradesTable snapshot={baseline} />}
    </div>
  );
}

/** Brightspace's current running-total widget, using the same rows as the table. */
export function BrightspaceRunningTotalSummary({
  baseline,
  baselineMetric,
  gradeSummary,
}: {
  baseline: RunningTotalSnapshot;
  baselineMetric: GradeMetric | null;
  gradeSummary: CourseSnapshot["gradeSummary"];
}) {
  const baselineWeightText = (gradeSummary.localCalculatedGrade ? formatWeightedTotal(baseline.total) : null) ??
    formatMetricPoints(baselineMetric);
  return (
    <section className="brightspace-running-total" aria-label="Running Total Grade">
      <h2 className="brightspace-running-total-heading">Running Total Grade</h2>
      <div className="brightspace-running-total-columns">
        <div className="brightspace-running-total-card">
          <span className="brightspace-running-total-label">Weight Achieved</span>
          <strong className="brightspace-running-total-value">{baselineWeightText ?? "—"}</strong>
          <span className="brightspace-running-total-pct">{formatMetricPercentage(baselineMetric)}</span>
        </div>
      </div>
      {gradeSummary.warning && <p className="brightspace-running-total-warning">{gradeSummary.warning}</p>}
    </section>
  );
}

export function formatWeightedTotal(
  total: { earned: number; possible: number } | null,
): string | null {
  if (!total) return null;
  if (
    typeof total.earned !== "number" ||
    typeof total.possible !== "number" ||
    total.possible <= 0
  ) {
    return null;
  }
  return `${trimNumber(total.earned)} / ${trimNumber(total.possible)}`;
}
