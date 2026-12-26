import { describe, expect, it } from "vitest";
import { selectTodoAssignments } from "@/lib/brightspace/assignmentStatus";
import {
  countDueSoonItems,
  isUpcomingQuiz,
  selectTodoItems,
} from "@/lib/brightspace/todoItems";
import type { Assignment, Quiz } from "@/lib/types";

const NOW = new Date("2026-04-22T12:00:00.000Z").getTime();

describe("todo items with quizzes", () => {
  it("keeps existing assignment to-do membership unchanged", () => {
    const assignments = [
      createAssignment({
        id: "future-1",
        title: "Future sooner",
        dueDate: "2026-04-23T23:59:00.000Z",
      }),
      createAssignment({
        id: "missing-1",
        title: "Overdue",
        dueDate: "2026-04-21T23:59:00.000Z",
        submissionStatusRaw: "unsubmitted",
      }),
    ];

    expect(selectTodoItems(assignments, [], NOW).map((item) => item.id)).toEqual(
      selectTodoAssignments(assignments, NOW).map(
        (assignment) => `assignment:${assignment.courseId}:${assignment.id}`,
      ),
    );
  });

  it("includes future and undated quizzes and ignores past ones", () => {
    const items = selectTodoItems(
      [],
      [
        createQuiz({
          id: "future-quiz",
          title: "Future quiz",
          dueDate: "2026-04-24T23:59:00.000Z",
        }),
        createQuiz({
          id: "past-quiz",
          title: "Past quiz",
          dueDate: "2026-04-20T23:59:00.000Z",
        }),
        createQuiz({
          id: "undated-quiz",
          title: "Undated quiz",
          dueDate: null,
        }),
      ],
      NOW,
    );

    // Undated work (the gray dot) stays on the list, after everything dated.
    expect(items.map((item) => item.id)).toEqual([
      "quiz:course-1:future-quiz",
      "quiz:course-1:undated-quiz",
    ]);
    // ...unless the quiz has already closed, or is done.
    expect(
      isUpcomingQuiz(createQuiz({ dueDate: null, endDate: "2026-04-20T23:59:00.000Z" }), NOW),
    ).toBe(false);
    expect(
      isUpcomingQuiz(
        createQuiz({
          dueDate: null,
          completionEvidence: { state: "complete", source: "submission" },
        }),
        NOW,
      ),
    ).toBe(false);
    expect(isUpcomingQuiz(createQuiz({ dueDate: "2026-04-20T23:59:00.000Z" }), NOW)).toBe(false);
  });

  it("sorts an earlier quiz before a later assignment", () => {
    const items = selectTodoItems(
      [
        createAssignment({
          id: "later-assignment",
          title: "Later assignment",
          dueDate: "2026-04-25T23:59:00.000Z",
        }),
      ],
      [
        createQuiz({
          id: "sooner-quiz",
          title: "Sooner quiz",
          dueDate: "2026-04-23T23:59:00.000Z",
        }),
      ],
      NOW,
    );

    expect(items.map((item) => item.kind)).toEqual(["quiz", "assignment"]);
    expect(items.map((item) => item.title)).toEqual(["Sooner quiz", "Later assignment"]);
  });

  it("orders an undated item by the day the calendar lists it on", () => {
    const items = selectTodoItems(
      [createAssignment({ id: "later", title: "Later", dueDate: "2026-04-28T23:59:00.000Z" })],
      [
        createQuiz({ id: "calendar", title: "Quiz 3", dueDate: null, calendarDate: "2026-04-25" }),
        createQuiz({ id: "undated", title: "Undated", dueDate: null }),
      ],
      NOW,
    );

    expect(items.map((item) => item.title)).toEqual(["Quiz 3", "Later", "Undated"]);
    expect(
      countDueSoonItems([], [createQuiz({ dueDate: null, calendarDate: "2026-04-25" })], NOW),
    ).toBe(1);
  });

  it("counts due-soon quizzes without treating past quizzes as due this week", () => {
    expect(
      countDueSoonItems(
        [
          createAssignment({
            dueDate: "2026-04-24T23:59:00.000Z",
          }),
        ],
        [
          createQuiz({ dueDate: "2026-04-26T12:00:00.000Z" }),
          createQuiz({ dueDate: "2026-04-10T12:00:00.000Z" }),
        ],
        NOW,
      ),
    ).toBe(2);
  });
});

function createAssignment(overrides: Partial<Assignment> = {}): Assignment {
  return {
    id: "assignment-1",
    courseId: "course-1",
    title: "Assignment",
    dueDate: "2026-04-24T23:59:00.000Z",
    pointsPossible: 10,
    url: "/assignment",
    completed: false,
    isSubmitted: false,
    isGraded: false,
    submissionInfoAvailable: true,
    lastSubmissionDate: null,
    completionDate: null,
    submissionStatusRaw: null,
    source: "api",
    ...overrides,
  };
}

function createQuiz(overrides: Partial<Quiz> = {}): Quiz {
  return {
    id: "quiz-1",
    courseId: "course-1",
    title: "Quiz",
    dueDate: "2026-04-24T23:59:00.000Z",
    pointsPossible: 10,
    url: "/quiz",
    ...overrides,
  };
}
