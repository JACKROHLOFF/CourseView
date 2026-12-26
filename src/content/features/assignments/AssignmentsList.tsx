import clsx from "clsx";
import { EyeOff } from "lucide-react";
import { ActivityDot } from "@/content/ActivityStatus";
import {
  assignmentSubmissionTone,
  formatAssignmentSubmissionState,
  resolveAssignmentSubmissionState,
} from "@/lib/brightspace/assignmentStatus";
import type { TodoItem } from "@/lib/brightspace/todoItems";
import type { CoursePreferences } from "@/lib/storage";
import type { Assignment, CourseSnapshot, Quiz } from "@/lib/types";
import { calendarDayString, safeDateString } from "@/lib/utils";
import { hiddenIdsForCourse } from "../shared/preferences";
import { HiddenItemPanel } from "../shared/ui";
import { absoluteUrl } from "../shared/urls";

export function TodoList({
  origin,
  items,
  onHide,
}: {
  origin: string;
  items: TodoItem[];
  onHide?: (assignment: Assignment) => void;
}) {
  if (items.length === 0) {
    return <p className="mute">No upcoming assignments or quizzes.</p>;
  }

  return (
    <ul className="rows compact-rows">
      {items.map((item) => (
        <TodoItemRow
          key={item.id}
          item={item}
          origin={origin}
          compact
          onHide={onHide}
        />
      ))}
    </ul>
  );
}

export function AssignmentsList({
  origin,
  preferences,
  rawSnapshot,
  snapshot,
  setAssignmentHidden,
}: {
  origin: string;
  preferences: CoursePreferences;
  rawSnapshot: CourseSnapshot;
  snapshot: CourseSnapshot;
  setAssignmentHidden?: (courseId: string, assignmentId: string, hidden: boolean) => void;
}) {
  if (snapshot.assignments.length === 0) {
    return (
      <>
        <p className="mute">Nothing in the dropbox.</p>
        {setAssignmentHidden && (
          <HiddenAssignmentsPanel
            origin={origin}
            snapshot={rawSnapshot}
            preferences={preferences}
            setAssignmentHidden={setAssignmentHidden}
          />
        )}
      </>
    );
  }

  const sorted = [...snapshot.assignments].sort((a, b) => {
    const aTime = a.dueDate ? new Date(a.dueDate).getTime() : Number.POSITIVE_INFINITY;
    const bTime = b.dueDate ? new Date(b.dueDate).getTime() : Number.POSITIVE_INFINITY;
    return aTime - bTime;
  });
  const completedAssignments = sorted.filter(isCompletedAssignmentForHiding);

  return (
    <>
    {setAssignmentHidden && completedAssignments.length > 0 && (
      <div className="list-toolbar">
        <button
          className="pill-button tight"
          type="button"
          onClick={() => {
            for (const assignment of completedAssignments) {
              setAssignmentHidden(assignment.courseId, assignment.id, true);
            }
          }}
        >
          <EyeOff size={13} />
          Hide completed
        </button>
      </div>
    )}
    <ul className="rows">
      {sorted.map((assignment) => (
        <AssignmentRow
          key={assignment.id}
          assignment={assignment}
          origin={origin}
          onHide={setAssignmentHidden
            ? (item) => setAssignmentHidden(item.courseId, item.id, true)
            : undefined}
        />
      ))}
    </ul>
    {setAssignmentHidden && (
      <HiddenAssignmentsPanel
        origin={origin}
        snapshot={rawSnapshot}
        preferences={preferences}
        setAssignmentHidden={setAssignmentHidden}
      />
    )}
    </>
  );
}

export function HiddenAssignmentsPanel({
  origin,
  preferences,
  snapshot,
  setAssignmentHidden,
}: {
  origin: string;
  preferences: CoursePreferences;
  snapshot: CourseSnapshot;
  setAssignmentHidden: (courseId: string, assignmentId: string, hidden: boolean) => void;
}) {
  const hiddenIds = hiddenIdsForCourse(preferences.hiddenAssignmentIds, snapshot.course.id);
  const hiddenAssignments = snapshot.assignments.filter((assignment) =>
    hiddenIds.has(assignment.id),
  );

  if (hiddenAssignments.length === 0) {
    return null;
  }

  return (
    <HiddenItemPanel
      title="Hidden assignments"
      items={hiddenAssignments.map((assignment) => ({
        id: assignment.id,
        title: assignment.title,
        url: assignment.url,
      }))}
      origin={origin}
      onRestore={(id) => setAssignmentHidden(snapshot.course.id, id, false)}
    />
  );
}

