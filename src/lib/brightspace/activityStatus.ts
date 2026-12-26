import type { Assignment, Quiz, GradeItem, DashboardData, ContentNode } from "@/lib/types";

export type CompletionState = "complete" | "incomplete" | "unknown";
export type CompletionEvidence = { state: CompletionState; source: "submission" | "page"; label?: string };
export type ActivityStatus = {
  completion: CompletionState;
  color: "green" | "yellow" | "blue" | "light-red" | "red" | "gray";
  urgency: "complete" | "soon" | "urgent" | "overdue" | "later" | "unknown";
  explanation: string;
  source: "submission" | "page" | "gradebook" | "debug" | "none";
  lastRefreshedAt: string | null;
  gradeItemId?: string;
};
export type ActivityFields = {
  gradeItemId?: string | null;
  /**
   * The day (YYYY-MM-DD) Brightspace's calendar lists this activity on. It is
   * not a deadline: it only says when the activity is coming when no due date
   * is set, so it is used for ordering and urgency but never for "overdue".
   */
  calendarDate?: string | null;
  completionEvidence?: CompletionEvidence;
  activityStatus?: ActivityStatus;
};
export type Activity = ActivityFields & {
  id: string; courseId: string; title: string; url: string;
  kind: "assignment" | "quiz" | "external";
  dueDate?: string | null;
  isSubmitted?: boolean; isGraded?: boolean; submissionInfoAvailable?: boolean;
  completed?: boolean; completionDate?: string | null;
};
export type StatusOverride = { completion?: CompletionState; gradeItemId?: string | null };
export type ActivityRecord = { key: string; activity: Activity; status: ActivityStatus; grades: GradeItem[] };
export const activityKey = (a: Pick<Activity, "kind" | "courseId" | "id">) => `${a.kind}:${a.courseId}:${a.id}`;
export const normalizeActivityTitle = (value: string) => value.normalize("NFKC").replace(/\s*[-–—]\s*due\s*$/i, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();

export function isIndividualGrade(grade: GradeItem): boolean {
  return !grade.isCategoryRollup &&
    !["final calculated grade", "final adjusted grade"].includes(normalizeActivityTitle(grade.name || grade.title)) &&
    !["category", "calculated", "formula", "final"].some((name) => normalizeActivityTitle(grade.name || grade.title) === name) &&
    ![5, 6, 7, 8, 9].includes(grade.gradeObjectType ?? -1);
}
function createGradeMatcher(grades: GradeItem[]) {
  const byId = new Map<string, GradeItem[]>();
  const byTitle = new Map<string, GradeItem[]>();
  for (const grade of grades) {
    if (!isIndividualGrade(grade)) continue;
    for (const [map, value] of [[byId, grade.id], [byTitle, normalizeActivityTitle(grade.name || grade.title)]] as const) {
      const key = JSON.stringify([grade.courseId, value]);
      const bucket = map.get(key);
      if (bucket) bucket.push(grade); else map.set(key, [grade]);
    }
  }
  return (activity: Activity, override?: StatusOverride): GradeItem | undefined => {
    const id = override && 'gradeItemId' in override ? override.gradeItemId : activity.gradeItemId;
    if (id === null && override && 'gradeItemId' in override) return undefined;
    const matches = id ? byId.get(JSON.stringify([activity.courseId, id])) : byTitle.get(JSON.stringify([activity.courseId, normalizeActivityTitle(activity.title)]));
    return matches?.length === 1 ? matches[0] : undefined;
  };
}

export function matchActivityGrade(activity: Activity, grades: GradeItem[], override?: StatusOverride): GradeItem | undefined {
  return createGradeMatcher(grades)(activity, override);
}

// Date-only deadlines require a known LMS zone. Never silently use the computer's zone.
export function activityDueTime(value?: string | null, timeZone?: string): number | null {
  if (!value) return null;
  const calendarDate = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!calendarDate) return null;
  const dateCheck = new Date(`${calendarDate[0]}T00:00:00Z`);
  if (!Number.isFinite(dateCheck.getTime()) || dateCheck.toISOString().slice(0, 10) !== calendarDate[0]) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (!timeZone) return null;
    const [year, month, day] = value.split("-").map(Number);
    const target = Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    if (new Date(target).toISOString().slice(0, 10) !== value) return null;
    try {
      const formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
      let result = target;
      for (let i = 0; i < 3; i++) {
        const p = Object.fromEntries(formatter.formatToParts(result).map(p => [p.type, p.value]));
        const represented = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second, 999);
        const adjustment = target - represented;
        result += adjustment;
        if (!adjustment) break;
      }
      return result;
    } catch { return null; }
  }
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

