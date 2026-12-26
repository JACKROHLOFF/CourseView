import { PageBridgeClient } from "@/lib/bridge";
import { CONTENT_REFRESH_MS } from "@/lib/dashboardSync";
import type {
  Assignment,
  ContentNode,
  CourseSnapshot,
  GradeCategoryDefinition,
  GradeItem,
  GradeMetric,
  GradeSummary,
} from "@/lib/types";
import {
  BrightspaceSyncError,
  SESSION_EXPIRED_MESSAGE,
  brightspaceFailureOf,
  firstFatalRejection,
} from "./errors";

/** Courses whose reconciliation note was already written to the console on this page. */
const reconciliationNoted = new Set<string>();
import {
  extractSupportedVersions,
  isCourseOffering,
  normalizeAnnouncements,
  normalizeAssignments,
  normalizeContentTree,
  normalizeCourse,
  normalizeGrades,
  normalizeQuizzes,
} from "./normalizers";
import {
  mergeAssignmentFallbackData,
  parseAssignmentsPageHtml,
  primarySubmissionEvidenceIsWeak,
} from "./assignmentFallback";
import {
  applyGradeObjectMetadata,
  buildGradeSummary,
  mergeGradeItems,
  normalizeGradeCategories,
  normalizeGradeSetup,
  normalizeOfficialFinalGrade,
  parseGradesPageHtml,
} from "./gradePipeline";
import { finalizeGradesAfterMerge } from "./gradeDiagnostics";
import {
  applyLearnerGradeExemptions,
  gradeItemsMatchOfficialTotal,
  parseLearnerGradeExemptions,
  resolveGradesToOfficialTotal,
  type GradeReconciliationStatus,
} from "./gradeReconciliation";

type VersionInfo = {
  lp: string;
  le: string;
};

type BrightspaceApiObject = Record<string, unknown>;

type BrightspacePagingInfo = {
  HasMoreItems?: boolean;
  hasMoreItems?: boolean;
  Bookmark?: string;
  bookmark?: string;
};

type BrightspaceApiCollection<T = BrightspaceApiObject> = {
  Items?: T[];
  items?: T[];
  PagingInfo?: BrightspacePagingInfo;
  pagingInfo?: BrightspacePagingInfo;
};

type BrightspaceEnrollment = BrightspaceApiObject;
type BrightspaceAnnouncement = BrightspaceApiObject;
type BrightspaceAssignmentSubmission = BrightspaceApiObject;

type BrightspaceAssignmentFolder = BrightspaceApiObject & {
  Id?: string | number;
  id?: string | number;
  SubmissionSummary?: BrightspaceAssignmentSubmission | BrightspaceAssignmentSubmission[] | null;
  submissionSummary?: BrightspaceAssignmentSubmission | BrightspaceAssignmentSubmission[] | null;
  EntityDropbox?: BrightspaceAssignmentSubmission | BrightspaceAssignmentSubmission[] | null;
  entityDropbox?: BrightspaceAssignmentSubmission | BrightspaceAssignmentSubmission[] | null;
};

type BrightspaceQuiz = BrightspaceApiObject;
type BrightspaceGradeValue = BrightspaceApiObject;
type BrightspaceGradeObject = BrightspaceApiObject;
type BrightspaceGradeCategory = BrightspaceApiObject;
type BrightspaceGradeSetup = BrightspaceApiObject & {
  GradingSystem?: string;
  gradingSystem?: string;
  IsNullGradeZero?: boolean;
  isNullGradeZero?: boolean;
};

type BrightspaceContentToc = BrightspaceApiObject & {
  Modules?: BrightspaceApiObject[];
  modules?: BrightspaceApiObject[];
};

type BrightspaceOfficialFinalGrade = BrightspaceApiObject & {
  PointsNumerator?: number | string | null;
  pointsNumerator?: number | string | null;
  PointsDenominator?: number | string | null;
  pointsDenominator?: number | string | null;
  WeightedNumerator?: number | string | null;
  weightedNumerator?: number | string | null;
  WeightedDenominator?: number | string | null;
  weightedDenominator?: number | string | null;
  DisplayedGrade?: string | null;
  displayedGrade?: string | null;
};

