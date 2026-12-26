import type {
  Announcement,
  Assignment,
  ContentNode,
  Course,
  Quiz,
} from "@/lib/types";
import { stripHtml } from "@/lib/utils";
import { normalizeGrades as normalizeGradeItems } from "./gradePipeline";

export type SupportedVersions = {
  lp: string;
  le: string;
};

export function extractSupportedVersions(
  payload: Array<{ ProductCode?: string; LatestVersion?: string }>,
): SupportedVersions {
  const lp = payload.find((item) => item.ProductCode === "lp")?.LatestVersion ?? "1.49";
  const le = payload.find((item) => item.ProductCode === "le")?.LatestVersion ?? "1.93";
  return { lp, le };
}

export function isCourseOffering(item: any): boolean {
  const orgUnit = item?.OrgUnit ?? item?.orgUnit ?? {};
  const type = orgUnit.Type ?? orgUnit.type ?? {};
  const typeId = type.Id ?? type.id;
  const code = (type.Code ?? type.code ?? "").toString().toLowerCase();

  if (typeof typeId === "number") {
    return typeId === 3;
  }
  if (code) {
    return code.includes("course");
  }
  return true;
}

export function normalizeCourse(item: any): Course {
  const orgUnit = item.OrgUnit ?? item.orgUnit ?? item;
  const id = String(orgUnit.Id ?? orgUnit.id ?? item.OrgUnitId ?? item.orgUnitId ?? "0");
  const homeUrl =
    orgUnit.HomeUrl ??
    orgUnit.homeUrl ??
    orgUnit.Url ??
    orgUnit.url ??
    `/d2l/home/${id}`;

  return {
    id,
    name: orgUnit.Name ?? orgUnit.name ?? "Untitled Course",
    code: orgUnit.Code ?? orgUnit.code,
    startDate: orgUnit.StartDate ?? orgUnit.startDate ?? null,
    endDate: orgUnit.EndDate ?? orgUnit.endDate ?? null,
    isActive: Boolean(
      orgUnit.IsActive ??
        orgUnit.isActive ??
        item.Access?.IsActive ??
        item.access?.isActive ??
        true,
    ),
    description: orgUnit.Description?.Html ?? orgUnit.description?.html ?? "",
    color: orgUnit.Color ?? orgUnit.color ?? "",
    imageUrl: orgUnit.ImageUrl ?? orgUnit.imageUrl ?? "",
    homeUrl,
  };
}

export function normalizeAssignments(courseId: string, payload: any[]): Assignment[] {
  return (payload ?? [])
    .map((item) => {
    const id = String(item.Id ?? item.id);
    const title = item.Name ?? item.name ?? "Untitled assignment";
    const rawUrl = item.Url ?? item.url ?? null;
    const submissionSummary = summarizeAssignmentSubmissions(
      item.SubmissionSummary ?? item.submissionSummary ?? item.EntityDropbox ?? item.entityDropbox,
    );

    const hasLegacySubmittedFlag =
      typeof (item.IsSubmitted ?? item.isSubmitted) === "boolean";
    const submissionInfoAvailable =
      submissionSummary.isSubmitted !== null || hasLegacySubmittedFlag;
    const resolvedIsSubmitted =
      submissionSummary.isSubmitted ??
      Boolean(item.IsSubmitted ?? item.isSubmitted ?? false);

    return {
      id,
      courseId,
      title,
      dueDate: item.DueDate ?? item.dueDate ?? null,
      gradeItemId: item.GradeItemId != null ? String(item.GradeItemId) : undefined,
      pointsPossible:
        item.MaxPoints ?? item.maxPoints ?? item.OutOf ?? item.outOf ?? null,
      url: rawUrl ?? `/d2l/lms/dropbox/user/folders_list.d2l?ou=${courseId}`,
      completed: resolvedIsSubmitted,
      isSubmitted: resolvedIsSubmitted,
      isGraded: submissionSummary.isGraded ?? false,
      submissionInfoAvailable,
      lastSubmissionDate: submissionSummary.lastSubmissionDate ?? null,
      completionDate: submissionSummary.completionDate ?? null,
      submissionStatusRaw: submissionSummary.status ?? null,
      source: "api" as const,
    };
    })
    .filter((assignment) => !isIgnoredAssignmentPlaceholder(assignment));
}