type ResolveActivityOptions = { now?: number; timeZone?: string; lastRefreshedAt?: string | null; override?: StatusOverride };
export function resolveActivityStatus(activity: Activity | (Assignment | Quiz), grades: GradeItem[] = [], options: ResolveActivityOptions = {}): ActivityStatus {
  return resolveMatchedActivityStatus(activity as Activity, matchActivityGrade(activity as Activity, grades, options.override), options);
}

function resolveMatchedActivityStatus(a: Activity, grade: GradeItem | undefined, options: ResolveActivityOptions): ActivityStatus {
  let completion: CompletionState = "unknown";
  let source: ActivityStatus["source"] = "none";
  let label = "Status unavailable";
  if (a.completionEvidence && a.completionEvidence.state !== "unknown") {
    completion = a.completionEvidence.state; source = a.completionEvidence.source;
    label = a.completionEvidence.label || (completion === "complete" ? "Completed" : "Not submitted");
  } else if (a.isSubmitted || a.isGraded || a.completed === true || (a.completionDate && Number.isFinite(Date.parse(a.completionDate)))) {
    completion = "complete"; source = "submission"; label = a.isGraded ? "Graded" : "Submitted";
  } else if (a.submissionInfoAvailable === true) {
    completion = "incomplete"; source = "submission"; label = "Not submitted";
  }
  const positiveGrade = grade?.status === "graded" && [grade.earned, grade.score, grade.scorePct].some(value => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (completion === "unknown" && positiveGrade) { completion = "complete"; source = "gradebook"; label = "Graded · matched gradebook entry"; }
  if (options.override?.completion) { completion = options.override.completion; source = "debug"; label = completion === "complete" ? "Completed · Debug correction" : completion === "incomplete" ? "Not completed · Debug correction" : "Status unavailable · Debug correction"; }
  const base = { completion, source, lastRefreshedAt: options.lastRefreshedAt ?? null, gradeItemId: grade?.id };
  if (completion === "complete") return { ...base, color: "green", urgency: "complete", explanation: label };
  const due = activityDueTime(a.dueDate, options.timeZone);
  const scheduled = due === null && !a.dueDate ? activityDueTime(a.calendarDate, options.timeZone) : null;
  if (scheduled !== null) {
    const left = scheduled - (options.now ?? Date.now());
    const state = completion === "unknown" ? "completion unverified" : "not completed";
    if (left < 0) return { ...base, color: "gray", urgency: "unknown", explanation: `Calendar date passed · no due date · ${state}` };
    if (left <= 24 * 3600000) return { ...base, color: "light-red", urgency: "urgent", explanation: `On the calendar within 24 hours · no due date · ${state}` };
    if (left <= 72 * 3600000) return { ...base, color: "yellow", urgency: "soon", explanation: `On the calendar within 3 days · no due date · ${state}` };
    return { ...base, color: "blue", urgency: "later", explanation: `On the calendar later · no due date · ${state}` };
  }
  if (due === null) return { ...base, color: "gray", urgency: "unknown", explanation: completion === "unknown" ? `${label} · ${a.dueDate ? "deadline unavailable" : "no due date"}` : a.dueDate ? "Deadline unavailable" : "No due date" };
  // Missing submission data does not invalidate an independently known deadline.
  const detail = completion === "unknown" ? "completion unverified" : "not completed";
  const remaining = due - (options.now ?? Date.now());
  if (remaining < 0) return { ...base, color: "red", urgency: "overdue", explanation: completion === "unknown" ? "Deadline passed · completion unverified" : "Overdue · not completed" };
  if (remaining <= 24 * 3600000) return { ...base, color: "light-red", urgency: "urgent", explanation: `Due within 24 hours · ${detail}` };
  if (remaining <= 72 * 3600000) return { ...base, color: "yellow", urgency: "soon", explanation: `Due within 3 days · ${detail}` };
  return { ...base, color: "blue", urgency: "later", explanation: `Due later · ${detail}` };
}

export function buildActivityRecords(dashboard: DashboardData | null, overrides: Record<string, StatusOverride> = {}, now = Date.now(), timeZone?: string): ActivityRecord[] {
  return (dashboard?.snapshots ?? []).flatMap(snapshot => {
    const matchGrade = createGradeMatcher(snapshot.grades);
    const activities: Activity[] = [...snapshot.assignments.map(a => ({ ...a, kind: "assignment" as const })), ...snapshot.quizzes.map(a => ({ ...a, kind: "quiz" as const }))];
    function addContent(nodes: ContentNode[]) {
      for (const node of nodes) {
        if (node.children) addContent(node.children);
        const candidate: Activity = { ...node, courseId: snapshot.course.id, kind: "external" };
        if (node.type !== "module" && matchGrade(candidate) && !activities.some(a => normalizeActivityTitle(a.title) === normalizeActivityTitle(node.title))) activities.push(candidate);
      }
    }
    addContent(snapshot.content);
    // Grade-backed activities can appear only in the native calendar (external tools).
    const knownTitles = new Set(activities.map(activity => normalizeActivityTitle(activity.title)));
    const knownGradeIds = new Set(activities.map(activity => activity.gradeItemId).filter(Boolean));
    for (const grade of snapshot.grades.filter(isIndividualGrade)) {
      if (!knownGradeIds.has(grade.id) && !knownTitles.has(normalizeActivityTitle(grade.name || grade.title))) {
        activities.push({ id: `grade-${grade.id}`, courseId: snapshot.course.id, title: grade.name || grade.title, url: grade.url, kind: "external", gradeItemId: grade.id });
        knownGradeIds.add(grade.id); knownTitles.add(normalizeActivityTitle(grade.name || grade.title));
      }
    }
    const titleCounts = new Map<string, number>();
    for (const activity of activities) { const title = normalizeActivityTitle(activity.title); titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1); }
    return activities.map(activity => {
      const override = overrides[activityKey(activity)];
      const duplicateTitle = !activity.gradeItemId && !override?.gradeItemId && (titleCounts.get(normalizeActivityTitle(activity.title)) ?? 0) > 1;
      return { key: activityKey(activity), activity, grades: snapshot.grades, status: resolveMatchedActivityStatus(activity, duplicateTitle ? undefined : matchGrade(activity, override), { now, timeZone, override, lastRefreshedAt: dashboard?.lastSyncedAt }) };
    });
  });
}