export type CourseSnapshotOptions = {
  /** The cached snapshot for this course, used to reuse fresh content. */
  previous?: Pick<CourseSnapshot, "content" | "contentSyncedAt"> | null;
  now?: number;
};

export class BrightspaceClient {
  private bridge = new PageBridgeClient({
    purpose: "dashboard",
    budgetClass: "metadata",
  });
  private versions: VersionInfo | null = null;
  private currentUserIdPromise: Promise<string | null> | null = null;

  async getVersions(): Promise<VersionInfo> {
    if (this.versions) {
      return this.versions;
    }

    try {
      const payload = await this.bridge.fetchJson<
        Array<{ ProductCode?: string; LatestVersion?: string }>
      >({
        path: "/d2l/api/versions/",
      });
      this.versions = extractSupportedVersions(payload ?? []);
    } catch {
      this.versions = { lp: "1.49", le: "1.93" };
    }
    return this.versions;
  }

  async getCourses() {
    const { lp } = await this.getVersions();
    const items: BrightspaceEnrollment[] = [];
    let bookmark = "";

    while (true) {
      const separator = bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : "";
      let payload: BrightspaceApiCollection<BrightspaceEnrollment> | null;
      try {
        payload = await this.bridge.fetchJson<
          BrightspaceApiCollection<BrightspaceEnrollment>
        >({
          path: `/d2l/api/lp/${lp}/enrollments/myenrollments/?sortBy=-StartDate&pageSize=200${separator}`,
        });
      } catch (error) {
        // A signed-in student can always list their own enrollments, so a
        // 403 here means the session behind the page is no longer valid
        // (Brightspace answers 403, not 401, once it lapses).
        if (brightspaceFailureOf(error) === "forbidden") {
          throw new BrightspaceSyncError("session-expired", SESSION_EXPIRED_MESSAGE);
        }
        throw error;
      }
      const currentItems = payload?.Items ?? payload?.items ?? [];
      items.push(...currentItems);

      const paging = payload?.PagingInfo ?? payload?.pagingInfo;
      if (!paging?.HasMoreItems && !paging?.hasMoreItems) {
        break;
      }

      bookmark = paging?.Bookmark ?? paging?.bookmark ?? "";
      if (!bookmark) {
        break;
      }
    }

    return items
      .filter(isCourseOffering)
      .map(normalizeCourse)
      .filter((course) => course.isActive);
  }

