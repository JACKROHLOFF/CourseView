import { EllipsisVertical } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { focusOutsideChoices } from "../shared/choiceFocus";
import { usePresence } from "../shared/presence";

export type CourseCardAction = { label: string; ariaLabel?: string; icon: ReactNode; href?: string; onSelect?: () => void };

/** Secondary course tools stay behind one labelled menu button. */
export function CourseCardActions({ courseTitle, actions }: { courseTitle: string; actions: CourseCardAction[] }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [upwards, setUpwards] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = useRef<Array<HTMLElement | null>>([]);
  const id = useId();
  const { present, state } = usePresence(open, menu);
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (!open) return;
    const menuBox = menu.current?.getBoundingClientRect();
    const buttonBox = trigger.current?.getBoundingClientRect();
    const height = root.current?.ownerDocument.defaultView?.innerHeight ?? 0;
    setUpwards(Boolean(menuBox && buttonBox && buttonBox.bottom + 6 + menuBox.height > height - 8 && buttonBox.top > menuBox.height + 8));
    items.current[active]?.focus({ preventScroll: true });
  }, [open, active, actions.length]);

  useEffect(() => {
    if (!actions.length) setOpen(false);
    if (active >= actions.length) setActive(0);
  }, [actions.length, active]);

  useEffect(() => {
    if (!open) return;
    const doc = root.current?.ownerDocument;
    const outside = (event: Event) => {
      if (root.current && !event.composedPath().includes(root.current)) setOpen(false);
    };
    doc?.addEventListener("pointerdown", outside);
    doc?.addEventListener("focusin", outside);
    doc?.addEventListener("scroll", outside, true);
    return () => {
      doc?.removeEventListener("pointerdown", outside);
      doc?.removeEventListener("focusin", outside);
      doc?.removeEventListener("scroll", outside, true);
    };
  }, [open]);

  if (!actions.length) return null;
  return (
    <div ref={root} className="native-card-actions native-card-overflow" onKeyDown={(event) => {
      if (open) event.stopPropagation();
      if (event.key === "Escape" && open) {
        event.preventDefault(); close(true);
      } else if (open && event.key === "Tab") {
        if (root.current && focusOutsideChoices(root.current, event.shiftKey)) event.preventDefault();
        else trigger.current?.focus({ preventScroll: true });
        close();
      } else if (!event.altKey && !event.ctrlKey && !event.metaKey) {
        let next: number | undefined;
        if (event.key === "ArrowDown") next = open ? (active + 1) % actions.length : 0;
        else if (event.key === "ArrowUp") next = open ? (active - 1 + actions.length) % actions.length : actions.length - 1;
        else if (open && event.key === "Home") next = 0;
        else if (open && event.key === "End") next = actions.length - 1;
        else if (open && event.key === " " && event.target instanceof HTMLAnchorElement) {
          event.preventDefault(); event.target.click();
        }
        if (next !== undefined) { event.preventDefault(); setActive(next); setOpen(true); }
      }
    }}>
      <button ref={trigger} id={`${id}-button`} className="row-action-button native-course-menu-trigger" type="button"
        aria-label={`More actions for ${courseTitle}`} title="More actions" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `${id}-menu` : undefined}
        onClick={() => { setActive(0); setUpwards(false); setOpen((current) => !current); }}>
        <EllipsisVertical size={16} aria-hidden="true" />
      </button>
      {present && <div ref={menu} id={`${id}-menu`} role="menu" aria-label={`Actions for ${courseTitle}`} className={`native-card-menu${upwards ? " opens-up" : ""}`}
        data-presence={state} inert={state === "closing" || undefined}>
        {actions.map((action, index) => {
          const content = <>{action.icon}<span>{action.label}</span></>;
          const props = {
            role: "menuitem", tabIndex: active === index ? 0 : -1, "aria-label": action.ariaLabel,
            ref: (element: HTMLElement | null) => { items.current[index] = element; },
            onClick: () => { close(!action.href); action.onSelect?.(); },
          };
          return action.href
            ? <a key={action.label} {...props} href={action.href}>{content}</a>
            : <button key={action.label} {...props} type="button">{content}</button>;
        })}
      </div>}
    </div>
  );
}