export function TodoItemRow({
  item,
  origin,
  compact = false,
  contextLabel,
  contextTitle,
  onHide,
}: {
  item: TodoItem;
  origin: string;
  compact?: boolean;
  contextLabel?: string;
  contextTitle?: string;
  onHide?: (assignment: Assignment) => void;
}) {
  if (item.kind === "quiz") {
    return (
      <QuizRow
        quiz={item.quiz}
        origin={origin}
        compact={compact}
        contextLabel={contextLabel}
        contextTitle={contextTitle}
      />
    );
  }

  return (
    <AssignmentRow
      assignment={item.assignment}
      origin={origin}
      compact={compact}
      contextLabel={contextLabel}
      contextTitle={contextTitle}
      onHide={onHide}
    />
  );
}

export function QuizRow({
  quiz,
  origin,
  compact = false,
  contextLabel,
  contextTitle,
}: {
  quiz: Quiz;
  origin: string;
  compact?: boolean;
  contextLabel?: string;
  contextTitle?: string;
}) {
  const detail = quiz.dueDate
    ? safeDateString(quiz.dueDate)
    : calendarDayString(quiz.calendarDate) ?? "No due date";

  return (
    <li>
      <div className={clsx("row", compact && "row-compact")}>
        <a
          className="row-main row-link-main"
          href={absoluteUrl(origin, quiz.url)}
          target="_blank"
          rel="noreferrer"
        >
          {compact ? (
            <span className="row-title row-title-inline">
              <ActivityDot status={quiz.activityStatus} title={quiz.title} url={quiz.url} courseId={quiz.courseId} />{quiz.title}
              <span className="row-inline-meta">
                {" "}
                · <ContextDetail label={contextLabel} title={contextTitle} detail={detail} />
              </span>
            </span>
          ) : (
            <>
              <span className="row-title"><ActivityDot status={quiz.activityStatus} title={quiz.title} url={quiz.url} courseId={quiz.courseId} />{quiz.title}</span>
              <span className="row-sub">
                <ContextDetail label={contextLabel} title={contextTitle} detail={detail} />
              </span>
            </>
          )}
        </a>
        <div className="row-side">
          <span className="grade-pill mute-pill">{quiz.calendarOnly ? "Calendar" : "Quiz"}</span>
        </div>
      </div>
    </li>
  );
}

export function AssignmentRow({
  assignment,
  origin,
  compact = false,
  contextLabel,
  contextTitle,
  onHide,
}: {
  assignment: Assignment;
  origin: string;
  compact?: boolean;
  contextLabel?: string;
  contextTitle?: string;
  onHide?: (assignment: Assignment) => void;
}) {
  const state = resolveAssignmentSubmissionState(assignment);
  const statusLabel = assignment.activityStatus ? (assignment.activityStatus.completion === "complete" ? (assignment.activityStatus.source === "gradebook" || assignment.isGraded ? "Graded" : "Completed") : assignment.activityStatus.completion === "unknown" ? "Status unavailable" : "Not submitted") : formatAssignmentSubmissionState(state);
  const detail = assignment.dueDate
    ? safeDateString(assignment.dueDate)
    : calendarDayString(assignment.calendarDate) ?? "No due date";

  return (
    <li>
      <div className={clsx("row", compact && "row-compact")}>
        <a
          className="row-main row-link-main"
          href={absoluteUrl(origin, assignment.url)}
          target="_blank"
          rel="noreferrer"
        >
          {compact ? (
            <span className="row-title row-title-inline">
              <ActivityDot status={assignment.activityStatus} title={assignment.title} url={assignment.url} courseId={assignment.courseId} />{assignment.title}
              <span className="row-inline-meta">
                {" "}
                · <ContextDetail label={contextLabel} title={contextTitle} detail={detail} />
              </span>
            </span>
          ) : (
            <>
              <span className="row-title"><ActivityDot status={assignment.activityStatus} title={assignment.title} url={assignment.url} courseId={assignment.courseId} />{assignment.title}</span>
              <span className="row-sub">
                <ContextDetail label={contextLabel} title={contextTitle} detail={detail} />
              </span>
            </>
          )}
        </a>
        <div className="row-side">
          <span
            className={clsx(
              "grade-pill",
              assignment.activityStatus?.completion === "complete" ? "good" : assignmentSubmissionTone(state),
            )}
          >
            {statusLabel}
          </span>
          {onHide && (
            <button
              className="row-action-button row-hover-action"
              type="button"
              aria-label={`Hide ${assignment.title}`}
              title="Hide assignment"
              onClick={() => onHide(assignment)}
            >
              <EyeOff size={13} />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

export function isCompletedAssignmentForHiding(assignment: Assignment): boolean {
  if (assignment.activityStatus) return assignment.activityStatus.completion === "complete";
  const state = resolveAssignmentSubmissionState(assignment);
  return assignment.completed === true || state === "submitted" || state === "graded";
}

/** "BUAD-280 · Mon, Nov 9", with the full course name on hover. */
function ContextDetail({
  label,
  title,
  detail,
}: {
  label?: string;
  title?: string;
  detail: string;
}) {
  if (!label) {
    return <>{detail}</>;
  }
  return (
    <>
      <span title={title && title !== label ? title : undefined}>{label}</span>
      {` · ${detail}`}
    </>
  );
}