  async getCourseSnapshot(
    courseId: string,
    _courseName?: string,
    options: CourseSnapshotOptions = {},
  ): Promise<Omit<CourseSnapshot, "course">> {
    const { le } = await this.getVersions();
    const now = options.now ?? Date.now();
    const reusableContent = reusablePreviousContent(options.previous, now);

    // Phase 1: the JSON API. The two HTML pages below are only fetched when
    // this data is incomplete, and the content TOC is reused while fresh.
    const [
      assignmentsPayload,
      quizzesPayload,
      announcementsPayload,
      gradesPayload,
      officialFinalGradePayload,
      contentPayload,
      gradeObjectsPayload,
      gradeCategoriesPayload,
      gradeSetupPayload,
    ] = await Promise.allSettled([
      this.bridge.fetchJson<BrightspaceApiCollection<BrightspaceAssignmentFolder>>({
        path: `/d2l/api/le/${le}/${courseId}/dropbox/folders/`,
      }),
      this.bridge.fetchJson<BrightspaceApiCollection<BrightspaceQuiz>>({
        path: `/d2l/api/le/${le}/${courseId}/quizzes/`,
      }),
      this.bridge.fetchJson<BrightspaceApiCollection<BrightspaceAnnouncement>>({
        path: `/d2l/api/le/${le}/${courseId}/news/`,
      }),
      this.bridge.fetchJson<
        BrightspaceApiCollection<BrightspaceGradeValue> | BrightspaceGradeValue[]
      >({
        path: `/d2l/api/le/${le}/${courseId}/grades/values/myGradeValues/`,
      }),
      this.bridge.fetchJson<BrightspaceOfficialFinalGrade>({
        path: `/d2l/api/le/${le}/${courseId}/grades/final/values/myGradeValue`,
      }),
      reusableContent
        ? Promise.resolve(null)
        : this.bridge.fetchJson<BrightspaceContentToc>({
            path: `/d2l/api/le/${le}/${courseId}/content/toc`,
          }),
      this.bridge.fetchJson<
        BrightspaceApiCollection<BrightspaceGradeObject> | BrightspaceGradeObject[]
      >({
        path: `/d2l/api/le/${le}/${courseId}/grades/`,
      }),
      this.bridge.fetchJson<
        BrightspaceApiCollection<BrightspaceGradeCategory> | BrightspaceGradeCategory[]
      >({
        path: `/d2l/api/le/${le}/${courseId}/grades/categories/`,
      }),
      this.bridge.fetchJson<BrightspaceGradeSetup>({
        path: `/d2l/api/le/${le}/${courseId}/grades/setup/`,
      }),
    ]);
    throwIfFatal([
      assignmentsPayload,
      quizzesPayload,
      announcementsPayload,
      gradesPayload,
      officialFinalGradePayload,
      contentPayload,
      gradeObjectsPayload,
      gradeCategoriesPayload,
      gradeSetupPayload,
    ]);

    const assignmentItems = unwrapArray(assignmentsPayload);
    const assignmentSubmissionMap: Record<string, BrightspaceAssignmentSubmission[]> = {};
    const apiAssignments = normalizeAssignments(
      courseId,
      assignmentItems.map((item) => {
        const id = String(item?.Id ?? item?.id ?? "");
        return {
          ...item,
          SubmissionSummary: assignmentSubmissionMap[id] ?? null,
        };
      }),
    );
    const rawGradeObjects =
      gradeObjectsPayload.status === "fulfilled" ? gradeObjectsPayload.value : null;
    const rawGradeCategories =
      gradeCategoriesPayload.status === "fulfilled"
        ? gradeCategoriesPayload.value
        : null;
    const apiGrades = applyGradeObjectMetadata(
      normalizeGrades(courseId, unwrapArray(gradesPayload)),
      rawGradeObjects,
    );
    const gradeCategories = normalizeGradeCategories(rawGradeCategories);
    const gradeSetup = normalizeGradeSetup(
      gradeSetupPayload.status === "fulfilled" ? gradeSetupPayload.value : null,
    );
    const apiOfficialFinalGrade = normalizeOfficialFinalGrade(
      officialFinalGradePayload.status === "fulfilled"
        ? officialFinalGradePayload.value
        : null,
      gradeSetup,
    );

    // Phase 2: scrape the HTML pages only when the API left a gap. HTML
    // scraping is the most fragile part when D2L updates its UI.
    const needAssignmentsPage = assignmentsNeedPageFallback(
      assignmentsPayload.status === "fulfilled",
      apiAssignments,
    );
    const needGradesPage = gradesNeedPageFallback({
      valuesOk: gradesPayload.status === "fulfilled",
      objectsOk: gradeObjectsPayload.status === "fulfilled",
      apiGrades,
      gradeObjects: rawGradeObjects,
      official: apiOfficialFinalGrade,
      categories: gradeCategories,
    });
    const [assignmentsPagePayload, gradesPagePayload] = await Promise.allSettled([
      needAssignmentsPage
        ? this.bridge.fetchText({
            path: `/d2l/lms/dropbox/user/folders_list.d2l?ou=${courseId}`,
          })
        : Promise.resolve(null),
      needGradesPage
        ? this.bridge.fetchText({
            path: `/d2l/lms/grades/my_grades/main.d2l?ou=${courseId}`,
          })
        : Promise.resolve(null),
    ]);
    throwIfFatal([assignmentsPagePayload, gradesPagePayload]);

    const assignments = mergeAssignmentFallbackData(
      apiAssignments,
      parseAssignmentsPageHtml(courseId, officialText(assignmentsPagePayload)),
    );
    const quizzes = normalizeQuizzes(courseId, unwrapArray(quizzesPayload));
    const announcements = normalizeAnnouncements(
      courseId,
      unwrapArray(announcementsPayload),
    );
    const parsedPageGrades = parseGradesPageHtml(
      courseId,
      officialText(gradesPagePayload),
    );
    const grades = finalizeGradesAfterMerge(
      mergeGradeItems(apiGrades, parsedPageGrades.items),
    );
    const contentFetched = !reusableContent && contentPayload.status === "fulfilled";
    const content = reusableContent
      ? reusableContent.content
      : normalizeContentTree(
          courseId,
          contentPayload.status === "fulfilled" ? contentPayload.value : null,
        );
    const contentSyncedAt = reusableContent
      ? reusableContent.contentSyncedAt
      : contentFetched
        ? new Date(now).toISOString()
        : undefined;
    const lmsCurrentGrade = toMetric(
      "LMS current grade",
      parsedPageGrades.lmsCurrentGrade,
      "page",
    );
    const officialFinalCalculatedGrade =
      apiOfficialFinalGrade ??
      toMetric(
        "Official final calculated grade",
        parsedPageGrades.officialFinalCalculatedGrade,
        "page",
      );
    let reconciledGrades = grades;
    let reconciliationStatus: GradeReconciliationStatus = "not-needed";
    let exemptionLookupStatus: GradeSummary["exemptionLookupStatus"] =
      "not-needed";

    // The normal path adds no traffic. Only a verified mismatch triggers one
    // best-effort bulk learner-exemption request before bounded reconciliation.
    const baselineMatchesOfficial = gradeItemsMatchOfficialTotal(
      grades,
      officialFinalCalculatedGrade,
      gradeCategories,
    );
    if (baselineMatchesOfficial === false) {
      const exemptionEvidence = await this.getLearnerGradeExemptions(
        courseId,
        le,
      );
      exemptionLookupStatus = exemptionEvidence.status;
      if (exemptionEvidence.status === "succeeded") {
        reconciledGrades = applyLearnerGradeExemptions(
          reconciledGrades,
          exemptionEvidence.exemptGradeObjectIds,
        );
      }

      const reconciliation = resolveGradesToOfficialTotal(
        reconciledGrades,
        officialFinalCalculatedGrade,
        gradeCategories,
      );
      reconciledGrades = reconciliation.grades;
      reconciliationStatus = reconciliation.status;
    }

    const gradeSummary = buildGradeSummary({
      items: reconciledGrades,
      lmsCurrentGrade,
      officialFinalCalculatedGrade,
      categories: gradeCategories,
      gradeSetup,
      reconciliationStatus,
      exemptionLookupStatus,
    });

    if (gradeSummary.warning) {
      // Counts only: assignment titles, scores, and totals are education records
      // and must not be written to the shared browser console. The full
      // warning (with percentages) is shown to the student in the panel.
      const countedCount = reconciledGrades.filter(
        (item) => item.includedInLocalCalculation,
      ).length;
      const excludedCount = reconciledGrades.length - countedCount;

      // Expected for many courses (the student sees the note in the panel),
      // so it is not a warning, and it is written once per course per page.
      if (!reconciliationNoted.has(courseId)) {
        reconciliationNoted.add(courseId);
        console.debug(
          `[CourseView] grade reconciliation: calculated total differs from the official total ` +
            `for course ${courseId}; showing the official total (${countedCount} counted, ${excludedCount} excluded).`,
        );
      }
    }

    return {
      assignments,
      quizzes,
      announcements,
      grades: reconciledGrades,
      gradeCategories,
      gradeSummary,
      content,
      ...(contentSyncedAt ? { contentSyncedAt } : {}),
    };
  }