function shallowEqual(left: object, right: object): boolean {
  const keys = Object.keys(left) as (keyof typeof left)[];
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
}

/** Time changes urgency, never activity identity or grade matching rules. */
export function refreshActivityRecords(records: ActivityRecord[], overrides: Record<string, StatusOverride>, now: number, timeZone?: string, lastRefreshedAt?: string | null): ActivityRecord[] {
  const titleCounts = new Map<string, number>();
  for (const { activity } of records) {
    const title = JSON.stringify([activity.courseId, normalizeActivityTitle(activity.title)]);
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }
  let changed = false;
  const gradeMatchers = new Map<GradeItem[], ReturnType<typeof createGradeMatcher>>();
  const next = records.map(record => {
    const override = overrides[record.key];
    const title = JSON.stringify([record.activity.courseId, normalizeActivityTitle(record.activity.title)]);
    const ambiguous = !record.activity.gradeItemId && !override?.gradeItemId && (titleCounts.get(title) ?? 0) > 1;
    let matchGrade = gradeMatchers.get(record.grades);
    if (!matchGrade) { matchGrade = createGradeMatcher(record.grades); gradeMatchers.set(record.grades, matchGrade); }
    const status = resolveMatchedActivityStatus(record.activity, ambiguous ? undefined : matchGrade(record.activity, override), { now, timeZone, override, lastRefreshedAt });
    if (shallowEqual(status, record.status)) return record;
    changed = true;
    return { ...record, status };
  });
  return changed ? next : records;
}

