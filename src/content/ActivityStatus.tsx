import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardData } from '@/lib/types';
import { activityKey, applyActivityRecords, buildActivityRecords, refreshActivityRecords, reuseActivityRecords, resolveActivityStatus, type Activity, type ActivityRecord, type ActivityStatus, type StatusOverride, isIndividualGrade } from '@/lib/brightspace/activityStatus';
import { readStatusOverrides, saveStatusOverride, statusOverridePrefix, validStatusOverride } from '@/lib/activityStatusStorage';
import { subscribeRuntimeMessages, subscribeStorageChanged } from '@/lib/extensionApis';
import { createActivityMatcher, startNativeActivityIndicators, startVisibleActivityClock, STATUS_COLORS } from './activityIndicators';

const matchers = new WeakMap<ActivityRecord[], ReturnType<typeof createActivityMatcher>>();
function matcherFor(records: ActivityRecord[]) {
  let matcher = matchers.get(records);
  if (!matcher) { matcher = createActivityMatcher(records, location.origin); matchers.set(records, matcher); }
  return matcher;
}
const EMPTY_OVERRIDES: Record<string, StatusOverride> = {};
const EMPTY_DISCOVERIES: Record<string, Activity> = {};
export const ActivityContext = createContext<ActivityRecord[]>([]);
export function ActivityDot({ status, title, url, courseId, activityId }: { status?: ActivityStatus; title?: string; url?: string; courseId?: string; activityId?: string }) {
  const records = useContext(ActivityContext);
  const resolved = status ?? (activityId ? records.find(r => r.key === activityId)?.status : undefined) ?? matcherFor(records)({ title: title ?? '', url, courseId })?.status;
  // Keep the same marker slot while records are loading, including content
  // entries that have no status. Late discovery only changes its paint.
  if (!resolved) return <span data-cp-react-status="" data-cp-placeholder="" className="cp-activity-dot" aria-hidden="true" />;
  const explanation = resolved.explanation + (resolved.lastRefreshedAt ? ` · Last checked ${new Date(resolved.lastRefreshedAt).toLocaleString()}` : '');
  return <span data-cp-react-status="" className="cp-activity-dot" role="img" tabIndex={0} title={explanation} aria-label={explanation} data-explanation={explanation} style={{ '--cp-status-color': STATUS_COLORS[resolved.color] } as React.CSSProperties}>{resolved.color === 'green' ? '✓' : ''}</span>;
}
export type StatusInspectorData = { canEdit: boolean; records: Array<{ key: string; title: string; courseId: string; dueDate?: string | null; status: ActivityStatus; override?: StatusOverride; grades: Array<{ id: string; title: string; displayedGrade?: string | null }> }> };

