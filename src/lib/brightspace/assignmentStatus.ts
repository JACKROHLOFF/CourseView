import { resolveActivityStatus } from "./activityStatus";
import { isValid, parseISO } from "date-fns";
import type { Assignment, AssignmentSubmissionState } from "@/lib/types";

export function resolveAssignmentSubmissionState(
  assignment: Assignment,
  now = Date.now(),
): AssignmentSubmissionState {
  const dueTime = toTimestamp(assignment.dueDate);
  const latestSubmissionTime = latestTimestamp(
    assignment.lastSubmissionDate,
    assignment.completionDate,
  );
  const isPastDue = dueTime !== null && dueTime < now;

  if (assignment.isGraded) {
    return "graded";
  }

  if (assignment.isSubmitted) {
    if (
      dueTime !== null &&
      latestSubmissionTime !== null &&
      latestSubmissionTime > dueTime
    ) {
      return "late";
    }

    return "submitted";
  }

  // If Brightspace didn't expose per-user submission info for this folder,
  // don't pretend the assignment is missing — it may well be submitted.
  if (assignment.submissionInfoAvailable === false) {
    return "unknown";
  }

  if (isPastDue) {
    return "missing";
  }

  return "not-submitted";
}

export function formatAssignmentSubmissionState(
  state: AssignmentSubmissionState,
): string {
  switch (state) {
    case "graded":
      return "Graded";
    case "late":
      return "Late";
    case "missing":
      return "Missing";
    case "submitted":
      return "Submitted";
    case "unknown":
      return "Status unavailable";
    case "not-submitted":
    default:
      return "Not submitted";
  }
}

export function assignmentSubmissionTone(
  state: AssignmentSubmissionState,
): "good" | "ok" | "warn" | "mute-pill" {
  switch (state) {
    case "graded":
      return "good";
    case "submitted":
      return "ok";
    case "late":
    case "missing":
      return "warn";
    case "unknown":
    case "not-submitted":
    default:
      return "mute-pill";
  }
}

export function selectTodoAssignments(
  assignments: Assignment[],
  now = Date.now(),
): Assignment[] {
  return [...assignments]
    .filter((assignment) => isTodoAssignment(assignment, now))
    .sort((left, right) => compareTodoAssignments(left, right, now));
}

export function isTodoAssignment(
  assignment: Assignment,
  now = Date.now(),
): boolean {
  const status = assignment.activityStatus ?? resolveActivityStatus(assignment, [], { now });
  if (status.completion === "complete") return false;
  const dueTime = toTimestamp(assignment.dueDate);
  const state = resolveAssignmentSubmissionState(assignment, now);

  if (dueTime !== null && dueTime >= now) {
    return true;
  }

  // No usable deadline (the gray dot): keep it on the list until it is done.
  if (dueTime === null) {
    return true;
  }

  return status.completion === "incomplete" && (state === "missing" || (dueTime !== null && dueTime < now));
}

function compareTodoAssignments(
  left: Assignment,
  right: Assignment,
  now: number,
): number {
  const leftDue = toTimestamp(left.dueDate);
  const rightDue = toTimestamp(right.dueDate);
  const leftFuture = leftDue !== null && leftDue >= now;
  const rightFuture = rightDue !== null && rightDue >= now;

  if (leftFuture !== rightFuture) {
    return leftFuture ? -1 : 1;
  }

  if (leftDue !== null && rightDue !== null) {
    if (leftFuture && rightFuture) {
      return leftDue - rightDue;
    }

    return rightDue - leftDue;
  }

  if (leftDue !== null) {
    return -1;
  }

  if (rightDue !== null) {
    return 1;
  }

  return left.title.localeCompare(right.title);
}

function latestTimestamp(
  ...values: Array<string | null | undefined>
): number | null {
  let latest: number | null = null;

  for (const value of values) {
    const timestamp = toTimestamp(value);
    if (timestamp === null) {
      continue;
    }

    latest = latest === null ? timestamp : Math.max(latest, timestamp);
  }

  return latest;
}

function toTimestamp(value?: string | null): number | null {
  if (!value) {
    return null;
  }

  const parsed = parseISO(value);
  if (!isValid(parsed)) {
    return null;
  }

  return parsed.getTime();
}
