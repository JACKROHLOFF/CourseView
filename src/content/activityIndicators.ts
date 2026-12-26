import { activityKey, normalizeActivityTitle, type Activity, type ActivityRecord } from "@/lib/brightspace/activityStatus";
import { parseBrightspaceRoute } from "@/lib/brightspaceRoutes";
import { isPrerendering, whenActivated } from "@/lib/pageLifecycle";
import type { Course } from "@/lib/types";

export const INDICATOR_CSS = `
.cp-activity-dot{display:inline-flex!important;position:relative!important;vertical-align:middle!important;align-items:center!important;justify-content:center!important;width:8px!important;height:8px!important;min-width:8px!important;margin:0 7px 1px 0!important;border-radius:50%!important;background:var(--cp-status-color)!important;box-shadow:0 0 0 1px #0003!important;color:white!important;font:700 7px/1 sans-serif!important;cursor:help!important;flex-shrink:0!important}
.cp-activity-dot:focus-visible{outline:2px solid currentColor;outline-offset:4px}
.cp-activity-dot:hover::after,.cp-activity-dot:focus-visible::after{content:attr(data-explanation);position:absolute;top:15px;left:0;z-index:2147483647;background:#202124;color:#fff;padding:7px 9px;border-radius:5px;font:12px/1.4 system-ui;width:max-content;max-width:260px;white-space:normal;pointer-events:none}
.cp-activity-dot[data-cp-placeholder]{visibility:hidden!important;pointer-events:none!important}
/* Native titles are already laid out when their status becomes available.
   Paint in the leading gutter without changing their line width or height. */
.cp-activity-dot[data-cp-native-status]{position:absolute!important;width:0!important;height:0!important;min-width:0!important;margin:0!important;transform:translate(var(--cp-native-x,0px),var(--cp-native-y,0px))!important;background:transparent!important;box-shadow:none!important;color:transparent!important;font-size:0!important;outline:none!important}
.cp-activity-dot[data-cp-native-status]::before{content:attr(data-mark);position:absolute;inset-inline-end:7px;top:-4px;display:flex;align-items:center;justify-content:center;width:8px;height:8px;border-radius:50%;background:var(--cp-status-color);box-shadow:0 0 0 1px #0003;color:white;font:700 7px/1 sans-serif}
.cp-activity-dot[data-cp-native-status]:focus-visible::before{outline:2px solid var(--cp-status-color);outline-offset:4px}
.cp-activity-dot[data-cp-native-status]:hover::after,.cp-activity-dot[data-cp-native-status]:focus-visible::after{top:8px;left:-15px}
`;
export const STATUS_COLORS = { green: "#198754", yellow: "#e5b800", blue: "#2374d9", "light-red": "#f28b82", red: "#d71920", gray: "#858b94" };

function composedParent(element: Element): Element | null {
  const root = element.getRootNode();
  return element.assignedSlot ?? element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
}

type NativeIndicatorTarget = { parent: HTMLElement; title: HTMLElement };
function nativeIndicatorTarget(source: HTMLElement): NativeIndicatorTarget | undefined {
  const name = source.querySelector<HTMLElement>('.d2l-w2d-list-item-name');
  if (!name) return { parent: source, title: source };
  // The W2D action link wraps a block row, while its name is clipped inside
  // nested shadow roots. Paint beside the existing title slot, outside that
  // clipping, without adding an anonymous line or changing a native slot.
  const parent = name.closest('d2l-list-item-content')?.shadowRoot
    ?.querySelector<HTMLElement>('.d2l-list-item-content-text > div');
  return parent ? { parent, title: name } : undefined;
}