export function useActivityStatuses(rawDashboard: DashboardData | null, origin: string, debugMode: boolean) {
  const [now, setNow] = useState(Date.now);
  const [stored, setStored] = useState<{ prefix: string; values: Record<string, StatusOverride> }>({ prefix: '', values: {} });
  const [discovered, setDiscoveries] = useState<{ scope: string; values: Record<string, Activity> }>({ scope: '', values: {} });
  const discoveryScope = JSON.stringify([origin, rawDashboard?.userId, rawDashboard?.lastSyncedAt]);
  const discoveries = discovered.scope === discoveryScope ? discovered.values : EMPTY_DISCOVERIES;
  const mountedAt = useRef(Date.now());
  const contextAttributes = [document.documentElement.getAttribute('data-global-context'), document.documentElement.getAttribute('data-timezone')];
  const page = useMemo(() => readLmsMetadata(document), contextAttributes);
  const userId = page.userId ?? (Date.parse(rawDashboard?.lastSyncedAt || '') >= mountedAt.current ? rawDashboard?.userId : null);
  const prefix = userId ? statusOverridePrefix(origin, userId) : null;
  const overrides = prefix && stored.prefix === prefix ? stored.values : EMPTY_OVERRIDES;
  const timeZone = page.timeZone ?? rawDashboard?.timeZone;
  useEffect(() => startVisibleActivityClock(document, () => setNow(Date.now())), []);
  useEffect(() => {
    if (!prefix) return;
    let cancelled = false; let revision = 0;
    const read = () => { const current = ++revision; void readStatusOverrides(prefix).then(values => { if (!cancelled && current === revision) setStored({ prefix, values }); }).catch(() => undefined); };
    read();
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => { if (area === 'local' && Object.keys(changes).some(k => k.startsWith(prefix))) read(); };
    const unsubscribe = subscribeStorageChanged(listener);
    return () => { cancelled = true; unsubscribe(); };
  }, [prefix]);
  const baseRecords = useMemo(() => {
    const base = buildActivityRecords(rawDashboard, overrides, now, timeZone);
    const byKey = new Map(base.map((record, index) => [record.key, index]));
    const gradesByCourse = new Map(rawDashboard?.snapshots.map(snapshot => [snapshot.course.id, snapshot.grades]) ?? []);
    for (const activity of Object.values(discoveries)) {
      const key = activityKey(activity); const index = byKey.get(key);
      const current = index === undefined ? undefined : base[index];
      const merged = current ? { ...activity, ...current.activity, dueDate: current.activity.dueDate || activity.dueDate, calendarDate: current.activity.calendarDate || activity.calendarDate, completionEvidence: current.activity.completionEvidence || activity.completionEvidence } : activity;
      const grades = gradesByCourse.get(activity.courseId) ?? [];
      const record = { key, activity: merged, grades, status: current?.status ?? resolveActivityStatus(merged, [], { now, timeZone, lastRefreshedAt: rawDashboard?.lastSyncedAt }) };
      if (index === undefined) { byKey.set(key, base.length); base.push(record); } else base[index] = record;
    }
    return base;
  }, [rawDashboard, overrides, timeZone, discoveries]);
  const previousRecords = useRef<ActivityRecord[]>([]);
  const records = useMemo(() => {
    const refreshed = refreshActivityRecords(baseRecords, overrides, now, timeZone, rawDashboard?.lastSyncedAt);
    const stable = reuseActivityRecords(previousRecords.current, refreshed);
    previousRecords.current = stable;
    return stable;
  }, [baseRecords, overrides, now, timeZone, rawDashboard?.lastSyncedAt]);
  const previousDashboard = useRef<DashboardData | null>(null);
  const dashboard = useMemo(() => {
    const next = applyActivityRecords(rawDashboard, records, timeZone, previousDashboard.current);
    previousDashboard.current = next;
    return next;
  }, [rawDashboard, records, timeZone]);
  const live = useRef({ records, rawDashboard, debugMode, prefix, overrides, discoveryScope }); live.current = { records, rawDashboard, debugMode, prefix, overrides, discoveryScope };
  const native = useRef<ReturnType<typeof startNativeActivityIndicators> | null>(null);
  useEffect(() => {
    native.current = startNativeActivityIndicators({ document, defer: true, poll: false, records: () => live.current.records, courses: () => live.current.rawDashboard?.courses ?? [], onDiscover(activities) {
      setDiscoveries(old => {
        const scope = live.current.discoveryScope;
        const values = old.scope === scope ? old.values : EMPTY_DISCOVERIES;
        const next = { ...values }; let changed = false;
        for (const activity of activities) { const key = activityKey(activity); if (JSON.stringify(values[key]) !== JSON.stringify(activity)) { next[key] = activity; changed = true; } }
        return changed ? { scope, values: next } : old;
      });
    } });
    return () => { native.current?.stop(); native.current = null; };
  }, [origin]);
  useEffect(() => native.current?.updateRecords(), [records, now]);
  useEffect(() => {
    const listener = (message: any, _sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => {
      if (!['ACTIVITY_STATUS_READ', 'ACTIVITY_STATUS_UPDATE'].includes(message?.type)) return;
      const state = live.current;
      if (!state.debugMode) { respond({ error: 'Turn on Verbose diagnostics first.' }); return; }
      if (message.type === 'ACTIVITY_STATUS_READ') {
        respond({ canEdit: !!state.prefix, records: state.records.map(r => ({ key: r.key, title: r.activity.title, courseId: r.activity.courseId, dueDate: r.activity.dueDate, status: r.status, override: state.overrides[r.key], grades: r.grades.filter(isIndividualGrade).map(g => ({ id: g.id, title: g.name || g.title, displayedGrade: g.displayedGrade })) })) } satisfies StatusInspectorData);
        return;
      }
      if (!state.prefix || !state.records.some(r => r.key === message.key) || (message.value !== null && !validStatusOverride(message.value))) { respond({ error: 'Cannot save this correction without a verified account and activity.' }); return; }
      const record = state.records.find(r => r.key === message.key)!;
      if (message.value?.gradeItemId && !record.grades.some(g => g.id === message.value.gradeItemId && g.courseId === record.activity.courseId)) { respond({ error: 'Select a grade from this course.' }); return; }
      void saveStatusOverride(state.prefix, message.key, message.value).then(async () => {
        const values = await readStatusOverrides(state.prefix!);
        setStored({ prefix: state.prefix!, values });
        live.current.overrides = values;
        respond({ ok: true });
      }).catch(() => respond({ error: 'Could not save the correction.' }));
      return true;
    };
    const unsubscribe = subscribeRuntimeMessages(listener);
    return unsubscribe;
  }, []);
  return { dashboard, records };
}

export function readLmsMetadata(doc: Document): { userId?: string; timeZone?: string } {
  let userId: string | undefined; let timeZone: string | undefined;
  try { const value = JSON.parse(doc.documentElement.getAttribute('data-global-context') || '{}').userId; if (typeof value === 'string' || typeof value === 'number') userId = String(value); } catch { /* Unknown account: corrections stay disabled. */ }
  try { const value = JSON.parse(doc.documentElement.getAttribute('data-timezone') || '{}').identifier; if (typeof value === 'string') { new Intl.DateTimeFormat('en-US', { timeZone: value }); timeZone = value; } } catch { /* Unknown LMS zone: date-only deadlines stay gray. */ }
  return { userId, timeZone };
}
