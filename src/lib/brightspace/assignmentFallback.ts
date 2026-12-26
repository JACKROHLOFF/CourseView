import type { Assignment } from "@/lib/types";
import { stripHtml } from "@/lib/utils";

export function parseAssignmentsPageHtml(
  courseId: string,
  html: string | null,
): Assignment[] {
  if (!html || !html.trim()) {
    return [];
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const containers = collectAssignmentContainers(doc);
  const assignments: Assignment[] = [];
  const seen = new Set<string>();

  for (const candidate of containers) {
    const anchor = findAssignmentAnchor(candidate);
    if (!anchor) {
      continue;
    }

    const title = stripHtml(anchor.textContent || "");
    if (!title || title.length < 2 || isIgnoredAssignmentTitle(title)) {
      continue;
    }

    const url = anchor.getAttribute("href") || "";
    const id = extractAssignmentId(candidate as Element, url, title, assignments.length);
    const dedupeKey = `${id}:${title.toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      continue;
    }

    const text = stripHtml(candidate.textContent || "");
    const dueDate = parseDueDate(candidate, text);
    const status = parseSubmissionSignals(candidate, text);

    assignments.push({
      id,
      courseId,
      title,
      dueDate,
      pointsPossible: null,
      url: url || `/d2l/lms/dropbox/user/folders_list.d2l?ou=${courseId}`,
      completed: status.isSubmitted,
      isSubmitted: status.isSubmitted,
      isGraded: status.isGraded,
      submissionInfoAvailable: status.submissionInfoAvailable,
      lastSubmissionDate: null,
      completionDate: null,
      submissionStatusRaw: status.submissionStatusRaw,
      source: "page",
    });
    seen.add(dedupeKey);
  }

  return assignments;
}

export function mergeAssignmentFallbackData(
  primaryAssignments: Assignment[],
  fallbackAssignments: Assignment[],
): Assignment[] {
  if (primaryAssignments.length === 0) {
    return fallbackAssignments;
  }

  const merged = primaryAssignments.map((assignment) => {
    const match = fallbackAssignments.find((candidate) => assignmentsMatch(assignment, candidate));
    if (!match) {
      return assignment;
    }

    const canFillSubmissionInfo =
      assignment.submissionInfoAvailable === false && match.submissionInfoAvailable;
    const shouldPreferFallbackSubmission =
      match.submissionInfoAvailable &&
      fallbackHasExplicitSubmissionState(match) &&
      primarySubmissionEvidenceIsWeak(assignment);

    return {
      ...assignment,
      dueDate: assignment.dueDate ?? match.dueDate,
      url: shouldPreferFallbackAssignmentUrl(assignment.url, match.url)
        ? match.url
        : assignment.url,
      completed:
        canFillSubmissionInfo || shouldPreferFallbackSubmission
          ? match.completed
          : assignment.completed,
      isSubmitted:
        canFillSubmissionInfo || shouldPreferFallbackSubmission
          ? match.isSubmitted
          : assignment.isSubmitted,
      isGraded:
        canFillSubmissionInfo || shouldPreferFallbackSubmission
          ? match.isGraded
          : assignment.isGraded || match.isGraded,
      submissionInfoAvailable:
        assignment.submissionInfoAvailable ||
        match.submissionInfoAvailable ||
        shouldPreferFallbackSubmission,
      lastSubmissionDate:
        canFillSubmissionInfo || shouldPreferFallbackSubmission
          ? assignment.lastSubmissionDate ?? match.lastSubmissionDate
          : assignment.lastSubmissionDate,
      completionDate:
        canFillSubmissionInfo || shouldPreferFallbackSubmission
          ? assignment.completionDate ?? match.completionDate
          : assignment.completionDate,
      submissionStatusRaw:
        canFillSubmissionInfo || shouldPreferFallbackSubmission
          ? match.submissionStatusRaw ?? assignment.submissionStatusRaw
          : assignment.submissionStatusRaw ?? match.submissionStatusRaw,
    };
  });

  const extraFallback = fallbackAssignments.filter(
    (candidate) =>
      !isIgnoredAssignmentTitle(candidate.title) &&
      !merged.some((assignment) => assignmentsMatch(assignment, candidate)),
  );

  return [...merged, ...extraFallback];
}

function shouldPreferFallbackAssignmentUrl(primaryUrl: string, fallbackUrl: string): boolean {
  if (!fallbackUrl) {
    return false;
  }
  if (!primaryUrl) {
    return true;
  }
  return (
    primaryUrl.includes("/d2l/lms/dropbox/user/folders_list.d2l") &&
    fallbackUrl !== primaryUrl
  );
}

function findAssignmentAnchor(root: Element): HTMLAnchorElement | null {
  const anchors = Array.from(
    root.querySelectorAll<HTMLAnchorElement>(
      [
        "a[href*='/d2l/lms/dropbox/'][href*='db=']",
        "a[href*='folder_submissions']",
        "a[href*='/d2l/api/le/'][href*='/dropbox/folders/']",
        "a[href*='/folders/'][href*='dropbox']",
      ].join(", "),
    ),
  );

  if (anchors.length === 0) {
    return null;
  }

  let best: HTMLAnchorElement | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const anchor of anchors) {
    const title = stripHtml(anchor.textContent || "");
    const score = scoreAssignmentAnchor(root, anchor, title);
    if (score > bestScore) {
      best = anchor;
      bestScore = score;
    }
  }

  return best;
}

function extractAssignmentId(
  root: Element,
  url: string,
  title: string,
  index: number,
): string {
  const dataId =
    root.getAttribute("data-folder-id") ||
    root.getAttribute("data-dropbox-folder-id") ||
    root.getAttribute("data-id");

  if (dataId) {
    return dataId;
  }

  const queryId = url.match(/[?&](?:db|folderId|id|fid)=([^&#]+)/i)?.[1];
  if (queryId) {
    return queryId;
  }

  const pathId = url.match(/\/folders\/(\d+)/i)?.[1];
  if (pathId) {
    return pathId;
  }

  return `page-${slugify(title)}-${index}`;
}

function parseDueDate(root: Element, fallbackText: string): string | null {
  const explicitDueNodes = Array.from(
    root.querySelectorAll(
      "[class*='due'], [data-automation*='due'], [aria-label*='due' i], time",
    ),
  );

  for (const node of explicitDueNodes) {
    const attrDate = parseDateAttribute(node);
    if (attrDate) {
      return attrDate;
    }

    const text = stripHtml(node.textContent || "");
    const parsed = parseDateFromText(text);
    if (parsed) {
      return parsed;
    }
  }

  return parseDateFromText(fallbackText);
}

function parseDateAttribute(node: Element): string | null {
  const value =
    node.getAttribute("datetime") ??
    node.getAttribute("data-datetime") ??
    node.getAttribute("data-date") ??
    node.getAttribute("title");
  if (!value) {
    return null;
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return null;
  }
  return new Date(timestamp).toISOString();
}

function parseDateFromText(text: string): string | null {
  const candidates = [
    ...text.matchAll(
      /\b(?:due|ends?|available until|closes?)\b[^A-Za-z0-9]{0,6}([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}(?:\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM))?)/gi,
    ),
    ...text.matchAll(
      /\b([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}(?:\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM))?)\b/g,
    ),
  ];

  for (const match of candidates) {
    const value = match[1]?.replace(/\bat\b/i, "").trim();
    if (!value) {
      continue;
    }

    const timestamp = Date.parse(value);
    if (!Number.isNaN(timestamp)) {
      return new Date(timestamp).toISOString();
    }
  }

  return null;
}

function parseSubmissionSignals(root: Element, text: string): {
  isSubmitted: boolean;
  isGraded: boolean;
  submissionInfoAvailable: boolean;
  submissionStatusRaw: Assignment["submissionStatusRaw"];
} {
  const explicitStatusText = findExplicitSubmissionText(root) ?? text;
  const lowered = explicitStatusText.toLowerCase();
  const submissionCountState = parseSubmissionCountEvidence(root, text);
  const isGraded = /\bgraded\b|\bgrade posted\b|\bgrade released\b/.test(lowered);
  const isLate = /\blate\b/.test(lowered);
  const isMissing = /\bmissing\b/.test(lowered);
  const isUnsubmitted =
    /\bnot submitted\b|\bunsubmitted\b/.test(lowered) ||
    submissionCountState === "unsubmitted";
  const isSubmitted =
    !isUnsubmitted &&
    (/\bsubmitted\b|\bsubmission received\b|\bturned in\b/.test(lowered) ||
      submissionCountState === "submitted" ||
      isGraded);
  const submissionInfoAvailable =
    isGraded || isLate || isMissing || isSubmitted || isUnsubmitted;

  let submissionStatusRaw: Assignment["submissionStatusRaw"] = null;
  if (isGraded) {
    submissionStatusRaw = "published";
  } else if (isSubmitted) {
    submissionStatusRaw = "submitted";
  } else if (isUnsubmitted || isMissing) {
    submissionStatusRaw = "unsubmitted";
  }

  return {
    isSubmitted,
    isGraded,
    submissionInfoAvailable,
    submissionStatusRaw,
  };
}

function findExplicitSubmissionText(root: Element): string | null {
  const nodes = Array.from(
    root.querySelectorAll(
      [
        "[data-automation*='status' i]",
        "[class*='status' i]",
        "[aria-label*='status' i]",
        "td",
        "[role='gridcell']",
      ].join(", "),
    ),
  );

  for (const node of nodes) {
    const text = stripHtml(node.textContent || "");
    if (!text) {
      continue;
    }

    if (isExplicitSubmissionStatusText(text)) {
      return text;
    }
  }

  return null;
}

function parseSubmissionCountEvidence(
  root: Element,
  fallbackText: string,
): "submitted" | "unsubmitted" | null {
  const nodes = Array.from(
    root.querySelectorAll(
      [
        "[data-automation*='submission' i]",
        "[class*='submission' i]",
        "[aria-label*='submission' i]",
        "td",
        "[role='gridcell']",
      ].join(", "),
    ),
  );

  for (const node of nodes) {
    const state = parseSubmissionCountText(node.textContent || "");
    if (state) {
      return state;
    }
  }

  return parseSubmissionCountText(fallbackText);
}

function isExplicitSubmissionStatusText(text: string): boolean {
  return (
    /\bnot submitted\b|\bunsubmitted\b|\bsubmitted\b|\bsubmission received\b|\bturned in\b|\bgraded\b|\bgrade posted\b|\bgrade released\b|\blate\b|\bmissing\b/i.test(
      text,
    ) || parseSubmissionCountText(text) !== null
  );
}

function parseSubmissionCountText(text: string): "submitted" | "unsubmitted" | null {
  const normalized = stripHtml(text).replace(/\s+/g, " ").trim();

  if (/^0\s+submissions?$/i.test(normalized)) {
    return "unsubmitted";
  }

  if (/^0\s+submissions?\s*,\s*0\s+files?$/i.test(normalized)) {
    return "unsubmitted";
  }

  if (/^[1-9]\d*\s+submissions?$/i.test(normalized)) {
    return "submitted";
  }

  if (/\b[1-9]\d*\s+submissions?\s*,\s*[1-9]\d*\s+files?\b/i.test(normalized)) {
    return "submitted";
  }

  if (/\b0\s+submissions?\s*,\s*0\s+files?\b/i.test(normalized)) {
    return "unsubmitted";
  }

  return null;
}

function assignmentsMatch(left: Assignment, right: Assignment): boolean {
  if (left.id === right.id) {
    return true;
  }

  if (
    normalizeAssignmentUrl(left.url) &&
    normalizeAssignmentUrl(left.url) === normalizeAssignmentUrl(right.url)
  ) {
    return true;
  }

  return left.title.trim().toLowerCase() === right.title.trim().toLowerCase();
}

function normalizeAssignmentUrl(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/i, "");
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function collectAssignmentContainers(doc: Document): Element[] {
  const anchors = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>(
      [
        "a[href*='/d2l/lms/dropbox/'][href*='db=']",
        "a[href*='folder_submissions']",
        "a[href*='/d2l/api/le/'][href*='/dropbox/folders/']",
        "a[href*='/folders/'][href*='dropbox']",
      ].join(", "),
    ),
  );

  const containers: Element[] = [];
  const seen = new Set<Element>();

  for (const anchor of anchors) {
    const container = resolveAssignmentContainer(anchor);
    if (!container || seen.has(container)) {
      continue;
    }
    seen.add(container);
    containers.push(container);
  }

  return containers;
}

function resolveAssignmentContainer(anchor: HTMLAnchorElement): Element | null {
  return (
    anchor.closest("tr") ??
    anchor.closest("[data-folder-id], [data-dropbox-folder-id]") ??
    anchor.closest(".d2l-datalist-item, .d2l-card") ??
    anchor.closest("[role='row']") ??
    anchor.closest("li") ??
    anchor.parentElement
  );
}

function scoreAssignmentAnchor(
  root: Element,
  anchor: HTMLAnchorElement,
  title: string,
): number {
  if (!title) {
    return Number.NEGATIVE_INFINITY;
  }

  let score = 0;
  const normalizedTitle = title.trim().toLowerCase();
  const href = anchor.getAttribute("href") || "";

  score += Math.min(title.length, 80);

  if (href.includes("db=")) {
    score += 40;
  }

  if (normalizedTitle.includes("feedback")) {
    score -= 60;
  }

  if (isIgnoredAssignmentTitle(title)) {
    score -= 120;
  }

  const parentCell = anchor.closest("td, th, [role='gridcell'], [role='columnheader']");
  if (parentCell && root.firstElementChild && parentCell === root.firstElementChild) {
    score += 20;
  }

  if (parentCell?.matches("th")) {
    score += 20;
  }

  if (anchor.closest("td:first-child, th:first-child")) {
    score += 25;
  }

  return score;
}

function isIgnoredAssignmentTitle(title: string): boolean {
  return /^(notifications|account settings|read|unread|feedback|overall feedback|read feedback|unread feedback|feedback read|feedback unread)$/i.test(
    title.trim(),
  );
}

function fallbackHasExplicitSubmissionState(assignment: Assignment): boolean {
  return (
    assignment.submissionInfoAvailable === true &&
    assignment.submissionStatusRaw !== null
  );
}

export function primarySubmissionEvidenceIsWeak(assignment: Assignment): boolean {
  if (assignment.isGraded) {
    return false;
  }

  if (assignment.lastSubmissionDate || assignment.completionDate) {
    return false;
  }

  if (assignment.submissionInfoAvailable === false) {
    return true;
  }

  return (
    assignment.submissionStatusRaw === null ||
    assignment.submissionStatusRaw === "published"
  );
}
