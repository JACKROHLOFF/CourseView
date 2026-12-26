// @courseview-main:start
import { Download } from "lucide-react";
// @courseview-main:end
import { NativeRefreshButton } from "./NativeRefreshButton";
import { CourseCardActions, type CourseCardAction } from "./CourseCardActions";
import clsx from "clsx";
import { Check, CircleCheck, EyeOff, GripVertical, Pencil, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useGlassLight, useRefraction } from "@/content/liquidGlass";
import { intentProps, isSameTabClick } from "@/content/navigationIntent";
import { animateSpring, prefersReducedMotion, SPRINGS, type SpringAnimation, type SpringSpec } from "@/lib/motion";
import { courseSubtitle, shortCourseCode } from "@/lib/courseLabels";
import { countDueSoonItems, countTodoItems, selectTodoItems } from "@/lib/brightspace/todoItems";
import type { ExtensionSettings } from "@/lib/config";
import type { CoursePreferences } from "@/lib/storage";
import type { CourseSnapshot } from "@/lib/types";
import { TodoItemRow } from "../assignments/AssignmentsList";
import { courseGradeDisplay, formatMetricPercentage } from "../grades/gradeFormatting";
import {
  displayCourseLabel,
  displayCourseName,
  formatCourseName,
  fullCourseName,
} from "../shared/courseNames";
import {
  hiddenCourseCount,
  isCourseHidden,
  orderCourseSnapshots,
} from "../shared/preferences";
import { EmptyState, SkeletonCards, SkeletonRows } from "../shared/ui";
import { absoluteUrl, upgradeInsecureHttpUrlForHttpsPage } from "../shared/urls";