/** The rendered first text line, including names supplied by nested shadows. */
function firstTitleLine(title: HTMLElement, doc: Document): DOMRect | null | undefined {
  const range = doc.createRange();
  if (typeof range.getClientRects !== 'function') return undefined; // DOM-only consumers.
  const visible = (element: HTMLElement) => {
    if (element.matches('style,script,.cp-activity-dot,.d2l-offscreen,[hidden],[aria-hidden="true"]')) return false;
    const style = doc.defaultView?.getComputedStyle(element);
    return style?.display !== 'none' && style?.visibility !== 'hidden' && style?.visibility !== 'collapse';
  };
  if (!visible(title)) return null;
  function visit(root: Node): DOMRect | null {
    const assigned = root instanceof HTMLSlotElement ? root.assignedNodes({ flatten: true }) : [];
    for (const node of assigned.length ? assigned : root.childNodes) {
      if (node instanceof Text && node.textContent?.trim()) {
        range.selectNodeContents(node);
        const rect = [...range.getClientRects()].find(rect => rect.width > 0 && rect.height > 0);
        if (rect) return rect;
      } else if (node instanceof HTMLElement && visible(node)) {
        const rect = visit(node.shadowRoot ?? node);
        if (rect) return rect;
      }
    }
    return null;
  }
  return visit(title.shadowRoot ?? title);
}

function nativeIndicatorPosition(dot: HTMLSpanElement, title: HTMLElement, doc: Document): { x: number; y: number } | undefined {
  const line = firstTitleLine(title, doc);
  if (line === null) return undefined;
  if (!line) return { x: 0, y: 0 };
  const bounds = dot.getBoundingClientRect();
  const oldX = Number.parseFloat(dot.style.getPropertyValue('--cp-native-x')) || 0;
  const oldY = Number.parseFloat(dot.style.getPropertyValue('--cp-native-y')) || 0;
  const rtl = doc.defaultView?.getComputedStyle(title).direction === 'rtl';
  return { x: (rtl ? line.right : line.left) - bounds.left + oldX, y: line.top + line.height / 2 - bounds.top + oldY };
}

/** Keep a native decoration only when its existing gutter can display it. */
function hasNativeIndicatorGutter(dot: HTMLSpanElement, title: HTMLElement, doc: Document): boolean {
  const view = doc.defaultView;
  // DOM-only consumers do not have layout or hit testing.
  if (!view || typeof doc.elementsFromPoint !== 'function') return true;
  const rect = dot.getBoundingClientRect();
  const rtl = view.getComputedStyle(dot).direction === 'rtl';
  const left = rect.left + (rtl ? 7 : -15);
  const right = left + 8;
  const top = rect.top - 4;
  const bottom = top + 8;
  const titleBounds = title.getBoundingClientRect();
  if (!titleBounds.width || !titleBounds.height) return false;
  const ancestors = new Set<Element>();
  for (let ancestor: Element | null = dot.parentElement; ancestor;) {
    ancestors.add(ancestor);
    ancestor = composedParent(ancestor);
  }
  for (const ancestor of ancestors) {
    const style = view.getComputedStyle(ancestor);
    const clipsX = /^(hidden|clip|auto|scroll)$/.test(style.overflowX || style.overflow);
    const clipsY = /^(hidden|clip|auto|scroll)$/.test(style.overflowY || style.overflow);
    if (!clipsX && !clipsY) continue;
    const bounds = ancestor.getBoundingClientRect();
    // Entire rows outside a scrolling container can become visible later.
    // Their own clipping still matters, but transient ancestor clipping does not.
    if (ancestor !== title && (titleBounds.right <= bounds.left || titleBounds.left >= bounds.right || titleBounds.bottom <= bounds.top || titleBounds.top >= bounds.bottom)) continue;
    if ((clipsX && (left < bounds.left || right > bounds.right)) || (clipsY && (top < bounds.top || bottom > bounds.bottom))) return false;
  }
  // Offscreen rows need their markers when the user scrolls to them.
  if (right <= 0 || left >= view.innerWidth || bottom <= 0 || top >= view.innerHeight) return true;
  if (left < 0 || right > view.innerWidth || top < 0 || bottom > view.innerHeight) return false;
  const root = dot.getRootNode();
  const hitRoot = root instanceof ShadowRoot && typeof root.elementsFromPoint === 'function' ? root : doc;
  const underneath = hitRoot.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
  const layout = title.closest('d2l-list-item-generic-layout');
  const emptyNativeOverlay = (element: Element) => !!layout && element.parentElement === layout &&
    element.matches('div[slot="outside-control-container"]') && !element.childElementCount && !element.textContent?.trim();
  // The marker must itself be visible; an unrelated element beneath it is
  // usually a native icon or adjacent control occupying the same gutter.
  return underneath.includes(dot) && !underneath.some(element =>
    element !== dot && !ancestors.has(element) && !title.contains(element) && !emptyNativeOverlay(element));
}