  getCurrentUserId(): Promise<string | null> {
    if (!this.currentUserIdPromise) {
      this.currentUserIdPromise = (async () => {
        try {
          const { lp } = await this.getVersions();
          const payload = await this.bridge.fetchJson<Record<string, unknown>>({
            path: `/d2l/api/lp/${lp}/users/whoami`,
          });
          const id = payload?.Identifier ?? payload?.identifier;
          return typeof id === "string" || typeof id === "number"
            ? String(id)
            : null;
        } catch {
          return null;
        }
      })();
    }
    return this.currentUserIdPromise;
  }

  private async getLearnerGradeExemptions(
    courseId: string,
    le: string,
  ): Promise<
    | { status: "succeeded"; exemptGradeObjectIds: Set<string> }
    | { status: "unavailable"; exemptGradeObjectIds: Set<string> }
  > {
    const userId = await this.getCurrentUserId();
    if (!userId) {
      return { status: "unavailable", exemptGradeObjectIds: new Set() };
    }

    try {
      const payload = await this.bridge.fetchJson<unknown>({
        path: `/d2l/api/le/${le}/${courseId}/grades/exemptions/${encodeURIComponent(userId)}`,
      });
      const parsed = parseLearnerGradeExemptions(payload);
      return parsed.status === "succeeded"
        ? parsed
        : { status: "unavailable", exemptGradeObjectIds: new Set() };
    } catch {
      return { status: "unavailable", exemptGradeObjectIds: new Set() };
    }
  }
}