export function NativeDashboard({
  loading,
  origin,
  preferences,
  rawPreferences,
  reload,
  modules,
  rawSnapshots,
  setCourseHidden,
  setNickname,
  setOrder,
  setAssignmentHidden,
  setContentHidden,
  snapshots,
  syncedAt,
}: {
  loading: boolean;
  origin: string;
  preferences: CoursePreferences;
  rawPreferences: CoursePreferences;
  reload: () => Promise<void>;
  modules: ExtensionSettings["modules"];
  rawSnapshots: CourseSnapshot[];
  setCourseHidden: (courseId: string, hidden: boolean) => void;
  setNickname: (courseId: string, nickname: string) => void;
  setOrder: (order: string[]) => void;
  setAssignmentHidden?: (courseId: string, assignmentId: string, hidden: boolean) => void;
  setContentHidden?: (courseId: string, contentId: string, hidden: boolean) => void;
  snapshots: CourseSnapshot[];
  syncedAt: string | null;
}) {
  const courseIds = useMemo(
    () => snapshots.map((snapshot) => snapshot.course.id),
    [snapshots],
  );
  const [dragState, setDragState] = useState<{
    activeId: string;
    orderedIds: string[];
    preview: {
      x: number;
      y: number;
      offsetX: number;
      offsetY: number;
      width: number;
      height: number;
    };
  } | null>(null);
  const cardsRootRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<typeof dragState>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const armedDragCleanupRef = useRef<(() => void) | null>(null);
  const pickupFrameRef = useRef(0);
  const landingTimeoutRef = useRef(0);
  const visibleSnapshots = useMemo(
    () => orderCourseSnapshots(snapshots, dragState?.orderedIds ?? []),
    [dragState?.orderedIds, snapshots],
  );
  const draggedSnapshot = useMemo(
    () =>
      dragState
        ? snapshots.find((snapshot) => snapshot.course.id === dragState.activeId) ?? null
        : null,
    [dragState, snapshots],
  );
  const allTodos = useMemo(() => {
    const bySnapshot = new Map(snapshots.map((snapshot) => [snapshot.course.id, snapshot]));
    return selectTodoItems(
      snapshots.flatMap((snapshot) => snapshot.assignments),
      snapshots.flatMap((snapshot) => snapshot.quizzes),
    ).map((item) => {
      const snapshot = bySnapshot.get(item.courseId);
      return {
        item,
        courseLabel: snapshot ? displayCourseLabel(snapshot, preferences) : "",
        courseTitle: snapshot ? fullCourseName(snapshot) : "",
      };
    });
  }, [preferences, snapshots]);
  const [showAllTodos, setShowAllTodos] = useState(false);
  const visibleTodos = showAllTodos ? allTodos : allTodos.slice(0, TODO_PREVIEW_COUNT);
  const hiddenTodoCount = allTodos.length - visibleTodos.length;
  const lightRef = useGlassLight<HTMLElement>();
  const dueSoonCount = snapshots.reduce(
    (count, snapshot) =>
      count + countDueSoonItems(snapshot.assignments, snapshot.quizzes),
    0,
  );
  // First sync with nothing cached yet: show the shape of the page, not blanks.
  const firstLoad = loading && snapshots.length === 0;
  const sawFirstLoadRef = useRef(firstLoad);
  if (firstLoad) sawFirstLoadRef.current = true;
  const revealing = !firstLoad && sawFirstLoadRef.current;
  const postedGrades = snapshots.filter(
    (snapshot) => courseGradeDisplay(snapshot.gradeSummary).text !== "—",
  ).length;
  const customizationEnabled = modules.courseCustomization;
  const previewRef = useRef<HTMLDivElement | null>(null);
  /** Each card's box in the grid's layout (offset coordinates), refreshed after every render. */
  const cardBoxesRef = useRef(new Map<string, LayoutBox>());
  const springsRef = useRef<{ x: SpringAnimation; y: SpringAnimation; scale: SpringAnimation } | null>(null);
  // The carried card's current lift, so pickup and landing spring it instead of stepping.
  const liftRef = useRef(1);
  const suppressClickRef = useRef(false);
  const [announcement, setAnnouncement] = useState("");
  const stopSprings = () => {
    springsRef.current?.x.stop();
    springsRef.current?.y.stop();
    springsRef.current?.scale.stop();
    springsRef.current = null;
  };
  /** Moves the carried card with two springs (x, y) that keep their momentum when retargeted. */
  const carry = useCallback((from: { x: number; y: number; vx?: number; vy?: number }, to: { x: number; y: number }, spring: SpringSpec, onRest?: () => void) => {
    stopSprings();
    const pos = { x: from.x, y: from.y };
    let resting = 0;
    const paint = () => {
      const el = previewRef.current;
      if (el) {
        el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${liftRef.current})`;
      }
    };
    const rest = () => {
      resting += 1;
      if (resting === 2) {
        onRest?.();
      }
    };
    springsRef.current = {
      x: animateSpring({ from: from.x, to: to.x, velocity: from.vx, spring, onFrame: (value) => { pos.x = value; paint(); }, onRest: rest }),
      y: animateSpring({ from: from.y, to: to.y, velocity: from.vy, spring, onFrame: (value) => { pos.y = value; paint(); }, onRest: rest }),
      // Lifted while carried, set down on landing: the same spring, its own value.
      scale: animateSpring({ from: liftRef.current, to: onRest ? 1 : 1.02, spring, onFrame: (value) => { liftRef.current = value; paint(); } }),
    };
    paint();
  }, []);

  const saveVisibleOrder = useCallback((visibleOrder: string[]) => {
    // Hidden and older courses keep their saved slots when visible cards move.
    const fullOrder = [...new Set([...rawPreferences.order, ...rawSnapshots.map((snapshot) => snapshot.course.id)])];
    setOrder(mergeVisibleCourseOrder(fullOrder, visibleOrder));
  }, [rawPreferences.order, rawSnapshots, setOrder]);

  const finishDrag = useCallback((commit = true) => {
    window.cancelAnimationFrame(pickupFrameRef.current);
    window.clearTimeout(landingTimeoutRef.current);
    pickupFrameRef.current = 0;
    landingTimeoutRef.current = 0;
    stopSprings();
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    if (commit && customizationEnabled && dragStateRef.current) {
      saveVisibleOrder(dragStateRef.current.orderedIds);
    }
    dragStateRef.current = null;
    setDragState(null);
  }, [customizationEnabled, saveVisibleOrder]);
  const updatePointerDrag = useCallback((x: number, y: number) => {
    setDragState((current) => {
      if (!current) {
        return current;
      }

      // Hit-test against where cards sit in the layout, not where their
      // slide animation has them this frame: a neighbor still gliding out
      // from under the pointer must not count, or the order flips back.
      const targetCourseId = courseIdAtLayoutPoint(cardsRootRef.current, cardBoxesRef.current, x, y);
      if (!targetCourseId || targetCourseId === current.activeId) {
        return current;
      }
      const orderedIds = moveCourseId(current.orderedIds, current.activeId, targetCourseId);
      if (orderedIds === current.orderedIds) {
        return current;
      }
      // Only the order is state. The carried card's position belongs to its
      // springs; re-rendering it with the raw pointer would fight them.
      const next = { ...current, orderedIds };
      dragStateRef.current = next;
      return next;
    });
  }, []);
  /**
   * Picks the card up: it lifts off the grid (scale 1.02, highest elevation)
   * and follows the pointer on a quick spring, so it trails slightly behind
   * a fast flick the way a held object does. Letting go lands it in its new
   * slot on the drop spring, carrying the pointer's velocity.
   */
  const beginDrag = useCallback(
    (courseId: string, card: HTMLElement, pointerId: number, clientX: number, clientY: number) => {
      if (!customizationEnabled || dragStateRef.current || !card.isConnected) {
        return;
      }
      dragCleanupRef.current?.();
      const rect = card.getBoundingClientRect();
      const preview = {
        x: clientX,
        y: clientY,
        offsetX: clientX - rect.left,
        offsetY: clientY - rect.top,
        width: rect.width,
        height: rect.height,
      };
      const initialState = { activeId: courseId, orderedIds: courseIds, preview };
      dragStateRef.current = initialState;
      setDragState(initialState);
      suppressClickRef.current = true;
      pickupFrameRef.current = requestAnimationFrame(() => {
        pickupFrameRef.current = 0;
        carry({ x: rect.left, y: rect.top }, { x: rect.left, y: rect.top }, SPRINGS.press);
      });

      const handlePointerMove = (pointerEvent: PointerEvent) => {
        if (pointerEvent.pointerId !== pointerId) {
          return;
        }
        pointerEvent.preventDefault();
        springsRef.current?.x.setTarget(pointerEvent.clientX - preview.offsetX);
        springsRef.current?.y.setTarget(pointerEvent.clientY - preview.offsetY);
        updatePointerDrag(pointerEvent.clientX, pointerEvent.clientY);
      };
      const handlePointerEnd = (pointerEvent: PointerEvent) => {
        if (pointerEvent.pointerId !== pointerId) {
          return;
        }
        pointerEvent.preventDefault();
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        if (pointerEvent.type === "pointercancel") {
          returnHome();
          return;
        }
        // Land where the card's slot is in the layout (its own slide may still be running).
        const target = layoutRectOf(cardsRootRef.current, cardBoxesRef.current.get(courseId));
        const state = springsRef.current;
        if (!target || !state || prefersReducedMotion()) {
          finishDrag();
          return;
        }
        const x = state.x.state();
        const y = state.y.state();
        // Springs run on animation frames, which a background tab pauses:
        // the drop always commits within a second, landed or not.
        landingTimeoutRef.current = window.setTimeout(() => finishDrag(), 1000);
        carry({ x: x.value, y: y.value, vx: x.velocity, vy: y.velocity }, { x: target.left, y: target.top }, SPRINGS.drop, () => {
          finishDrag();
        });
      };

      // A cancelled drag puts everything back: the neighbors slide home and
      // the carried card springs back into its own slot, then nothing is saved.
      const homeBox = cardBoxesRef.current.get(courseId);
      function returnHome() {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        const current = dragStateRef.current;
        if (current) {
          const reverted = { ...current, orderedIds: courseIds };
          dragStateRef.current = reverted;
          setDragState(reverted);
        }
        const target = layoutRectOf(cardsRootRef.current, homeBox);
        const state = springsRef.current;
        if (!target || !state || prefersReducedMotion()) {
          finishDrag(false);
          return;
        }
        const x = state.x.state();
        const y = state.y.state();
        landingTimeoutRef.current = window.setTimeout(() => finishDrag(false), 1000);
        carry({ x: x.value, y: y.value, vx: x.velocity, vy: y.velocity }, { x: target.left, y: target.top }, SPRINGS.drop, () => {
          finishDrag(false);
        });
      }
      const cancel = () => returnHome();
      window.addEventListener("blur", cancel);
      window.addEventListener("pointermove", handlePointerMove, { passive: false });
      window.addEventListener("pointerup", handlePointerEnd);
      window.addEventListener("pointercancel", handlePointerEnd);
      dragCleanupRef.current = () => {
        window.removeEventListener("blur", cancel);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerEnd);
        window.removeEventListener("pointercancel", handlePointerEnd);
      };
    },
    [carry, courseIds, customizationEnabled, finishDrag, updatePointerDrag],
  );
  /**
   * A press on a card becomes a drag once the pointer travels 6px (mouse,
   * pen) or after a 250ms hold (touch). A plain click still opens the course.
   */
  const armDrag = useCallback(
    (courseId: string, event: React.PointerEvent<HTMLElement>) => {
      if (!customizationEnabled || event.button !== 0 || dragStateRef.current) {
        return;
      }
      const target = event.target as HTMLElement;
      if (target.closest("button, input, .native-card-actions")) {
        return;
      }
      armedDragCleanupRef.current?.();
      const card = event.currentTarget;
      const { pointerId, clientX: startX, clientY: startY, pointerType } = event;
      let holdTimer = 0;
      const cleanup = () => {
        armedDragCleanupRef.current = null;
        window.clearTimeout(holdTimer);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", cleanup);
        window.removeEventListener("pointercancel", cleanup);
        window.removeEventListener("blur", cleanup);
      };
      const start = (x: number, y: number) => {
        cleanup();
        beginDrag(courseId, card, pointerId, x, y);
      };
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== pointerId) {
          return;
        }
        const distance = Math.hypot(move.clientX - startX, move.clientY - startY);
        if (pointerType === "touch") {
          if (distance > 6) {
            cleanup();
          }
        } else if (distance > 6) {
          start(move.clientX, move.clientY);
        }
      };
      if (pointerType === "touch") {
        holdTimer = window.setTimeout(() => start(startX, startY), 250);
      }
      armedDragCleanupRef.current = cleanup;
      window.addEventListener("blur", cleanup);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
    },
    [beginDrag, customizationEnabled],
  );
  /** The old handle (non-compact cards): drag starts at once. */
  const startPointerDrag = useCallback(
    (courseId: string, event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const card = (event.currentTarget as HTMLElement).closest<HTMLElement>("[data-course-card-id]");
      if (card) {
        beginDrag(courseId, card, event.pointerId, event.clientX, event.clientY);
      }
    },
    [beginDrag],
  );
  /** Alt+Arrow moves the focused card one place; the change is announced. */
  const moveCourse = useCallback((courseId: string, delta: number) => {
    const ids = visibleSnapshots.map((snapshot) => snapshot.course.id);
    const from = ids.indexOf(courseId);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) {
      return;
    }
    saveVisibleOrder(moveCourseId(ids, courseId, ids[to]));
    const snapshot = visibleSnapshots[from];
    setAnnouncement(`${displayCourseName(snapshot, preferences)} moved to position ${to + 1} of ${ids.length}`);
  }, [preferences, saveVisibleOrder, visibleSnapshots]);

  // Neighbors slide out of the carried card's way (FLIP on the settle spring):
  // read every card's old and new box first, then offset and release.
  useLayoutEffect(() => {
    const root = cardsRootRef.current;
    if (!root) {
      return;
    }
    const cards = [...root.querySelectorAll<HTMLElement>("[data-course-card-id]")];
    const previous = cardBoxesRef.current;
    // offsetLeft/Top are layout positions: a slide already in flight does not skew them.
    const next = new Map(cards.map((card) => [card.dataset.courseCardId ?? "", layoutBox(card)]));
    cardBoxesRef.current = next;
    const previousIds = [...previous.keys()];
    const nextIds = [...next.keys()];
    // Loading, resizing, and refreshing data can move cards without a reorder.
    // Animate only when the same cards change order, or when a card is
    // hidden or shown again: the others then slide into their new places
    // (a newly shown card fades in, see styles.css) instead of jumping.
    const reordered = previous.size === next.size &&
      nextIds.every((id) => previous.has(id)) &&
      nextIds.some((id, index) => id !== previousIds[index]);
    const survivors = nextIds.filter((id) => previous.has(id)).length;
    const membershipChanged = previous.size > 0 && survivors > 0 &&
      (survivors !== next.size || survivors !== previous.size);
    if ((!reordered && !membershipChanged) || prefersReducedMotion()) {
      return;
    }
    const moved: Array<[HTMLElement, number, number]> = [];
    for (const card of cards) {
      const before = previous.get(card.dataset.courseCardId ?? "");
      const after = next.get(card.dataset.courseCardId ?? "");
      if (before && after && (before.left !== after.left || before.top !== after.top)) {
        // Start from where the card is drawn right now: its old slot plus
        // whatever slide is still in flight, so a second reorder mid-slide
        // carries on smoothly instead of snapping back.
        const computed = card.dataset.cpSliding !== undefined ? getComputedStyle(card).transform : "none";
        const inFlight = computed && computed !== "none" ? new DOMMatrixReadOnly(computed) : null;
        moved.push([card, before.left + (inFlight?.m41 ?? 0) - after.left, before.top + (inFlight?.m42 ?? 0) - after.top]);
      }
    }
    for (const [card, dx, dy] of moved) {
      card.style.transition = "none";
      card.style.transform = `translate(${dx}px, ${dy}px)`;
    }
    if (moved.length) {
      void root.offsetWidth;
      for (const [card] of moved) {
        card.style.transition = "";
        card.style.transform = "";
        card.dataset.cpSliding = "";
        const settled = (event: TransitionEvent) => {
          if (event.target === card && event.propertyName === "transform") {
            delete card.dataset.cpSliding;
            card.removeEventListener("transitionend", settled);
          }
        };
        card.addEventListener("transitionend", settled);
      }
    }
  }, [visibleSnapshots]);

  useEffect(() => () => {
    armedDragCleanupRef.current?.();
    dragCleanupRef.current?.();
    window.cancelAnimationFrame(pickupFrameRef.current);
    window.clearTimeout(landingTimeoutRef.current);
    stopSprings();
  }, []);

  return (
    <div className="native-dashboard">
      <section ref={lightRef} className={clsx("native-widget native-dashboard-unified cp-glass-light", revealing && "is-revealing")}>
        {modules.todo && (
        <div className="native-dashboard-section">
          <div className="native-section-heading">
            <h2>To Do</h2>
            {!firstLoad && (
              <p>
                {allTodos.length} item{allTodos.length === 1 ? "" : "s"} · {snapshots.length} courses
              </p>
            )}
          </div>
          {firstLoad ? (
            <SkeletonRows count={TODO_PREVIEW_COUNT} label="Loading To Do" />
          ) : visibleTodos.length === 0 ? (
            <EmptyState icon={<CircleCheck size={16} aria-hidden="true" />}>
              Nothing due — no upcoming assignments or quizzes.
            </EmptyState>
          ) : (
            <ul className="rows compact-rows dashboard-todo-list">
              {visibleTodos.map(({ item, courseLabel, courseTitle }) => (
                <TodoItemRow
                  key={item.id}
                  item={item}
                  origin={origin}
                  compact
                  contextLabel={courseLabel}
                  contextTitle={courseTitle}
                />
              ))}
            </ul>
          )}
          {!firstLoad && allTodos.length > TODO_PREVIEW_COUNT && (
            <button
              className="text-button dashboard-todo-more"
              type="button"
              aria-expanded={showAllTodos}
              onClick={() => setShowAllTodos((open) => !open)}
            >
              {showAllTodos ? "Show fewer" : `Show ${hiddenTodoCount} more`}
            </button>
          )}
        </div>
        )}

        <div className="native-dashboard-section">
          <div className="native-section-heading">
            <h2>Courses</h2>
            {!firstLoad && (
              <>
                <p>{modules.grades ? `${postedGrades} graded · ` : ""}{snapshots.length} total</p>
                <span className="native-count">{snapshots.length}</span>
              </>
            )}
          </div>
          {firstLoad ? (
            <SkeletonCards count={4} label="Loading courses" />
          ) : (
          <div
            ref={cardsRootRef}
            className={clsx(
              "native-course-cards native-course-cards-compact",
              dragState && "is-reordering",
            )}
            onClickCapture={(event) => {
              // The click that ends a drag must not open the course.
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                event.preventDefault();
                event.stopPropagation();
              }
            }}
            onPointerDownCapture={() => {
              suppressClickRef.current = false;
            }}
          >
            {visibleSnapshots.map((snapshot) => (
              <NativeCourseCard
                key={snapshot.course.id}
                compact
                draggedCourseId={dragState?.activeId ?? null}
                origin={origin}
                preferences={preferences}
                customizationEnabled={customizationEnabled}
                modules={modules}
                setCourseHidden={setCourseHidden}
                setNickname={setNickname}
                snapshot={snapshot}
                startPointerDrag={startPointerDrag}
                armDrag={armDrag}
                moveCourse={moveCourse}
              />
            ))}
          </div>
          )}
          {dragState && draggedSnapshot && (
            <NativeCourseCardDragPreview
              ref={previewRef}
              preferences={preferences}
              preview={dragState.preview}
              snapshot={draggedSnapshot}
            />
          )}
          {customizationEnabled && (
            <p id="cp-reorder-hint" className="visually-hidden">Drag to reorder, or press Alt with an arrow key.</p>
          )}
          <p className="visually-hidden" aria-live="polite">{announcement}</p>
        </div>

        <div className="native-status-bar" aria-label="CourseView sync details">
          {firstLoad && <span>Syncing with Brightspace…</span>}
          {modules.todo && !firstLoad && <span>{dueSoonCount} due this week</span>}
          {customizationEnabled && hiddenCourseCount(rawSnapshots, rawPreferences) > 0 && (
            <span>{hiddenCourseCount(rawSnapshots, rawPreferences)} hidden courses</span>
          )}
          {syncedAt ? <span>Synced {new Date(syncedAt).toLocaleTimeString()}</span> : null}
          <NativeRefreshButton loading={loading} reload={reload} />
        </div>
      </section>

      {customizationEnabled && (
        <HiddenCoursesPanel
          snapshots={rawSnapshots}
          preferences={rawPreferences}
          setCourseHidden={setCourseHidden}
          setAssignmentHidden={setAssignmentHidden}
          setContentHidden={setContentHidden}
          native
        />
      )}
    </div>
  );
}

/** To Do rows shown on the home dashboard before "Show more". */
const TODO_PREVIEW_COUNT = 6;

export function NativeCourseCard({
  compact = false,
  customizationEnabled,
  draggedCourseId,
  modules,
  origin,
  preferences,
  setCourseHidden,
  setNickname,
  snapshot,
  startPointerDrag,
  armDrag,
  moveCourse,
}: {
  compact?: boolean;
  customizationEnabled: boolean;
  draggedCourseId: string | null;
  modules: ExtensionSettings["modules"];
  origin: string;
  preferences: CoursePreferences;
  setCourseHidden: (courseId: string, hidden: boolean) => void;
  setNickname: (courseId: string, nickname: string) => void;
  snapshot: CourseSnapshot;
  armDrag?: (courseId: string, event: React.PointerEvent<HTMLElement>) => void;
  moveCourse?: (courseId: string, delta: number) => void;
  startPointerDrag: (
    courseId: string,
    event: React.PointerEvent<HTMLElement>,
  ) => void;
}) {
  const courseId = snapshot.course.id;
  const currentNickname = preferences.nicknames[courseId] ?? "";
  const [editing, setEditing] = useState(false);
  // Clicked and on its way: the card stays pressed while the course loads.
  const [navigating, setNavigating] = useState(false);
  useEffect(() => {
    if (!navigating) return undefined;
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setNavigating(false); };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [navigating]);
  const courseHref = absoluteUrl(origin, snapshot.course.homeUrl);
  const courseIntent = intentProps(courseHref);
  const [draft, setDraft] = useState(currentNickname);
  const grade = courseGradeDisplay(snapshot.gradeSummary);
  const todoCount = countTodoItems(snapshot.assignments, snapshot.quizzes);
  const courseTitle = displayCourseName(snapshot, preferences);
  // Compact tiles lead with the short code ("BUAD-280") and keep the long
  // title as a quiet second line, so every tile reads at a glance.
  const courseCode = shortCourseCode(snapshot.course);
  const compactPrimary = currentNickname.trim() || courseCode || courseTitle;
  const compactSecondary = currentNickname.trim()
    ? courseCode
    : courseCode
      ? courseSubtitle(snapshot.course)
      : null;
  const courseImageUrl =
    compact && snapshot.course.imageUrl
      ? upgradeInsecureHttpUrlForHttpsPage(
          absoluteUrl(origin, snapshot.course.imageUrl),
        )
      : null;

  useEffect(() => {
    if (!editing) {
      setDraft(currentNickname);
    }
  }, [currentNickname, editing]);

  const commitNickname = () => {
    setNickname(courseId, draft);
    setEditing(false);
  };

  const actions: CourseCardAction[] = [];
  // @courseview-main:start
  if (modules.content) actions.push({ label: "Downloads", ariaLabel: `Downloads for ${courseTitle}`, icon: <Download size={14} aria-hidden="true" />, href: `${origin}/d2l/home/${courseId}#courseview-downloads` });
  // @courseview-main:end
  if (customizationEnabled) {
    if (editing) {
      actions.push({ label: "Save nickname", icon: <Check size={14} aria-hidden="true" />, onSelect: commitNickname });
      actions.push({ label: "Cancel editing", icon: <X size={14} aria-hidden="true" />, onSelect: () => { setDraft(currentNickname); setEditing(false); } });
    } else {
      actions.push({ label: currentNickname ? "Edit nickname" : "Set nickname", icon: <Pencil size={14} aria-hidden="true" />, onSelect: () => { setDraft(currentNickname); setEditing(true); } });
    }
    if (currentNickname || (editing && draft.trim())) actions.push({ label: "Clear nickname", icon: <X size={14} aria-hidden="true" />, onSelect: () => { setNickname(courseId, ""); setDraft(""); setEditing(false); } });
    if (!editing) actions.push({ label: "Hide course", icon: <EyeOff size={14} aria-hidden="true" />, onSelect: () => setCourseHidden(courseId, true) });
  }

  return (
    <div
      className={clsx(
        "native-course-card",
        compact && "native-course-card-compact",
        courseImageUrl && "native-course-card-has-image",
        draggedCourseId === courseId && "is-dragging",
        navigating && "is-navigating",
      )}
      data-course-card-id={courseId}
      data-cp-glow=""
      aria-grabbed={draggedCourseId === courseId}
      onPointerDown={editing ? undefined : (event) => armDrag?.(courseId, event)}
      onKeyDown={(event) => {
        if (!event.altKey || editing || !customizationEnabled || !moveCourse) {
          return;
        }
        const delta = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
        if (delta) {
          event.preventDefault();
          moveCourse(courseId, delta);
        }
      }}
    >
      {!editing && (
        <a
          className="native-course-card-link"
          href={courseHref}
          draggable={false}
          // Hover, focus, and primary press start prerendering so quick clicks
          // still get a full pointerdown-to-mouseup head start (Chrome adopts
          // in-flight prerenders seamlessly on click).
          onPointerEnter={courseIntent.onPointerEnter}
          onPointerLeave={courseIntent.onPointerLeave}
          onPointerDown={courseIntent.onPointerDown}
          onFocus={courseIntent.onFocus}
          onClick={(event) => { if (isSameTabClick(event)) setNavigating(true); }}
          aria-label={`Open ${courseTitle}`}
          aria-describedby={customizationEnabled ? "cp-reorder-hint" : undefined}
        />
      )}
      <div className="native-card-top">
        {!compact && customizationEnabled && (
          <span
            className={clsx("native-drag-handle", compact && "is-compact")}
            role="button"
            tabIndex={0}
            aria-label={`Reorder ${courseTitle}`}
            title="Drag to reorder"
            onClick={(event) => event.preventDefault()}
            onPointerDown={(event) => startPointerDrag(courseId, event)}
          >
            <GripVertical size={compact ? 12 : 16} aria-hidden="true" />
          </span>
        )}
        {editing ? (
          <div className="native-course-link">
            <input
              aria-label={`${formatCourseName(snapshot.course.name)} nickname`}
              autoFocus
              className="native-nickname-input"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitNickname();
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setDraft(currentNickname);
                  setEditing(false);
                }
              }}
              placeholder={formatCourseName(snapshot.course.name)}
              value={draft}
            />
          </div>
        ) : (
          <div className="native-course-link">
            {compact && <NativeCourseThumbnail
              key={courseImageUrl ?? "monogram"}
              src={courseImageUrl}
              monogram={(courseCode ?? compactPrimary).replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase()}
            />}
            {compact ? (
              <>
                <span className="native-course-text">
                  <span className="native-course-name" title={fullCourseName(snapshot)}>
                    {compactPrimary}
                  </span>
                  {compactSecondary && (
                    <span className="native-course-sub">{compactSecondary}</span>
                  )}
                </span>
                <span className="native-course-stats">
                  {modules.grades && grade.text !== "—" && (
                    <span
                      className={clsx("native-course-inline-grade", grade.estimated && "is-estimated")}
                      title={grade.title}
                    >
                      {grade.text}
                    </span>
                  )}
                  {modules.todo && todoCount > 0 && (
                    <span className="native-course-todo">{todoCount} to do</span>
                  )}
                </span>
              </>
            ) : (
              <>
                <span className="native-course-name" title={fullCourseName(snapshot)}>
                  {courseTitle}
                </span>
                {currentNickname && (
                  <span className="native-course-original">
                    {formatCourseName(snapshot.course.name)}
                  </span>
                )}
              </>
            )}
          </div>
        )}
        <CourseCardActions courseTitle={courseTitle} actions={actions} />
      </div>
      {!compact && (
        <span className="row-sub">
          {[
            modules.grades
              ? formatMetricPercentage(
                  snapshot.gradeSummary.preferred ??
                    snapshot.gradeSummary.officialFinalCalculatedGrade ??
                    snapshot.gradeSummary.localCalculatedGrade,
                )
              : null,
            modules.todo ? `${countTodoItems(snapshot.assignments, snapshot.quizzes)} to do` : null,
          ].filter(Boolean).join(" · ")}
        </span>
      )}
    </div>
  );
}

