/**
 * Which Brightspace page a student usually opens next, learned only from
 * their own visits and kept only in this browser.
 *
 * The model is a small table of page-to-page moves between hub pages
 * (src/lib/brightspaceRoutes.ts `preloadTarget`), keyed by page kind and
 * course ID: no titles, no URLs beyond those two values. Each move's weight
 * halves every 14 days, and the table keeps the 200 heaviest moves.
 *
 * A guess needs real evidence: at least ~2 recent visits and ≥15% share
 * (so a student with 4–6 courses on Home or 5 course tabs still gets useful
 * prefetches). A single dominant habit (≥2.5 recent weight and ≥35% share)
 * may be promoted to a prerender; the remaining habitual destinations are
 * prefetched only (and Chrome upgrades a ready prefetch straight into a
 * prerender on hover without re-fetching).
 */
import type { PreloadPage } from "@/lib/brightspaceRoutes";

export const HISTORY_KEY = "instantPages:v1";
export const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_EDGES = 200;
export const MIN_WEIGHT = 1.8;
export const MIN_SHARE = 0.15;
export const MAX_GUESSES = 3;
export const PRERENDER_MIN_WEIGHT = 2.5;
export const PRERENDER_MIN_SHARE = 0.35;
export const MAX_GUESS_PRERENDERS = 1;

export type PageKey = `${PreloadPage}:${string}`;
export type Edge = { f: PageKey; t: PageKey; w: number; at: number };
export type History = { v: 1; edges: Edge[] };
export type HabitPlan = { prerender: PageKey[]; prefetch: PageKey[] };

export const emptyHistory = (): History => ({ v: 1, edges: [] });

export function pageKey(page: PreloadPage, courseId: string | null): PageKey {
  return `${page}:${courseId ?? ""}`;
}

export function parsePageKey(key: PageKey): { page: PreloadPage; courseId: string | null } {
  const at = key.indexOf(":");
  const courseId = key.slice(at + 1);
  return { page: key.slice(0, at) as PreloadPage, courseId: courseId || null };
}

function decayed(edge: Edge, now: number): number {
  return edge.w * 0.5 ** (Math.max(0, now - edge.at) / HALF_LIFE_MS);
}

const KEY = /^(home|course|grades|assignments|content|discussions|calendar|news|quizzes|groups):\d*$/;

export function sanitizeHistory(value: unknown): History {
  const raw = value as Partial<History> | null;
  if (raw?.v !== 1 || !Array.isArray(raw.edges)) return emptyHistory();
  const edges = raw.edges.filter((edge): edge is Edge =>
    Boolean(edge) && typeof edge.f === "string" && KEY.test(edge.f) && typeof edge.t === "string" && KEY.test(edge.t) &&
    Number.isFinite(edge.w) && edge.w > 0 && Number.isFinite(edge.at));
  return { v: 1, edges: edges.slice(0, MAX_EDGES) };
}

/** Counts one move from `from` to `to` (a page shown, not merely prerendered). */
export function recordMove(history: History, from: PageKey, to: PageKey, now: number): History {
  if (from === to) return history;
  let found = false;
  const edges = history.edges.map((edge) => {
    if (edge.f !== from || edge.t !== to) return edge;
    found = true;
    return { f: from, t: to, w: decayed(edge, now) + 1, at: now };
  });
  if (!found) edges.push({ f: from, t: to, w: 1, at: now });
  edges.sort((a, b) => decayed(b, now) - decayed(a, now));
  return { v: 1, edges: edges.slice(0, MAX_EDGES) };
}

/** Split habitual next pages into at most one high-confidence prerender plus prefetches. */
export function predictPlan(history: History, from: PageKey, now: number): HabitPlan {
  const out = history.edges
    .filter((edge) => edge.f === from)
    .map((edge) => ({ to: edge.t, w: decayed(edge, now) }));
  const total = out.reduce((sum, edge) => sum + edge.w, 0);
  if (total <= 0) return { prerender: [], prefetch: [] };
  const ranked = out
    .filter((edge) => edge.w >= MIN_WEIGHT && edge.w / total >= MIN_SHARE)
    .sort((a, b) => b.w - a.w)
    .slice(0, MAX_GUESSES);
  const prerender: PageKey[] = [];
  const prefetch: PageKey[] = [];
  for (const edge of ranked) {
    if (
      prerender.length < MAX_GUESS_PRERENDERS &&
      edge.w >= PRERENDER_MIN_WEIGHT &&
      edge.w / total >= PRERENDER_MIN_SHARE
    ) {
      prerender.push(edge.to);
    } else {
      prefetch.push(edge.to);
    }
  }
  return { prerender, prefetch };
}

/** All habitual next pages from `from`, most likely first. */
export function predictNext(history: History, from: PageKey, now: number): PageKey[] {
  const plan = predictPlan(history, from, now);
  return [...plan.prerender, ...plan.prefetch];
}
