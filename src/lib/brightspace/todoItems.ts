import { resolveActivityStatus } from "./activityStatus";
import { isValid, parseISO } from "date-fns";
import { selectTodoAssignments } from "@/lib/brightspace/assignmentStatus";
import type { Assignment, Quiz } from "@/lib/types";
import { calendarDayEnd } from "@/lib/utils";

export type TodoItem =
  | {
      kind: "assignment";
      id: string;
      courseId: string;
      title: string;
      url: string;
      dueDate?: string | null;
      calendarDate?: string | null;
      assignment: Assignment;
    }
  | {
      kind: "quiz";
      id: string;
      courseId: string;
      title: string;
      url: string;
      dueDate?: string | null;
      calendarDate?: string | null;
      quiz: Quiz;
    };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function selectTodoItems(
  assignments: Assignment[],
  quizzes: Quiz[] = [],
  now = Date.now(),
): TodoItem[] {
  const assignmentItems = selectTodoAssignments(assignments, now).map(
    assignmentToTodoItem,
  );
  const quizItems = quizzes
    .filter((quiz) => isUpcomingQuiz(quiz, now))
    .map(quizToTodoItem);

  return [...assignmentItems, ...quizItems].sort((left, right) =>
    compareTodoItems(left, right, now),
  );
}

export function isUpcomingQuiz(quiz: Quiz, now = Date.now()): boolean {
  if ((quiz.activityStatus ?? resolveActivityStatus(quiz)).completion === "complete") return false;
  const dueTime = toTimestamp(quiz.dueDate);
  if (dueTime !== null) return dueTime >= now;
  // No usable deadline: still something to do, unless the quiz has closed.
  const endTime = toTimestamp(quiz.endDate);
  return endTime === null || endTime >= now;
}

export function countDueSoonItems(
  assignments: Assignment[],
  quizzes: Quiz[] = [],
  now = Date.now(),
): number {
  return [...assignments, ...quizzes].filter((item) =>
    (item.activityStatus ?? resolveActivityStatus(item, [], { now })).completion !== "complete" && isDueSoon(todoTime(item), now),
  ).length;
}

export function countTodoItems(
  assignments: Assignment[],
  quizzes: Quiz[] = [],
  now = Date.now(),
): number {
  return selectTodoItems(assignments, quizzes, now).length;
}

function assignmentToTodoItem(assignment: Assignment): TodoItem {
  return {
    kind: "assignment",
    id: `assignment:${assignment.courseId}:${assignment.id}`,
    courseId: assignment.courseId,
    title: assignment.title,
    url: assignment.url,
    dueDate: assignment.dueDate,
    calendarDate: assignment.calendarDate,
    assignment,
  };
}

function quizToTodoItem(quiz: Quiz): TodoItem {
  return {
    kind: "quiz",
    id: `quiz:${quiz.courseId}:${quiz.id}`,
    courseId: quiz.courseId,
    title: quiz.title,
    url: quiz.url,
    dueDate: quiz.dueDate,
    calendarDate: quiz.calendarDate,
    quiz,
  };
}

/**
 * When an item is coming: its deadline, or — with no due date — the end of
 * the day Brightspace's calendar lists it on.
 */
export function todoTime(item: { dueDate?: string | null; calendarDate?: string | null }): number | null {
  return toTimestamp(item.dueDate) ?? calendarDayEnd(item.calendarDate);
}

function isDueSoon(dueTime: number | null, now: number): boolean {
  return dueTime !== null && dueTime >= now && dueTime - now <= WEEK_MS;
}

function compareTodoItems(left: TodoItem, right: TodoItem, now: number): number {
  const leftDue = todoTime(left);
  const rightDue = todoTime(right);
  const leftFuture = leftDue !== null && leftDue >= now;
  const rightFuture = rightDue !== null && rightDue >= now;

  if (leftFuture !== rightFuture) {
    return leftFuture ? -1 : 1;
  }

  if (leftDue !== null && rightDue !== null) {
    if (leftFuture && rightFuture) {
      const byDue = leftDue - rightDue;
      if (byDue !== 0) {
        return byDue;
      }
    } else {
      const byDue = rightDue - leftDue;
      if (byDue !== 0) {
        return byDue;
      }
    }
  } else if (leftDue !== null) {
    return -1;
  } else if (rightDue !== null) {
    return 1;
  }

  return left.title.localeCompare(right.title);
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
