import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { nativeRouteCourseHref, type BrightspaceRoute } from "@/lib/brightspaceRoutes";
import type { CoursePreferences } from "@/lib/storage";
import type { CourseSnapshot } from "@/lib/types";
import { intentProps } from "../../navigationIntent";
import { formatCourseOptionLabel } from "../shared/courseNames";
import { focusOutsideChoices } from "../shared/choiceFocus";
import { usePresence } from "../shared/presence";

export function CourseSwitcher({ origin, route, snapshot, snapshots, preferences }: {
  origin: string;
  route: BrightspaceRoute;
  snapshot: CourseSnapshot;
  snapshots: CourseSnapshot[];
  preferences: CoursePreferences;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLAnchorElement | null>>([]);
  const menu = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState({ left: 0, top: 0 });
  const menuId = useId();
  const labelId = useId();
  const current = Math.max(0, snapshots.findIndex((item) => item.course.id === snapshot.course.id));
  const supportsPopover = typeof HTMLElement.prototype.showPopover === "function";
  // The menu stays mounted while it falls away after closing.
  const { present, state } = usePresence(open, menu);

  useLayoutEffect(() => {
    if (!present) return;
    const view = root.current?.ownerDocument.defaultView;
    const element = menu.current;
    // Native content columns may clip overflow. The top layer preserves the
    // menu's shadow-root styles without changing Brightspace's containers.
    if (supportsPopover) element?.showPopover();
    // Scroll and resize can fire many times a frame: place the menu at once
    // on the first event, then at most once more per frame.
    let frame = 0;
    let trailing = false;
    const fit = () => {
      if (frame) { trailing = true; return; }
      place();
      if (!view) return;
      frame = view.requestAnimationFrame(() => {
        frame = 0;
        if (trailing) { trailing = false; place(); }
      });
    };
    const place = () => {
      const button = trigger.current;
      if (!element || !button || !view) return;
      const box = button.getBoundingClientRect();
      const { width, height } = element.getBoundingClientRect();
      const left = Math.max(16, Math.min(box.left, view.innerWidth - width - 16));
      const below = box.bottom + 6;
      const preferredTop = below + height <= view.innerHeight - 8 ? below : box.top - height - 6;
      const top = Math.max(8, Math.min(preferredTop, view.innerHeight - height - 8));
      const parent = supportsPopover ? null : root.current?.getBoundingClientRect();
      const next = { left: left - (parent?.left ?? 0), top: top - (parent?.top ?? 0) };
      setMenuPosition(current => current.left === next.left && current.top === next.top ? current : next);
    };
    place();
    view?.addEventListener("resize", fit);
    const doc = root.current?.ownerDocument;
    const scope = root.current?.getRootNode();
    doc?.addEventListener("scroll", fit, true);
    if (scope !== doc) scope?.addEventListener("scroll", fit, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    if (element) observer?.observe(element);
    if (trigger.current) observer?.observe(trigger.current);
    const shell = root.current?.closest(".native-context-shell");
    if (shell) observer?.observe(shell);
    return () => {
      if (frame) view?.cancelAnimationFrame(frame);
      observer?.disconnect();
      view?.removeEventListener("resize", fit);
      doc?.removeEventListener("scroll", fit, true);
      if (scope !== doc) scope?.removeEventListener("scroll", fit, true);
    };
  }, [present, snapshots.length, supportsPopover]);

  useEffect(() => {
    if (!open) return;
    const item = items.current[active];
    const list = menu.current;
    item?.focus({ preventScroll: true });
    if (item && list) {
      const top = item.offsetTop;
      const bottom = top + item.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const doc = root.current?.ownerDocument;
    const outside = (event: Event) => {
      if (root.current && !event.composedPath().includes(root.current)) setOpen(false);
    };
    doc?.addEventListener("pointerdown", outside);
    doc?.addEventListener("focusin", outside);
    return () => {
      doc?.removeEventListener("pointerdown", outside);
      doc?.removeEventListener("focusin", outside);
    };
  }, [open]);

  return (
    <div ref={root} className="course-picker native-context-picker native-context-main-picker course-switcher" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button ref={trigger} className="course-switcher-button" type="button" aria-label="Switch course" aria-describedby={labelId} aria-expanded={open} aria-haspopup="menu" aria-controls={menuId}
        onClick={() => { setActive(current); setOpen((value) => !value); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setActive(event.key === "ArrowUp" ? snapshots.length - 1 : current);
            setOpen(true);
          }
        }}>
        <span id={labelId} className="course-switcher-current">{formatCourseOptionLabel(snapshot, preferences)}</span>
        <span className="course-switcher-action" aria-hidden="true">Switch</span>
      </button>
      {present && <div ref={menu} id={menuId} className="course-switcher-menu" popover={supportsPopover ? "manual" : undefined} style={menuPosition} role="menu" aria-label="Courses"
        data-presence={state} inert={state === "closing" || undefined} onKeyDown={(event) => {
        let next: number | undefined;
        if (event.key === "ArrowDown") next = (active + 1) % snapshots.length;
        else if (event.key === "ArrowUp") next = (active - 1 + snapshots.length) % snapshots.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = snapshots.length - 1;
        else if (event.key === "Tab") {
          if (root.current && focusOutsideChoices(root.current, event.shiftKey)) event.preventDefault();
          else trigger.current?.focus();
          setOpen(false);
        }
        if (next !== undefined) {
          event.preventDefault();
          setActive(next);
        }
      }}>
        {snapshots.map((item, index) => <a key={item.course.id} ref={(element) => { items.current[index] = element; }} role="menuitem" tabIndex={index === active ? 0 : -1}
          aria-current={item.course.id === snapshot.course.id ? "page" : undefined}
          href={nativeRouteCourseHref(origin, route.pageKind, item.course.id)}
          {...(item.course.id === snapshot.course.id ? {} : intentProps(nativeRouteCourseHref(origin, route.pageKind, item.course.id)))}
          onClick={(event) => {
            if (item.course.id === snapshot.course.id) event.preventDefault();
            setOpen(false);
            trigger.current?.focus();
          }}>
          {formatCourseOptionLabel(item, preferences)}
        </a>)}
      </div>}
    </div>
  );
}
