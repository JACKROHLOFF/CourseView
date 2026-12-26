import { useEffect, useState } from 'react';
import type { StatusInspectorData } from '@/content/ActivityStatus';
import type { StatusOverride } from '@/lib/brightspace/activityStatus';
import { SelectButton } from '@/content/features/shared/SelectButton';

/** Chrome's own wording for "that tab has no CourseView" means nothing to a student. */
function inspectorError(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  return !text || /receiving end|establish connection/i.test(text) ? 'Open Brightspace in the active tab, then refresh this inspector.' : text;
}

export function ActivityStatusInspector() {
  const [data, setData] = useState<StatusInspectorData | null>(null);
  const [tabId, setTabId] = useState<number | null>(null);
  const [selected, setSelected] = useState('');
  const [completion, setCompletion] = useState('automatic');
  const [gradeId, setGradeId] = useState('automatic');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(id?: number) {
    let target = id;
    if (target === undefined) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); target = tabs[0]?.id;
    }
    if (target === undefined) throw new Error('Open a Brightspace tab to inspect statuses.');
    const result = await chrome.tabs.sendMessage(target, { type: 'ACTIVITY_STATUS_READ' });
    if (result?.error) throw new Error(result.error);
    if (!Array.isArray(result?.records)) throw new Error('Open a Brightspace tab and refresh it first.');
    setTabId(target); setData(result); return result as StatusInspectorData;
  }
  useEffect(() => { let cancelled = false; void load().catch(() => { if (!cancelled) setMessage('Open Brightspace in the active tab, then refresh this inspector.'); }); return () => { cancelled = true; }; }, []);
  const record = data?.records.find(r => r.key === selected);
  useEffect(() => { setCompletion(record?.override?.completion ?? 'automatic'); setGradeId(record?.override && 'gradeItemId' in record.override ? record.override.gradeItemId ?? 'none' : 'automatic'); }, [record]);
  async function save(reset = false) {
    if (!record || tabId === null) return;
    setBusy(true); setMessage('');
    const value: StatusOverride = {};
    if (completion !== 'automatic') value.completion = completion as StatusOverride['completion'];
    if (gradeId !== 'automatic') value.gradeItemId = gradeId === 'none' ? null : gradeId;
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'ACTIVITY_STATUS_UPDATE', key: record.key, value: reset ? null : value });
      if (!result?.ok) throw new Error(result?.error || 'Could not save correction.');
      await load(tabId); setMessage(reset ? 'Automatic status restored.' : 'Correction saved locally.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save correction.'); }
    finally { setBusy(false); }
  }
  return <div className="debug-log-block cp-status-inspector">
    <h3>Activity status</h3>
    <p className="settings-note">Inspect automatic evidence or correct it locally. Brightspace grades and submissions are never changed.</p>
    <button type="button" disabled={busy} onClick={() => { void load().then(() => setMessage('')).catch(e => setMessage(inspectorError(e))); }}>Refresh inspector</button>
    <SelectButton label="Activity" value={selected} onChange={setSelected} options={[{ value: '', label: 'Choose an activity' }, ...(data?.records.map(r => ({ value: r.key, label: `${r.courseId} · ${r.title}` })) ?? [])]} />
    {record && <>
      <p>{record.status.color} · {record.status.explanation}</p>
      <p className="settings-note">Evidence: {record.status.source} · Due: {record.dueDate || 'Unavailable'}<br/>Matched grade: {record.grades.find(g => g.id === record.status.gradeItemId)?.title || 'None'}{record.status.gradeItemId ? ` · ${record.grades.find(g => g.id === record.status.gradeItemId)?.displayedGrade || 'Grade value unavailable'}` : ''}<br/>Last checked: {record.status.lastRefreshedAt ? new Date(record.status.lastRefreshedAt).toLocaleString() : 'Unavailable'}</p>
      <SelectButton label="Completion" value={completion} onChange={setCompletion} disabled={!data?.canEdit || busy} options={[{ value: 'automatic', label: 'Automatic' }, { value: 'complete', label: 'Completed' }, { value: 'incomplete', label: 'Not completed' }, { value: 'unknown', label: 'Unknown' }]} />
      <SelectButton label="Grade association" value={gradeId} onChange={setGradeId} disabled={!data?.canEdit || busy} options={[{ value: 'automatic', label: 'Automatic match' }, { value: 'none', label: 'No grade association' }, ...record.grades.map(g => ({ value: g.id, label: g.title }))]} />
      {!data?.canEdit && <p className="settings-note">Waiting for a verified Brightspace account before enabling corrections.</p>}
      <button type="button" disabled={!data?.canEdit || busy} onClick={() => void save()}>Save correction</button>{' '}
      <button type="button" disabled={!data?.canEdit || busy} onClick={() => void save(true)}>Reset to automatic</button>
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}
