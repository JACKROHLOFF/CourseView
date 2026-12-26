import { useMemo } from "react";
// @courseview-main:start
import { useEffect, useRef } from "react";
import { startInstantPages, type InstantPages } from "./instantPages";
// @courseview-main:end
import { INDICATOR_CSS } from "@/content/activityIndicators";
import { ActivityContext, useActivityStatuses } from "@/content/ActivityStatus";
import type { BridgeContext } from "@/lib/bridge";
import type { ExtensionSettings } from "@/lib/config";
import type { CoursePreferences } from "@/lib/storage";
import type { DashboardData } from "@/lib/types";
import { useBrightspaceData } from "@/lib/hooks/useBrightspaceData";
import { NativeEnhancements } from "./features/native/NativePanel";
import { ThemeEditorHost } from "./features/theme/ThemeEditor";
import {
  coursePreferencesForSettings,
  useCoursePreferences,
  useExtensionSettings,
} from "./features/shared/preferences";

type Props = {
  pageContext: BridgeContext;
  nativeStyles: string;
  initialSettings: ExtensionSettings;
  initialPreferences: CoursePreferences;
  initialDashboard?: DashboardData | null;
};

export function App({ pageContext, nativeStyles, initialSettings, initialPreferences, initialDashboard }: Props) {
  const origin = pageContext.origin;

  const {
    preferences,
    setNickname,
    setOrder,
    setCourseHidden,
    setAssignmentHidden,
    setContentHidden,
  } = useCoursePreferences(pageContext.origin, initialPreferences);
  const { settings, settingsLoaded } = useExtensionSettings(initialSettings);
  const { dashboard: rawDashboard, loading, error, notice, reload } = useBrightspaceData(
    pageContext.looksLikeBrightspace,
    pageContext.origin,
    {
      includeOldCourses: settings.showOldCourses,
      ready: settingsLoaded,
      ...(initialDashboard !== undefined ? { initialDashboard } : {}),
    },
  );
  const { dashboard, records: activityRecords } = useActivityStatuses(rawDashboard, origin, settings.debugMode);
  // @courseview-main:start
  // Load likely next pages ahead of a click; hold off while Brightspace has
  // asked CourseView to slow down.
  const instantPages = useRef<InstantPages | null>(null);
  const preload = pageContext.looksLikeBrightspace && settingsLoaded && settings.preloadPages;
  useEffect(() => {
    if (!preload) return undefined;
    instantPages.current = startInstantPages(document, origin, { debug: settings.debugMode });
    return () => {
      instantPages.current?.stop();
      instantPages.current = null;
    };
  }, [preload, origin]);
  const coolingDown = notice?.kind === "rate-limited";
  useEffect(() => instantPages.current?.setPaused(coolingDown), [coolingDown, preload]);
  useEffect(() => instantPages.current?.setDebug?.(settings.debugMode), [settings.debugMode, preload]);
  // @courseview-main:end
  const displayPreferences = useMemo(
    () => coursePreferencesForSettings(preferences, settings),
    [preferences, settings],
  );

  return (
    <>
      <ThemeEditorHost />

      <ActivityContext.Provider value={activityRecords}>
      <NativeEnhancements
        dashboard={dashboard}
        error={error}
        notice={notice}
        loading={loading}
        nativeStyles={nativeStyles + "\n" + INDICATOR_CSS}
        origin={origin}
        pageContext={pageContext}
        preferences={displayPreferences}
        rawPreferences={preferences}
        settings={settings}
        reload={reload}
        setNickname={setNickname}
        setOrder={setOrder}
        setCourseHidden={setCourseHidden}
        setAssignmentHidden={setAssignmentHidden}
        setContentHidden={setContentHidden}
      />
      </ActivityContext.Provider>
    </>
  );
}