function unwrapArray<T>(
  settled: PromiseSettledResult<BrightspaceApiCollection<T> | T[] | null | undefined>,
): T[] {
  if (settled.status !== "fulfilled") {
    return [];
  }
  const value = settled.value;
  if (Array.isArray(value)) {
    return value;
  }
  if (value && Array.isArray(value.Items)) {
    return value.Items;
  }
  if (value && Array.isArray(value.items)) {
    return value.items;
  }
  return [];
}

function officialText(settled: PromiseSettledResult<string | null>): string | null {
  return settled.status === "fulfilled" ? settled.value : null;
}

function toMetric(
  label: GradeMetric["label"],
  metric: Omit<GradeMetric, "label" | "source"> | null,
  source: GradeMetric["source"],
): GradeMetric | null {
  if (!metric) {
    return null;
  }

  return {
    label,
    percentage: metric.percentage,
    earned: metric.earned,
    possible: metric.possible,
    source,
  };
}

function reusablePreviousContent(
  previous: CourseSnapshotOptions["previous"],
  now: number,
): { content: ContentNode[]; contentSyncedAt: string } | null {
  if (!previous?.contentSyncedAt || !Array.isArray(previous.content)) {
    return null;
  }
  const syncedAt = Date.parse(previous.contentSyncedAt);
  if (!Number.isFinite(syncedAt) || now - syncedAt >= CONTENT_REFRESH_MS || syncedAt > now) {
    return null;
  }
  return { content: previous.content, contentSyncedAt: previous.contentSyncedAt };
}

/** A Duo/SSO bounce or a 429 stops the whole sync; the old cache stays. */
function throwIfFatal(results: PromiseSettledResult<unknown>[]) {
  const fatal = firstFatalRejection(results);
  if (fatal) {
    throw fatal;
  }
}

/**
 * The assignments page is only needed when the dropbox API failed or left
 * an assignment without clear submission evidence.
 */
export function assignmentsNeedPageFallback(
  apiOk: boolean,
  apiAssignments: Assignment[],
): boolean {
  if (!apiOk) {
    return true;
  }
  return apiAssignments.some(primarySubmissionEvidenceIsWeak);
}

const GRADED_OBJECT_TYPES = new Set([1, 2, 3]);

/**
 * The grades page is canonical for which rows appear and for each row's
 * Weight Achieved. Skip it only when the API alone is provably complete:
 * every graded item has a value and those values reproduce Brightspace's
 * own final calculated grade exactly. Otherwise fetch it as before.
 */
export function gradesNeedPageFallback({
  valuesOk,
  objectsOk,
  apiGrades,
  gradeObjects,
  official,
  categories,
}: {
  valuesOk: boolean;
  objectsOk: boolean;
  apiGrades: GradeItem[];
  gradeObjects: unknown;
  official: GradeMetric | null;
  categories: GradeCategoryDefinition[];
}): boolean {
  if (!valuesOk || !objectsOk) {
    return true;
  }
  const objects = Array.isArray(gradeObjects)
    ? gradeObjects
    : unwrapArray<BrightspaceGradeObject>({ status: "fulfilled", value: gradeObjects as BrightspaceApiCollection<BrightspaceGradeObject> });
  const gradedObjectIds = objects
    .filter((object) => {
      const type = object?.GradeObjectType ?? object?.gradeObjectType;
      return typeof type !== "number" || GRADED_OBJECT_TYPES.has(type);
    })
    .map((object) => String(object?.Id ?? object?.id ?? ""))
    .filter(Boolean);
  if (gradedObjectIds.length === 0) {
    // Nothing is set up in the gradebook, so the page has nothing to add.
    return apiGrades.length > 0;
  }
  const valueIds = new Set(apiGrades.map((item) => item.id));
  if (!gradedObjectIds.every((id) => valueIds.has(id))) {
    return true;
  }
  return gradeItemsMatchOfficialTotal(apiGrades, official, categories) !== true;
}