export function canonicalActivityUrl(value: string, origin: string): string | null {
  try {
    const url = new URL(value, origin);
    if (!/^https?:$/.test(url.protocol)) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (!['ou', 'db', 'qi', 'topicId', 'launchId', 'itemId', 'id', 'eventId'].includes(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.toString();
  } catch { return null; }
}
/** A pass builds identity indexes once; ambiguous matches stay ambiguous. */
function activityMatcherIndex(origin: string) {
  type Scope = { titles: Map<string, ActivityRecord[]>; urls: Map<string, ActivityRecord[]> };
  const scopes = new Map<string, Scope>();
  const add = (map: Map<string, ActivityRecord[]>, key: string, record: ActivityRecord) => {
    const bucket = map.get(key);
    if (bucket) bucket.push(record); else map.set(key, [record]);
  };
  const insert = (record: ActivityRecord) => {
    const title = normalizeActivityTitle(record.activity.title);
    const url = canonicalActivityUrl(record.activity.url, origin);
    for (const scopeKey of new Set(['', record.activity.courseId])) {
      let scope = scopes.get(scopeKey);
      if (!scope) { scope = { titles: new Map(), urls: new Map() }; scopes.set(scopeKey, scope); }
      add(scope.titles, title, record);
      if (url) add(scope.urls, url, record);
    }
  };
  const find = (input: { title: string; url?: string; courseId?: string | null }): ActivityRecord | undefined => {
    const scope = scopes.get(input.courseId || '');
    const byTitle = scope?.titles.get(normalizeActivityTitle(input.title)) ?? [];
    if (input.url) {
      const url = canonicalActivityUrl(input.url, origin);
      const matches = url ? scope?.urls.get(url) ?? [] : [];
      if (matches.length === 1 && (byTitle.includes(matches[0]) || /[?&](db|qi|topicId)=/.test(input.url))) return matches[0];
      const titled = matches.filter(record => byTitle.includes(record));
      if (titled.length === 1) return titled[0];
    }
    return input.courseId && byTitle.length === 1 ? byTitle[0] : undefined;
  };
  return { insert, find };
}

export function createActivityMatcher(records: ActivityRecord[], origin: string) {
  const index = activityMatcherIndex(origin);
  for (const record of records) index.insert(record);
  return index.find;
}

export function findActivity(records: ActivityRecord[], input: { title: string; url?: string; courseId?: string | null }, origin: string): ActivityRecord | undefined {
  return createActivityMatcher(records, origin)(input);
}

/** One clock per owner, suspended while hidden and caught up on return. */
export function startVisibleActivityClock(doc: Document, tick: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const clear = () => { clearTimeout(timer); timer = undefined; };
  const schedule = () => {
    clear();
    if (!stopped && doc.visibilityState !== 'hidden') timer = setTimeout(() => { tick(); schedule(); }, 60000);
  };
  const resume = () => {
    clear();
    if (!stopped && doc.visibilityState !== 'hidden') { tick(); schedule(); }
  };
  doc.addEventListener('visibilitychange', resume);
  doc.defaultView?.addEventListener('focus', resume);
  schedule();
  return () => { stopped = true; clear(); doc.removeEventListener('visibilitychange', resume); doc.defaultView?.removeEventListener('focus', resume); };
}

// Brightspace's calendar DataList uses an offscreen action link and a separate
// visible textblock. Read navigation from the link, but decorate only the title.
function calendarWidgetTitles(root: Document | ShadowRoot | Element): Map<HTMLElement, HTMLAnchorElement> {
  const titles = new Map<HTMLElement, HTMLAnchorElement>();
  const rows = [...root.querySelectorAll('.d2l-datalist-item')];
  if (root instanceof Element && root.matches('.d2l-datalist-item')) rows.unshift(root);
  for (const row of rows) {
    const link = row.querySelector<HTMLAnchorElement>('a.d2l-datalist-item-actioncontrol[href*="/calendar/"][href*="/event/"]');
    const content = row.querySelector('.d2l-datalist-item-content');
    if (!link || !content) continue;
    const expected = normalizeActivityTitle((link.getAttribute('title') || link.textContent || '').replace(/^\s*View Event\s*[-–—]\s*/i, ''));
    if (!expected) continue;
    const matches = [...content.querySelectorAll<HTMLElement>('.d2l-textblock')].filter(el => {
      const copy = el.cloneNode(true) as Element;
      copy.querySelectorAll('.cp-activity-dot').forEach(dot => dot.remove());
      return normalizeActivityTitle(copy.textContent || '') === expected;
    });
    if (matches.length === 1) titles.set(matches[0], link);
  }
  return titles;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// The widget prints only "NOV" and "19". Upcoming events never reach a year
// out, so the right year is whichever puts the day closest to today.
export function calendarRowDate(row: Element | null | undefined, now = new Date()): string | undefined {
  const blocks = [...(row?.querySelectorAll('.d2l-textblock') ?? [])].map(el => el.textContent?.trim() ?? '');
  const at = blocks.findIndex((text, i) => MONTHS.includes(text.slice(0, 3).toLowerCase()) && text.length <= 9 && /^\d{1,2}$/.test(blocks[i + 1] ?? ''));
  if (at < 0) return undefined;
  const month = MONTHS.indexOf(blocks[at].slice(0, 3).toLowerCase()); const day = Number(blocks[at + 1]);
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].filter(year => new Date(year, month, day).getDate() === day);
  if (!years.length) return undefined;
  const year = years.reduce((best, y) => Math.abs(new Date(y, month, day).getTime() - now.getTime()) < Math.abs(new Date(best, month, day).getTime() - now.getTime()) ? y : best);
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function startNativeActivityIndicators(options: { document: Document; records: () => ActivityRecord[]; courses: () => Course[]; onDiscover: (activities: Activity[]) => void; defer?: boolean; poll?: boolean }): { refresh: () => void; updateRecords: () => void; stop: () => void } {
  const doc = options.document;
  const owned = new Map<Element, HTMLSpanElement>();
  const roots = new Map<Document | ShadowRoot, MutationObserver>();
  const styles = new Map<Document | ShadowRoot, HTMLStyleElement>();
  const view = doc.defaultView;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  let stopped = false;
  let work: Generator<void> | null = null;
  let currentByKey = new Map<string, ActivityRecord>();
  let identity = '';
  let indexedIdentity = '';
  let indexedMatcher: ReturnType<typeof createActivityMatcher> | undefined;
  let recordsPending = false;
  const recordKeys = new WeakMap<Element, string>();
  const pendingShadowHosts = new Set<Element>();
  // A prerendered page waits until it is shown: nothing is read before then.
  let loaded = !options.defer || (doc.readyState === 'complete' && !isPrerendering(doc));
  type ScanRoot = Document | ShadowRoot | Element;
  // A changed row or added subtree must not rescan the entire light DOM.
  let dirty = new Set<ScanRoot>();
  let full = true;
  function run(deadline?: IdleDeadline) {
    timer = undefined; idle = undefined;
    if (stopped || doc.visibilityState === 'hidden') return;
    work ??= scan();
    const started = view?.performance.now() ?? Date.now();
    let units = 0;
    while (units++ < 100) {
      if (work.next().done) { work = null; break; }
      const elapsed = (view?.performance.now() ?? Date.now()) - started;
      if (elapsed >= 4 || (units >= 20 && deadline && !deadline.didTimeout && deadline.timeRemaining() <= 1)) break;
    }
    if (work || full || dirty.size) queue();
  }
  function queue() {
    if (stopped || !loaded || doc.visibilityState === 'hidden' || timer !== undefined || idle !== undefined) return;
    // Idle time when the browser has it, so a busy page never waits on us.
    if (view && 'requestIdleCallback' in view) idle = view.requestIdleCallback(run, { timeout: 1000 });
    else timer = setTimeout(run, 0);
  }
  function schedule() { full = true; work = null; queue(); }
  function discoverLateRoots() {
    for (const host of pendingShadowHosts) {
      if (!host.isConnected) { pendingShadowHosts.delete(host); continue; }
      if (host.shadowRoot) { dirty.add(host.shadowRoot); pendingShadowHosts.delete(host); }
    }
  }
  function paint(dot: HTMLSpanElement, record: ActivityRecord) {
    const explanation = record.status.explanation + (record.status.lastRefreshedAt ? ` · Last checked ${new Date(record.status.lastRefreshedAt).toLocaleString()}` : '');
    if (dot.dataset.explanation !== explanation) { dot.dataset.explanation = explanation; dot.title = explanation; dot.setAttribute('aria-label', explanation); }
    const color = STATUS_COLORS[record.status.color];
    if (dot.style.getPropertyValue('--cp-status-color') !== color) dot.style.setProperty('--cp-status-color', color);
    const mark = record.status.color === 'green' ? '✓' : ''; if (dot.textContent !== mark) dot.textContent = mark;
    if (dot.dataset.mark !== mark) dot.dataset.mark = mark;
  }
  function updateRecords() {
    if (stopped) return;
    if (doc.visibilityState === 'hidden') { recordsPending = true; return; }
    recordsPending = false;
    const records = options.records();
    currentByKey = new Map(records.map(record => [record.key, record]));
    const nextIdentity = JSON.stringify([records.map(({ key, activity }) => [key, activity.title, activity.url, activity.courseId]), options.courses().map(course => [course.id, course.name])]);
    if (nextIdentity !== identity) { identity = nextIdentity; schedule(); return; }
    for (const [element, dot] of owned) {
      const record = currentByKey.get(recordKeys.get(element) ?? '');
      if (!element.isConnected || !record || !dot.isConnected) {
        dot.remove(); owned.delete(element);
        if (element.isConnected && record) dirty.add(element);
      }
      else paint(dot, record);
    }
    discoverLateRoots();
    if (dirty.size || work) queue();
  }
  function markDirty(node: Node, root: Document | ShadowRoot) {
    const el = node instanceof Element ? node : node.parentElement;
    dirty.add(el?.closest('tr,li,article,.d2l-calendar-event,.d2l-datalist-item,[data-activity-id],d2l-card,.d2l-card,[data-course-id]') ?? el ?? root);
    const action = el?.closest<HTMLElement>('a[href]');
    if (action?.querySelector('.d2l-w2d-list-item-name')) dirty.add(action);
    // A W2D name/slot can rerender below the action link's shadow boundary.
    // Rescan that one link so a replaced title root also replaces its marker.
    for (let parent = root instanceof ShadowRoot ? root.host : null; parent; parent = composedParent(parent)) {
      const action = parent.closest<HTMLElement>('a[href]');
      if (action?.querySelector('.d2l-w2d-list-item-name')) { dirty.add(action); break; }
    }
    queue();
  }
  function own(node: Node): boolean {
    const el = node instanceof Element ? node : node.parentElement;
    // The skin's injected styles and CourseView's own hosts are never Brightspace content.
    return !!el?.closest('.cp-activity-dot,[data-cp-status-style],[data-courseview-skin],#courseview-root,#courseview-native-root,#courseview-overlay-root,#courseview-editor-root,[data-courseview-owned]');
  }
  function observe(root: Document | ShadowRoot) {
    if (roots.has(root)) return;
    const observer = new MutationObserver(mutations => {
      if (stopped) return;
      for (const m of mutations) {
        if (own(m.target)) continue;
        if (m.type === 'childList') {
          const changedNodes = [...m.addedNodes, ...m.removedNodes].filter(n => !own(n));
          if (!changedNodes.length) continue;
          // Large mount points need only their additions scanned. Removed
          // elements are cleaned up below even when no subtree remains.
          if (m.target === root || m.target === doc.body || m.target === doc.documentElement) {
            for (const node of m.addedNodes) if (!own(node)) markDirty(node, root);
            queue();
            continue;
          }
        }
        markDirty(m.target, root);
      }
    });
    // Document observers cannot see text or attribute edits across shadow
    // boundaries. Watch those on each root as well as added/removed nodes.
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['href', 'title', 'datetime', 'data-course-id', 'data-status'] });
    roots.set(root, observer);
  }
  // The dot's styles go only into roots that actually hold a dot.
  function ensureStyle(root: Document | ShadowRoot) {
    if (styles.get(root)?.isConnected) return;
    const style = doc.createElement('style'); style.dataset.cpStatusStyle = ''; style.textContent = INDICATOR_CSS;
    (root instanceof Document ? root.head : root).append(style); styles.set(root, style);
  }
  function* scan(): Generator<void> {
    if (stopped) return;
    const records = options.records(); const courses = options.courses();
    currentByKey = new Map(records.map(record => [record.key, record]));
    identity = JSON.stringify([records.map(({ key, activity }) => [key, activity.title, activity.url, activity.courseId]), courses.map(course => [course.id, course.name])]);
    if (!indexedMatcher || indexedIdentity !== identity) {
      const index = activityMatcherIndex(doc.location.origin);
      for (const record of records) { index.insert(record); yield; }
      indexedMatcher = index.find; indexedIdentity = identity;
    }
    const match = indexedMatcher;
    const seen = new Set<Element>(); const discoveries = new Map<string, Activity>();
    const matched = new Map<HTMLElement, ActivityRecord>();
    const scanned = new Set<ScanRoot>();
    const scannedTrees = new Set<Document | ShadowRoot>();
    const scannedSubtrees: Element[] = [];
    const scanAll = full; const changed = dirty; full = false; dirty = new Set();
    const pageCourse = parseBrightspaceRoute(doc.location.href).courseId;
    const courseIds = new Set(courses.map(course => course.id));
    const courseNames = courses.map(course => ({ id: course.id, name: normalizeActivityTitle(course.name) })).filter(course => course.name);
    // Ancestor text is read at most once per pass, and never for big containers.
    const textOf = new Map<Element, string | null>();
    const containerText = (el: Element) => {
      if (!textOf.has(el)) { const text = el.textContent ?? ''; textOf.set(el, text.length <= 2000 ? text : null); }
      return textOf.get(el) ?? null;
    };
    function* walk(root: ScanRoot): Generator<void> {
      if (scanned.has(root)) return;
      const tree = root instanceof Element ? root.getRootNode() : root;
      if (tree instanceof Document || tree instanceof ShadowRoot) observe(tree);
      scanned.add(root);
      if (root instanceof Element) scannedSubtrees.push(root); else scannedTrees.add(root);
      const hosts = [...root.querySelectorAll('*')];
      if (root instanceof Element) hosts.unshift(root);
      for (const host of hosts) {
        yield;
        if (own(host)) continue;
        // Only custom elements can attach a shadow root later worth watching for.
        if (!host.shadowRoot) { if (host.localName.includes('-')) pendingShadowHosts.add(host); continue; }
        pendingShadowHosts.delete(host);
        // New roots are always read; known, unchanged ones are left alone.
        const child = host.shadowRoot;
        if (scanAll || root instanceof Element || !roots.has(child) || changed.has(child)) yield* walk(child);
      }
      const calendarTitles = calendarWidgetTitles(root);
      const selector = 'a[href],d2l-link[href],h1,h2,h3,[role="heading"],.d2l-calendar-event-title,.d2l-link,th[scope="row"].d_gt';
      const candidates = new Set<HTMLElement>([...calendarTitles.keys(), ...root.querySelectorAll<HTMLElement>(selector)]);
      if (root instanceof HTMLElement && root.matches(selector)) candidates.add(root);
      for (const el of candidates) {
        yield;
        if (!el.isConnected || own(el) || el.closest('.d2l-offscreen') || el.closest('nav,[role="navigation"],button,input,textarea') || el.querySelector('a[href],d2l-link[href],.d2l-link,[data-cp-react-status]')) continue;
        // Clone only when our own dot sits inside and would pollute the text.
        let title: string;
        if (el.querySelector('.cp-activity-dot')) { const clone = el.cloneNode(true) as Element; clone.querySelectorAll('.cp-activity-dot').forEach(n => n.remove()); title = clone.textContent?.trim() || ''; }
        else title = el.textContent?.trim() || '';
        if (!title || title.length > 500) continue;
        const calendarLink = calendarTitles.get(el);
        const href = calendarLink?.getAttribute('href') || el.getAttribute('href') || undefined;
        if (href) { try { const url = new URL(href, doc.location.href); if (!/^https?:$/.test(url.protocol)) continue; } catch { continue; } }
        let courseId = el.closest('[data-course-id]')?.getAttribute('data-course-id') || (href ? parseBrightspaceRoute(new URL(href, doc.location.href).href).courseId : null) || pageCourse;
        if (!courseId || !courseIds.has(courseId)) {
          // Only this item's row/card can identify its course. A sibling
          // course label elsewhere in a widget must not color this item.
          const container = el.closest('tr,li,article,.d2l-calendar-event,.d2l-datalist-item,[data-activity-id],d2l-card,.d2l-card') ?? el.parentElement;
          const text = container ? containerText(container) : null;
          const normalized = text === null ? '' : normalizeActivityTitle(text);
          const found = courseNames.filter(course => normalized.includes(course.name));
          courseId = found.length === 1 ? found[0].id : null;
        }
        if (calendarLink) {
          // Calendar URLs can retain the page's course, even for another course's
          // event. The course label in this individual row is authoritative.
          const row = el.closest('.d2l-datalist-item');
          const labels = [...(row?.querySelectorAll('.d2l-textblock') ?? [])]
            .filter(label => label !== el).map(label => normalizeActivityTitle(label.textContent || ''));
          const matchingCourses = courses.filter(course => labels.includes(normalizeActivityTitle(course.name)));
          courseId = matchingCourses.length === 1 ? matchingCourses[0].id : null;
        }
        let record = match({ title, url: href, courseId });
        if (record) record = currentByKey.get(record.key) ?? record;
        let activity = record?.activity;
        if (!activity && courseId && href) {
          const url = new URL(href, doc.location.href);
          const db = url.searchParams.get('db'); const qi = url.searchParams.get('qi');
          if (url.origin === doc.location.origin && (db || qi)) activity = { id: (db || qi)!, courseId, title, url: href, kind: db ? 'assignment' : 'quiz' };
          const topic = url.pathname.match(/\/viewContent\/(\d+)\//i)?.[1];
          if (!activity && url.origin === doc.location.origin && topic && el.parentElement?.textContent?.includes('External Learning Tool')) activity = { id: topic, courseId, title, url: href, kind: 'external' };
        }
        if (!activity) continue;
        const container = el.closest('tr,li,article,.d2l-calendar-event,[data-activity-id]') || el.parentElement;
        const date = container?.querySelector('time[datetime]')?.getAttribute('datetime');
        const statusElement = container?.querySelector('[data-status],.d2l-status');
        const status = (statusElement?.getAttribute('data-status') || statusElement?.textContent)?.trim().toLowerCase();
        const evidence = /^(submitted|completed|graded)$/.test(status || '') ? { state: 'complete' as const, source: 'page' as const, label: status } : /^(not submitted|not completed|missing|unsubmitted)$/.test(status || '') ? { state: 'incomplete' as const, source: 'page' as const, label: status } : undefined;
        const calendarDate = calendarLink && !date ? calendarRowDate(el.closest('.d2l-datalist-item')) : undefined;
        if (!record || (!activity.dueDate && date) || (!activity.dueDate && !activity.calendarDate && calendarDate) || (evidence && !activity.completionEvidence && activity.submissionInfoAvailable !== true && !activity.isSubmitted)) {
          activity = { ...activity, dueDate: activity.dueDate || date, calendarDate: activity.calendarDate || calendarDate, completionEvidence: activity.completionEvidence || evidence };
          discoveries.set(activityKey(activity), activity);
        }
        if (!record) continue;
        seen.add(el);
        matched.set(el, record);
      }
    }
    // Nothing to match or discover until the first sync delivers courses.
    if (records.length || courses.length) {
      if (scanAll) yield* walk(doc);
      else for (const root of changed) {
        if (!root.isConnected || [...changed].some(parent => parent !== root && parent.contains(root))) continue;
        yield* walk(root);
      }
    }
    // Discovery is sliced across idle callbacks; publish its decorations in
    // one pass so a page does not acquire a few more dots after every slice.
    const targets = new Map<HTMLElement, NativeIndicatorTarget>();
    for (const [el, record] of matched) {
      if (!el.isConnected) continue;
      const target = nativeIndicatorTarget(el);
      if (!target) { owned.get(el)?.remove(); owned.delete(el); continue; }
      targets.set(el, target);
      const tree = target.parent.getRootNode();
      if (tree instanceof Document || tree instanceof ShadowRoot) ensureStyle(tree);
      let dot = owned.get(el);
      if (!dot || dot.parentElement !== target.parent) {
        dot?.remove(); dot = doc.createElement('span'); dot.className = 'cp-activity-dot'; dot.dataset.cpNativeStatus = ''; dot.tabIndex = 0; dot.setAttribute('role', 'img');
        paint(dot, record);
        target.parent.prepend(dot); owned.set(el, dot);
      } else paint(dot, record);
      recordKeys.set(el, record.key);
    }
    const clipped: HTMLElement[] = [];
    const positions: Array<{ dot: HTMLSpanElement; x: number; y: number }> = [];
    for (const [el, target] of targets) {
      const dot = owned.get(el);
      const position = dot && nativeIndicatorPosition(dot, target.title, doc);
      if (dot && position) positions.push({ dot, ...position });
      else clipped.push(el);
    }
    for (const { dot, x, y } of positions) {
      if (dot.style.getPropertyValue('--cp-native-x') !== `${x}px`) dot.style.setProperty('--cp-native-x', `${x}px`);
      if (dot.style.getPropertyValue('--cp-native-y') !== `${y}px`) dot.style.setProperty('--cp-native-y', `${y}px`);
    }
    for (const [el, target] of targets) {
      const dot = owned.get(el);
      if (dot && !hasNativeIndicatorGutter(dot, target.title, doc)) clipped.push(el);
    }
    // Finish all geometry reads before removing anything, avoiding repeated
    // style/layout flushes when several neighboring titles clip their markers.
    for (const el of clipped) { owned.get(el)?.remove(); owned.delete(el); }
    // A dot goes when its element left the page, or when its root was read and it no longer matched.
    for (const [el, dot] of owned) if (!records.length || !el.isConnected || !dot.isConnected || ((scannedTrees.has(el.getRootNode() as Document | ShadowRoot) || scannedSubtrees.some(root => root.contains(el))) && !seen.has(el))) { dot.remove(); owned.delete(el); }
    for (const [root, observer] of roots) if (root instanceof ShadowRoot && !root.host.isConnected) { observer.disconnect(); roots.delete(root); styles.get(root)?.remove(); styles.delete(root); }
    // Drop the styles from roots whose last dot is gone.
    const dotted = new Set<Node>(); for (const dot of owned.values()) dotted.add(dot.getRootNode());
    for (const [root, style] of styles) if (!dotted.has(root)) { style.remove(); styles.delete(root); }
    // A replacement sync/account invalidates evidence collected by an older pass.
    if (discoveries.size && records.every(record => currentByKey.get(record.key)?.activity === record.activity)) options.onDiscover([...discoveries.values()]);
  }
  // On a live page the first pass waits for idle time, so it never
  // competes with Brightspace's own first render.
  const onLoad = () => { void whenActivated(doc).then(() => { if (!stopped) { loaded = true; queue(); } }); };
  if (options.defer) {
    if (loaded) queue(); else if (doc.readyState === 'complete') onLoad(); else view?.addEventListener('load', onLoad, { once: true });
  } else { const initial = scan(); while (!initial.next().done) { /* Immediate callers retain synchronous initialization. */ } }
  // Late attachShadow calls produce no mutation on their host. Check only
  // already-known hosts, without walking the DOM or rematching activities.
  const stopClock = options.poll === false ? () => undefined : startVisibleActivityClock(doc, () => { discoverLateRoots(); if (dirty.size) queue(); });
  const onVisible = () => { if (doc.visibilityState !== 'hidden') { if (recordsPending) updateRecords(); discoverLateRoots(); if (full || dirty.size || work) queue(); } };
  doc.addEventListener('visibilitychange', onVisible);
  const navigation = (view as (Window & { navigation?: EventTarget }) | null)?.navigation;
  navigation?.addEventListener('navigatesuccess', schedule);
  view?.addEventListener('popstate', schedule);
  return { refresh: schedule, updateRecords, stop() {
    stopped = true; work = null; clearTimeout(timer);
    if (idle !== undefined) view?.cancelIdleCallback?.(idle);
    stopClock(); roots.forEach(observer => observer.disconnect()); styles.forEach(style => style.remove()); owned.forEach(dot => dot.remove());
    roots.clear(); styles.clear(); owned.clear(); dirty.clear(); pendingShadowHosts.clear(); currentByKey.clear();
    view?.removeEventListener('load', onLoad); doc.removeEventListener('visibilitychange', onVisible); view?.removeEventListener('popstate', schedule); navigation?.removeEventListener('navigatesuccess', schedule); indexedMatcher = undefined;
  } };
}