/** Preserve objects for unchanged activities so an unrelated course need not rerender. */
export function reuseActivityRecords(previous: ActivityRecord[], next: ActivityRecord[]): ActivityRecord[] {
  const byKey = new Map(previous.map(record => [record.key, record]));
  const stable = next.map(record => {
    const before = byKey.get(record.key);
    if (!before || before.grades !== record.grades || !shallowEqual(before.activity, record.activity)) return record;
    return shallowEqual(before.status, record.status) ? before : { ...record, activity: before.activity };
  });
  return previous.length === stable.length && stable.every((record, index) => record === previous[index]) ? previous : stable;
}

export function applyActivityRecords(dashboard: DashboardData | null, records: ActivityRecord[], timeZone?: string, previous?: DashboardData | null): DashboardData | null {
  if (!dashboard) return null;
  const byKey = new Map(records.map(r => [r.key, r]));
  function enrich<T extends Assignment | Quiz>(a: T, kind: Activity["kind"], before?: T): T {
    const time = activityDueTime(a.dueDate, timeZone);
    const record = byKey.get(activityKey({ ...a, kind }));
    const next = { ...a, dueDate: time === null ? null : new Date(time).toISOString(), calendarDate: a.dueDate ? null : record?.activity.calendarDate ?? a.calendarDate ?? null, activityStatus: record?.status };
    return before && shallowEqual(before, next) ? before : next;
  }
  // Grade-backed work that lives outside Brightspace's assignment and quiz
  // tools (publisher homework, in-class quizzes) has no row of its own. Once
  // the calendar says when it is coming, list it on To Do until that day ends.
  function calendarOnly(courseId: string): Quiz[] {
    return records
      .filter(r => r.activity.kind === "external" && r.activity.courseId === courseId && !r.activity.dueDate && r.activity.calendarDate && r.status.completion !== "complete" && ["urgent", "soon", "later"].includes(r.status.urgency))
      .map(r => ({ id: r.activity.id, courseId, title: r.activity.title, url: r.activity.url, dueDate: null, calendarDate: r.activity.calendarDate, calendarOnly: true, gradeItemId: r.activity.gradeItemId, activityStatus: r.status }));
  }
  const previousByCourse = new Map(previous?.snapshots.map(snapshot => [snapshot.course.id, snapshot]) ?? []);
  const snapshots = dashboard.snapshots.map(snapshot => {
    const before = previousByCourse.get(snapshot.course.id);
    const previousAssignments = new Map(before?.assignments.map(item => [item.id, item]) ?? []);
    const previousQuizzes = new Map(before?.quizzes.map(item => [item.id, item]) ?? []);
    const assignments = snapshot.assignments.map(item => enrich(item, "assignment", previousAssignments.get(item.id)));
    const quizzes = [...snapshot.quizzes.map(item => enrich(item, "quiz", previousQuizzes.get(item.id))), ...calendarOnly(snapshot.course.id).map(item => {
      const prior = previousQuizzes.get(item.id);
      return prior && shallowEqual(prior, item) ? prior : item;
    })];
    const sameAssignments = before && before.assignments.length === assignments.length && assignments.every((item, index) => item === before.assignments[index]);
    const sameQuizzes = before && before.quizzes.length === quizzes.length && quizzes.every((item, index) => item === before.quizzes[index]);
    const next = { ...snapshot, assignments: sameAssignments ? before.assignments : assignments, quizzes: sameQuizzes ? before.quizzes : quizzes };
    return before && shallowEqual(before, next) ? before : next;
  });
  const next = { ...dashboard, snapshots: previous && previous.snapshots.length === snapshots.length && snapshots.every((snapshot, index) => snapshot === previous.snapshots[index]) ? previous.snapshots : snapshots };
  return previous && shallowEqual(previous, next) ? previous : next;
}
