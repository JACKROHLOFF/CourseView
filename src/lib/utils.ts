import { formatDistanceToNowStrict, isValid, parseISO } from "date-fns";

/** End of a YYYY-MM-DD calendar day in the viewer's zone, for ordering only. */
export function calendarDayEnd(value?: string | null): number | null {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }
  const end = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59);
  return Number.isFinite(end.getTime()) ? end.getTime() : null;
}

/** "On calendar Nov 19 · in 10 days": a calendar day, deliberately not worded as a deadline. */
export function calendarDayString(value?: string | null): string | null {
  const end = calendarDayEnd(value);
  if (end === null) {
    return null;
  }
  const day = new Date(end).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `On calendar ${day} · ${formatDistanceToNowStrict(end, { addSuffix: true })}`;
}

export function safeDateString(value?: string | null): string {
  if (!value) {
    return "No date";
  }

  const parsed = parseISO(value);
  if (!isValid(parsed)) {
    return value;
  }

  return `${parsed.toLocaleDateString()} · ${formatDistanceToNowStrict(parsed, { addSuffix: true })}`;
}

export function stripHtml(input: string): string {
  return input.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function percent(numerator?: number | null, denominator?: number | null): number | null {
  if (
    typeof numerator !== "number" ||
    typeof denominator !== "number" ||
    denominator <= 0
  ) {
    return null;
  }

  return (numerator / denominator) * 100;
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
