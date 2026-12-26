import type { ActivityFields } from "./brightspace/activityStatus";
export type Course = {
  id: string;
  name: string;
  code?: string;
  startDate?: string | null;
  endDate?: string | null;
  isActive: boolean;
  description?: string;
  color?: string;
  imageUrl?: string;
  homeUrl: string;
};

export type Assignment = ActivityFields & {
  id: string;
  courseId: string;
  title: string;
  dueDate?: string | null;
  pointsPossible?: number | null;
  url: string;
  completed?: boolean;
  isSubmitted: boolean;
  isGraded: boolean;
  submissionInfoAvailable: boolean;
  lastSubmissionDate?: string | null;
  completionDate?: string | null;
  submissionStatusRaw?: "unsubmitted" | "submitted" | "draft" | "published" | null;
  source: "api" | "page";
};

export type AssignmentSubmissionState =
  | "not-submitted"
  | "submitted"
  | "late"
  | "missing"
  | "graded"
  | "unknown";

export type Quiz = ActivityFields & {
  id: string;
  courseId: string;
  title: string;
  dueDate?: string | null;
  /** When the quiz closes. Used as the deadline when no due date is set. */
  endDate?: string | null;
  /** Not a Brightspace quiz: grade-backed work known only from the calendar. */
  calendarOnly?: boolean;
  pointsPossible?: number | null;
  url: string;
};

export type Announcement = {
  id: string;
  courseId: string;
  title: string;
  body: string;
  publishedAt?: string | null;
  url: string;
};

export type GradeItem = {
  id: string;
  courseId: string;
  name: string;
  title: string;
  category?: string;
  categoryId?: number | null;
  displayedGrade?: string | null;
  earned?: number | null;
  possible?: number | null;
  weightedEarned?: number | null;
  weightedPossible?: number | null;
  gradeObjectType?: number | null;
  score?: number | null;
  outOf?: number | null;
  weight?: number | null;
  maxPoints?: number | null;
  scorePct?: number | null;
  status: "graded" | "ungraded" | "exempt" | "bonus";
  isBonus: boolean;
  isOfficiallyExcluded?: boolean;
  /** Set when reconciliation excludes a row so debugging/UI can explain why. */
  officialExclusionReason?: string;
  isCategoryRollup?: boolean;
  includedInLocalCalculation: boolean;
  droppedByCategoryRule?: boolean;
  source: "api" | "page";
  /**
   * Distinguishes Brightspace's authoritative gradebook table (where each row
   * is a real grade item with a trustworthy "Weight Achieved" cell) from
   * loose heuristic scraping (which can pick up rubric, subtotal, or
   * adjusted-grade rows). Only set on `source: "page"` items.
   */
  pageParseTier?: "structured" | "loose";
  url: string;
};

export type GradeCategoryDefinition = {
  id: number;
  name: string;
  weight?: number | null;
  maxPoints?: number | null;
  autoPoints?: boolean | null;
  canExceedMax?: boolean;
  excludeFromFinalGrade?: boolean;
  numberOfLowestNonBonusToDrop?: number | null;
  numberOfHighestNonBonusToDrop?: number | null;
  distributionType?: number | null;
};

export type GradeSetupDefinition = {
  gradingSystem: "Points" | "Weighted" | "Formula" | "Unknown";
  isNullGradeZero: boolean | null;
};

export type GradeMetric = {
  label:
    | "LMS current grade"
    | "Calculated from graded items"
    | "Estimated from graded items"
    | "Official final calculated grade";
  percentage: number | null;
  earned: number | null;
  possible: number | null;
  source: "api" | "page" | "local";
};

export type GradeSummary = {
  preferred: GradeMetric | null;
  lmsCurrentGrade: GradeMetric | null;
  localCalculatedGrade: GradeMetric | null;
  officialFinalCalculatedGrade: GradeMetric | null;
  warning: string | null;
  /**
   * A best-effort current standing, set only when Brightspace has released no
   * course total and CourseView's verified calculation is unavailable. Shown
   * with an "≈" so it never reads as official.
   */
  estimatedGrade?: GradeMetric | null;
  /** Outcome of the exact-only exclusion resolver, when reconciliation ran. */
  reconciliationStatus?: "not-needed" | "resolved" | "ambiguous" | "unresolved";
  /** Whether the mismatch-only learner exemption lookup supplied usable data. */
  exemptionLookupStatus?: "not-needed" | "succeeded" | "unavailable";
};

export type ContentNode = {
  id: string;
  courseId: string;
  title: string;
  type: "module" | "topic";
  url: string;
  downloadUrl?: string;
  description?: string;
  children?: ContentNode[];
};

export type CourseSnapshot = {
  course: Course;
  assignments: Assignment[];
  quizzes: Quiz[];
  announcements: Announcement[];
  grades: GradeItem[];
  gradeCategories: GradeCategoryDefinition[];
  gradeSummary: GradeSummary;
  content: ContentNode[];
  /** When the content TOC was last fetched (it is re-fetched at most every few hours). */
  contentSyncedAt?: string;
};

export type DashboardData = {
  userId?: string | null;
  timeZone?: string;
  courses: Course[];
  snapshots: CourseSnapshot[];
  lastSyncedAt: string;
  previousSyncedAt?: string | null;
  /** "current" when old-term courses were skipped during the sync. */
  courseScope?: "current" | "all";
};
