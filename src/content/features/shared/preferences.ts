import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_SETTINGS, type ExtensionSettings, normalizeSettings } from "@/lib/config";
import { subscribeStorageChanged } from "@/lib/extensionApis";
import {
  type CoursePreferences,
  COURSE_PREFERENCES_KEY_PREFIX,
  DEFAULT_COURSE_PREFERENCES,
  SETTINGS_KEY,
  getSettings,
  readCoursePreferences,
  saveCoursePreferences,
} from "@/lib/storage";
import type { CourseSnapshot } from "@/lib/types";
import { filterContentNodes } from "../content/ContentList";

export function useCoursePreferences(origin: string, initialPreferences?: CoursePreferences) {
  const [preferences, setPreferences] = useState<CoursePreferences>(
    initialPreferences ?? DEFAULT_COURSE_PREFERENCES,
  );
  const initializedOrigin = useRef(initialPreferences ? origin : null);

  useEffect(() => {
    if (initializedOrigin.current === origin) return;
    let cancelled = false;
    void readCoursePreferences(origin).then((stored) => {
      if (!cancelled) {
        initializedOrigin.current = origin;
        setPreferences(stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [origin]);

  // Another tab changed a nickname, the order, or what is hidden: follow it,
  // so this tab's next change is made on top of theirs and not instead of it.
  useEffect(() => {
    const key = `${COURSE_PREFERENCES_KEY_PREFIX}${origin}`;
    return subscribeStorageChanged((changes, areaName) => {
      if (areaName !== "local" || !changes[key]) {
        return;
      }
      void readCoursePreferences(origin).then((stored) => {
        setPreferences((current) =>
          JSON.stringify(current) === JSON.stringify(stored) ? current : stored);
      });
    });
  }, [origin]);

  const updatePreferences = useCallback(
    (updater: (current: CoursePreferences) => CoursePreferences) => {
      setPreferences((current) => {
        const next = normalizeLocalCoursePreferences(updater(current));
        void saveCoursePreferences(origin, next);
        return next;
      });
    },
    [origin],
  );

  const setNickname = useCallback(
    (courseId: string, nickname: string) => {
      updatePreferences((current) => {
        const nextNicknames = { ...current.nicknames };
        const trimmed = nickname.trim();
        if (trimmed) {
          nextNicknames[courseId] = trimmed;
        } else {
          delete nextNicknames[courseId];
        }
        return { ...current, nicknames: nextNicknames };
      });
    },
    [updatePreferences],
  );

  const setOrder = useCallback(
    (order: string[]) => {
      updatePreferences((current) => ({ ...current, order }));
    },
    [updatePreferences],
  );

  const setCourseHidden = useCallback(
    (courseId: string, hidden: boolean) => {
      updatePreferences((current) => ({
        ...current,
        hiddenCourseIds: toggleString(current.hiddenCourseIds, courseId, hidden),
      }));
    },
    [updatePreferences],
  );

  const setAssignmentHidden = useCallback(
    (courseId: string, assignmentId: string, hidden: boolean) => {
      updatePreferences((current) => ({
        ...current,
        hiddenAssignmentIds: toggleHiddenIdByCourse(
          current.hiddenAssignmentIds,
          courseId,
          assignmentId,
          hidden,
        ),
      }));
    },
    [updatePreferences],
  );

  const setContentHidden = useCallback(
    (courseId: string, contentId: string, hidden: boolean) => {
      updatePreferences((current) => ({
        ...current,
        hiddenContentIds: toggleHiddenIdByCourse(
          current.hiddenContentIds,
          courseId,
          contentId,
          hidden,
        ),
      }));
    },
    [updatePreferences],
  );

  return {
    preferences,
    setNickname,
    setOrder,
    setCourseHidden,
    setAssignmentHidden,
    setContentHidden,
  };
}

export function useExtensionSettings(initialSettings?: ExtensionSettings) {
  const [settings, setSettingsState] = useState<ExtensionSettings>(initialSettings ?? DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(Boolean(initialSettings));

  useEffect(() => {
    if (initialSettings) return;
    let cancelled = false;
    void getSettings()
      .then((stored) => {
        if (!cancelled) {
          setSettingsState(stored);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSettingsLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== "local" || !changes[SETTINGS_KEY]?.newValue) {
        return;
      }
      const normalized = normalizeSettings(changes[SETTINGS_KEY].newValue);
      setSettingsState(normalized);
    };

    return subscribeStorageChanged(onStorageChange);
  }, []);

  return { settings, settingsLoaded };
}

export function normalizeLocalCoursePreferences(
  preferences: CoursePreferences,
): CoursePreferences {
  return {
    nicknames: Object.fromEntries(
      Object.entries(preferences.nicknames)
        .map(([id, nickname]) => [id, nickname.trim()])
        .filter(([, nickname]) => nickname.length > 0),
    ),
    order: [...new Set(preferences.order)],
    hiddenCourseIds: [...new Set(preferences.hiddenCourseIds)],
    hiddenAssignmentIds: normalizeLocalHiddenIds(preferences.hiddenAssignmentIds),
    hiddenContentIds: normalizeLocalHiddenIds(preferences.hiddenContentIds),
    hiddenAnnouncementIds: normalizeLocalHiddenIds(preferences.hiddenAnnouncementIds),
  };
}

export function coursePreferencesForSettings(
  preferences: CoursePreferences,
  settings: ExtensionSettings,
): CoursePreferences {
  if (!settings.modules.courseCustomization) {
    return DEFAULT_COURSE_PREFERENCES;
  }
  return preferences;
}

export function normalizeLocalHiddenIds(value: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(value)
      .map(([courseId, ids]) => [
        courseId,
        [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))],
      ])
      .filter(([, ids]) => ids.length > 0),
  );
}

export function toggleString(ids: string[], id: string, enabled: boolean): string[] {
  const set = new Set(ids);
  if (enabled) {
    set.add(id);
  } else {
    set.delete(id);
  }
  return [...set];
}

export function toggleHiddenIdByCourse(
  record: Record<string, string[]>,
  courseId: string,
  id: string,
  hidden: boolean,
): Record<string, string[]> {
  const nextIds = toggleString(record[courseId] ?? [], id, hidden);
  const next = { ...record };
  if (nextIds.length > 0) {
    next[courseId] = nextIds;
  } else {
    delete next[courseId];
  }
  return next;
}

export function applyHiddenPreferences(
  snapshot: CourseSnapshot,
  preferences: CoursePreferences,
): CourseSnapshot {
  const courseId = snapshot.course.id;
  const hiddenAssignmentIds = hiddenIdsForCourse(preferences.hiddenAssignmentIds, courseId);
  const hiddenAnnouncementIds = hiddenIdsForCourse(preferences.hiddenAnnouncementIds, courseId);

  return {
    ...snapshot,
    assignments: snapshot.assignments.filter(
      (assignment) => !hiddenAssignmentIds.has(assignment.id),
    ),
    announcements: snapshot.announcements.filter(
      (announcement) => !hiddenAnnouncementIds.has(announcement.id),
    ),
    content: filterContentNodes(
      snapshot.content,
      hiddenIdsForCourse(preferences.hiddenContentIds, courseId),
    ),
  };
}

export function isCourseHidden(
  snapshot: CourseSnapshot,
  preferences: CoursePreferences,
): boolean {
  return preferences.hiddenCourseIds.includes(snapshot.course.id);
}

export function hiddenCourseCount(
  snapshots: CourseSnapshot[],
  preferences: CoursePreferences,
): number {
  return snapshots.filter((snapshot) => isCourseHidden(snapshot, preferences)).length;
}

export function hiddenIdsForCourse(
  record: Record<string, string[]>,
  courseId: string,
): Set<string> {
  return new Set(record[courseId] ?? []);
}

export function orderCourseSnapshots(
  snapshots: CourseSnapshot[],
  order: string[],
): CourseSnapshot[] {
  if (snapshots.length === 0 || order.length === 0) {
    return snapshots;
  }

  const byId = new Map(snapshots.map((snapshot) => [snapshot.course.id, snapshot]));
  const ordered = order
    .map((courseId) => byId.get(courseId))
    .filter((snapshot): snapshot is CourseSnapshot => Boolean(snapshot));
  const orderedIds = new Set(ordered.map((snapshot) => snapshot.course.id));
  return [
    ...ordered,
    ...snapshots.filter((snapshot) => !orderedIds.has(snapshot.course.id)),
  ];
}

export function reorderCourseIds(
  currentOrder: string[],
  draggedCourseId: string,
  targetCourseId: string,
): string[] {
  const withoutDragged = currentOrder.filter((id) => id !== draggedCourseId);
  const targetIndex = withoutDragged.indexOf(targetCourseId);
  if (targetIndex < 0) {
    return currentOrder;
  }
  return [
    ...withoutDragged.slice(0, targetIndex),
    draggedCourseId,
    ...withoutDragged.slice(targetIndex),
  ];
}