export function normalizeQuizzes(courseId: string, payload: any[]): Quiz[] {
  return (payload ?? []).map((item) => {
    const id = String(item.Id ?? item.id);
    return {
      id,
      courseId,
      title: item.Name ?? item.name ?? "Untitled quiz",
      gradeItemId: item.GradeItemId != null ? String(item.GradeItemId) : undefined,
      completionEvidence: typeof item.IsSubmitted === "boolean"
        ? { state: item.IsSubmitted ? "complete" as const : "incomplete" as const, source: "submission" as const }
        : item.IsCompleted === true
          ? { state: "complete" as const, source: "submission" as const, label: "Completed" }
          : undefined,
      // Many quizzes only set a closing time; that is the deadline students see.
      dueDate: item.DueDate ?? item.dueDate ?? item.EndDate ?? item.endDate ?? null,
      endDate: item.EndDate ?? item.endDate ?? null,
      pointsPossible: item.MaximumScore ?? item.maximumScore ?? item.OutOf ?? null,
      url:
        item.Url ??
        item.url ??
        `/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${id}&ou=${courseId}`,
    };
  });
}

export function normalizeAnnouncements(courseId: string, payload: any[]): Announcement[] {
  return (payload ?? []).map((item) => ({
    id: String(item.Id ?? item.id),
    courseId,
    title: item.Title ?? item.title ?? "Untitled announcement",
    body: stripHtml(item.Body?.Html ?? item.Body?.Text ?? item.body ?? ""),
    publishedAt: item.StartDate ?? item.startDate ?? item.PostDate ?? null,
    url: item.Url ?? item.url ?? `/d2l/home/${courseId}`,
  }));
}

export function normalizeGrades(courseId: string, payload: any[]) {
  return normalizeGradeItems(courseId, payload);
}

export function normalizeContentTree(courseId: string, payload: any): ContentNode[] {
  if (!payload) {
    return [];
  }

  const modules =
    payload.Modules ??
    payload.modules ??
    (Array.isArray(payload) ? payload : []);

  return (modules as any[]).map((module) => normalizeContentModule(courseId, module));
}

function normalizeContentModule(courseId: string, module: any): ContentNode {
  const moduleId = module.ModuleId ?? module.moduleId ?? module.Id ?? module.id;
  const topics = (module.Topics ?? module.topics ?? []).map((topic: any) => {
    const topicId = topic.TopicId ?? topic.topicId ?? topic.Id ?? topic.id;
    return {
      id: `topic-${topicId}`,
      courseId,
      title: topic.Title ?? topic.title ?? "Untitled topic",
      type: "topic" as const,
      url:
        topic.Url ??
        topic.url ??
        `/d2l/le/content/${courseId}/viewContent/${topicId}/View`,
      downloadUrl: topic.Url ?? topic.url,
      description: topic.ShortTitle ?? topic.shortTitle ?? "",
      children: [],
    };
  });

  const nested = (module.Modules ?? module.modules ?? []).map((child: any) =>
    normalizeContentModule(courseId, child),
  );

  return {
    id: `module-${moduleId}`,
    courseId,
    title: module.Title ?? module.title ?? "Untitled module",
    type: "module",
    url:
      module.Url ??
      module.url ??
      `/d2l/le/content/${courseId}/Home?itemIdentifier=D2L.LE.Content.ContentObject.ModuleCO-${moduleId}`,
    description: module.Description?.Text ?? module.description?.text ?? "",
    children: [...topics, ...nested],
  };
}