/** One fixed image slot survives pending, loaded, and unavailable images. */
function NativeCourseThumbnail({ src, monogram }: { src: string | null; monogram: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const image = useRef<HTMLImageElement>(null);

  useLayoutEffect(() => {
    // Cached images can finish before React attaches the load/error handlers.
    if (image.current?.complete) {
      setState(image.current.naturalWidth > 0 ? "loaded" : "failed");
    }
  }, [src]);

  const fallback = !src || state === "failed";
  return <span className={clsx("native-course-thumb", fallback && "native-course-monogram")} aria-hidden="true">
    {fallback ? monogram : <>
      {state === "loading" && <span className="cp-skeleton native-course-thumb-skeleton" />}
      <img ref={image} className={clsx("native-course-thumb-image", state === "loading" && "is-loading")}
        src={src} width={40} height={40} alt="" loading="lazy" decoding="async"
        onLoad={() => setState("loaded")} onError={() => setState("failed")} />
    </>}
  </span>;
}

export function NativeCourseCardDragPreview({
  ref,
  preferences,
  preview,
  snapshot,
}: {
  ref?: React.Ref<HTMLDivElement>;
  preferences: CoursePreferences;
  preview: {
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
  };
  snapshot: CourseSnapshot;
}) {
  const currentNickname = preferences.nicknames[snapshot.course.id] ?? "";

  return (
    <div
      ref={ref}
      className="native-course-drag-float native-course-card"
      aria-hidden="true"
      style={{
        width: `${preview.width}px`,
        minHeight: `${preview.height}px`,
        left: 0,
        top: 0,
        transition: "none",
        transform: `translate3d(${preview.x - preview.offsetX}px, ${preview.y - preview.offsetY}px, 0)`,
      }}
    >
      <div className="native-card-top">
        <span className="native-drag-handle">
          <GripVertical size={16} aria-hidden="true" />
        </span>
        <div className="native-course-link">
          <span className="native-course-name">
            {displayCourseName(snapshot, preferences)}
          </span>
          {currentNickname && (
            <span className="native-course-original">
              {formatCourseName(snapshot.course.name)}
            </span>
          )}
        </div>
      </div>
      <span className="row-sub">
        {formatMetricPercentage(
          snapshot.gradeSummary.preferred ??
            snapshot.gradeSummary.officialFinalCalculatedGrade ??
            snapshot.gradeSummary.localCalculatedGrade,
        )}{" "}
        · {countTodoItems(snapshot.assignments, snapshot.quizzes)} to do
      </span>
    </div>
  );
}


export function HiddenCoursesPanel({
  snapshots,
  preferences,
  setCourseHidden,
  setAssignmentHidden,
  setContentHidden,
  native = false,
}: {
  snapshots: CourseSnapshot[];
  preferences: CoursePreferences;
  setCourseHidden: (courseId: string, hidden: boolean) => void;
  setAssignmentHidden?: (courseId: string, assignmentId: string, hidden: boolean) => void;
  setContentHidden?: (courseId: string, contentId: string, hidden: boolean) => void;
  native?: boolean;
}) {
  const hiddenSnapshots = snapshots.filter((snapshot) => isCourseHidden(snapshot, preferences));
  const hiddenItems = hiddenItemsFor(snapshots, preferences);

  if (hiddenSnapshots.length === 0 && hiddenItems.length === 0) {
    return null;
  }

  return (
    <section className={clsx("hidden-panel", native && "native-widget")}>
      {hiddenSnapshots.length > 0 && (
      <div className="hidden-panel-head">
        <span>Hidden courses</span>
        <span className="native-count">{hiddenSnapshots.length}</span>
      </div>
      )}
      <ul className="hidden-list">
        {hiddenSnapshots.map((snapshot) => (
          <li key={snapshot.course.id}>
            <span>{displayCourseName(snapshot, preferences)}</span>
            <button
              className="text-button"
              type="button"
              onClick={() => setCourseHidden(snapshot.course.id, false)}
            >
              Unhide
            </button>
          </li>
        ))}
      </ul>
      {hiddenItems.length > 0 && (
        <>
          <div className="hidden-panel-head">
            <span>Hidden items</span>
            <span className="native-count">{hiddenItems.length}</span>
          </div>
          <ul className="hidden-list">
            {hiddenItems.map((item) => (
              <li key={`${item.kind}:${item.courseId}:${item.id}`}>
                <span>
                  {item.title}
                  <span className="native-course-sub"> · {item.courseLabel}</span>
                </span>
                <button
                  className="text-button"
                  type="button"
                  onClick={() => (item.kind === "assignment" ? setAssignmentHidden : setContentHidden)?.(item.courseId, item.id, false)}
                >
                  Unhide
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function findCourseCardIdAtPoint(
  rootElement: HTMLElement | null,
  x: number,
  y: number,
): string | null {
  if (!rootElement) {
    return null;
  }

  const root = rootElement.getRootNode();
  const element =
    "elementFromPoint" in root
      ? (root as Document | ShadowRoot).elementFromPoint(x, y)
      : document.elementFromPoint(x, y);
  const card = element?.closest<HTMLElement>("[data-course-card-id]");
  if (!card || !rootElement.contains(card)) {
    return null;
  }
  return card.dataset.courseCardId ?? null;
}

/** Puts `id` where `targetId` is: after it when moving forward, before it when moving back. */
export function moveCourseId(order: string[], id: string, targetId: string): string[] {
  const from = order.indexOf(id);
  const to = order.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) {
    return order;
  }
  const next = order.slice();
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Replaces visible slots without discarding the ordering of hidden courses. */
export function mergeVisibleCourseOrder(order: string[], visibleOrder: string[]): string[] {
  const visibleIds = new Set(visibleOrder);
  let nextVisible = 0;
  const merged = [...new Set(order)].map((id) => visibleIds.has(id) ? visibleOrder[nextVisible++] : id);
  return [...merged, ...visibleOrder.slice(nextVisible)];
}

type HiddenItem = { kind: "assignment" | "content"; id: string; courseId: string; title: string; courseLabel: string };

/** Assignments and content items the student hid, with titles from the synced course data. */
export function hiddenItemsFor(snapshots: CourseSnapshot[], preferences: CoursePreferences): HiddenItem[] {
  const items: HiddenItem[] = [];
  for (const snapshot of snapshots) {
    const courseId = snapshot.course.id;
    const courseLabel = displayCourseName(snapshot, preferences);
    const hiddenAssignments = new Set(preferences.hiddenAssignmentIds[courseId] ?? []);
    for (const assignment of snapshot.assignments) {
      if (hiddenAssignments.has(assignment.id)) {
        items.push({ kind: "assignment", id: assignment.id, courseId, title: assignment.title, courseLabel });
      }
    }
    const hiddenContent = new Set(preferences.hiddenContentIds[courseId] ?? []);
    if (hiddenContent.size) {
      const visit = (nodes: CourseSnapshot["content"]) => {
        for (const node of nodes) {
          if (hiddenContent.has(node.id)) {
            items.push({ kind: "content", id: node.id, courseId, title: node.title, courseLabel });
          }
          if (node.children) {
            visit(node.children);
          }
        }
      };
      visit(snapshot.content);
    }
  }
  return items;
}

type LayoutBox = { left: number; top: number; width: number; height: number };

function layoutBox(card: HTMLElement): LayoutBox {
  return { left: card.offsetLeft, top: card.offsetTop, width: card.offsetWidth, height: card.offsetHeight };
}

/** A layout box in viewport coordinates (the grid is the cards' offset parent). */
function layoutRectOf(root: HTMLElement | null, box: LayoutBox | undefined): { left: number; top: number } | null {
  if (!root || !box) {
    return null;
  }
  const rect = root.getBoundingClientRect();
  return { left: rect.left + root.clientLeft + box.left, top: rect.top + root.clientTop + box.top };
}

/** The card whose layout slot (not its animated position) holds the point. */
export function courseIdAtLayoutPoint(
  root: HTMLElement | null,
  boxes: Map<string, LayoutBox>,
  x: number,
  y: number,
): string | null {
  if (!root) {
    return null;
  }
  const rect = root.getBoundingClientRect();
  const localX = x - rect.left - root.clientLeft;
  const localY = y - rect.top - root.clientTop;
  for (const [id, box] of boxes) {
    if (localX >= box.left && localX < box.left + box.width && localY >= box.top && localY < box.top + box.height) {
      return id;
    }
  }
  return null;
}
