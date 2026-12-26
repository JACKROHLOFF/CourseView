import type { StatusOverride } from './brightspace/activityStatus';
import { extensionLocalGet, extensionLocalRemove, extensionLocalSet } from './extensionApis';
export const STATUS_OVERRIDE_PREFIX = 'activity-status-override-v1:';
export function statusOverridePrefix(origin: string, userId: string): string {
  return `${STATUS_OVERRIDE_PREFIX}${encodeURIComponent(origin)}:${encodeURIComponent(userId)}:`;
}
export function validStatusOverride(value: unknown): value is StatusOverride {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as StatusOverride;
  return Object.keys(v).every(k => k === 'completion' || k === 'gradeItemId') &&
    (v.completion === undefined || ['complete', 'incomplete', 'unknown'].includes(v.completion)) &&
    (v.gradeItemId === undefined || v.gradeItemId === null || typeof v.gradeItemId === 'string');
}
export async function readStatusOverrides(prefix: string): Promise<Record<string, StatusOverride>> {
  const values = await extensionLocalGet(null);
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => k.startsWith(prefix) && validStatusOverride(v)).map(([k, v]) => [k.slice(prefix.length), v as StatusOverride]));
}
export async function saveStatusOverride(prefix: string, key: string, value: StatusOverride | null): Promise<void> {
  if (value === null || Object.keys(value).length === 0) await extensionLocalRemove(prefix + key);
  else { if (!validStatusOverride(value)) throw new Error('Invalid status correction'); await extensionLocalSet({ [prefix + key]: value }); }
}