function summarizeAssignmentSubmissions(value: any): {
  isSubmitted: boolean | null;
  isGraded: boolean | null;
  lastSubmissionDate: string | null;
  completionDate: string | null;
  status: Assignment["submissionStatusRaw"];
} {
  const entities = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? [value]
      : [];

  let isSubmitted = false;
  let sawSubmissionInfo = false;
  let isGraded = false;
  let lastSubmissionDate: string | null = null;
  let completionDate: string | null = null;
  let status: Assignment["submissionStatusRaw"] = null;

  for (const entity of entities) {
    const nextStatus = normalizeEntityDropboxStatus(entity?.Status ?? entity?.status);
    if (nextStatus) {
      sawSubmissionInfo = true;
      status = preferSubmissionStatus(status, nextStatus);
      if (nextStatus === "submitted") {
        isSubmitted = true;
      }
    }

    const submissions = Array.isArray(entity?.Submissions ?? entity?.submissions)
      ? entity.Submissions ?? entity.submissions
      : [];

    if (submissions.length > 0) {
      sawSubmissionInfo = true;
      isSubmitted = true;
    }

    for (const submission of submissions) {
      const submissionDate = submission?.SubmissionDate ?? submission?.submissionDate ?? null;
      if (typeof submissionDate === "string") {
        if (lastSubmissionDate === null) {
          lastSubmissionDate = submissionDate;
        } else if (submissionDate > lastSubmissionDate) {
          lastSubmissionDate = submissionDate;
        }
      }
    }

    const nextCompletionDate =
      entity?.CompletionDate ?? entity?.completionDate ?? null;
    if (typeof nextCompletionDate === "string") {
      sawSubmissionInfo = true;
      isSubmitted = true;
      if (completionDate === null) {
        completionDate = nextCompletionDate;
      } else if (nextCompletionDate > completionDate) {
        completionDate = nextCompletionDate;
      }
    }

    if (entity?.Feedback?.IsGraded === true || entity?.feedback?.isGraded === true) {
      sawSubmissionInfo = true;
      isGraded = true;
      isSubmitted = true;
    }
  }

  return {
    isSubmitted: sawSubmissionInfo ? isSubmitted : null,
    isGraded: sawSubmissionInfo ? isGraded : null,
    lastSubmissionDate,
    completionDate,
    status,
  };
}

function normalizeEntityDropboxStatus(value: unknown): Assignment["submissionStatusRaw"] {
  if (typeof value === "number") {
    switch (value) {
      case 0:
        return "unsubmitted";
      case 1:
        return "submitted";
      case 2:
        return "draft";
      case 3:
        return "published";
      default:
        return null;
    }
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (
      normalized === "unsubmitted" ||
      normalized === "submitted" ||
      normalized === "draft" ||
      normalized === "published"
    ) {
      return normalized;
    }
  }

  return null;
}

function preferSubmissionStatus(
  current: Assignment["submissionStatusRaw"],
  next: Assignment["submissionStatusRaw"],
): Assignment["submissionStatusRaw"] {
  const rank: Record<NonNullable<Assignment["submissionStatusRaw"]>, number> = {
    unsubmitted: 0,
    submitted: 1,
    draft: 2,
    published: 3,
  };

  if (!current) {
    return next;
  }

  if (!next) {
    return current;
  }

  return rank[next] >= rank[current] ? next : current;
}

function isIgnoredAssignmentPlaceholder(assignment: Assignment): boolean {
  const normalizedTitle = assignment.title.trim().toLowerCase();
  if (
    normalizedTitle === "notifications" ||
    normalizedTitle === "account settings" ||
    normalizedTitle === "read" ||
    normalizedTitle === "read feedback" ||
    normalizedTitle === "feedback read" ||
    normalizedTitle === "feedback" ||
    normalizedTitle === "overall feedback" ||
    normalizedTitle === "unread" ||
    normalizedTitle === "unread feedback" ||
    normalizedTitle === "feedback unread"
  ) {
    return true;
  }

  const isFallbackListUrl = assignment.url.includes("/d2l/lms/dropbox/user/folders_list.d2l");
  if (!isFallbackListUrl) {
    return false;
  }

  const titleLooksLikeGrade = /\bgrade(s|d)?\b|\bscore(s)?\b/.test(normalizedTitle);
  return titleLooksLikeGrade;
}
