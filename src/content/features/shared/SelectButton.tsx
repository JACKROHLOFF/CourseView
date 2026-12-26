import { useEffect, useId, useRef, useState } from "react";
import { focusOutsideChoices } from "./choiceFocus";
import { usePresence } from "./presence";

/** A labelled select button with a visible action and ordinary keyboard navigation. */
export function SelectButton({ label, value, options, onChange, disabled = false }: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);
  const search = useRef({ text: "", at: 0 });
  const list = useRef<HTMLDivElement>(null);
  const { present, state } = usePresence(open && !disabled, list);
  const id = useId();
  const listId = `${id}-choices`;
  const selected = Math.max(0, options.findIndex((option) => option.value === value));

  useEffect(() => {
    if (open && !disabled) items.current[active]?.focus();
    if (disabled) setOpen(false);
  }, [open, active, disabled]);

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
    <div ref={root} className="cp-select-field" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      } else if (open && event.key === "Tab") {
        if (root.current && focusOutsideChoices(root.current, event.shiftKey)) event.preventDefault();
        else trigger.current?.focus();
        setOpen(false);
      } else {
        let next: number | undefined;
        if (event.key === "ArrowDown") next = open ? (active + 1) % options.length : selected;
        else if (event.key === "ArrowUp") next = open ? (active - 1 + options.length) % options.length : selected;
        else if (open && event.key === "Home") next = 0;
        else if (open && event.key === "End") next = options.length - 1;
        else if (open && event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const now = Date.now();
          search.current = { text: `${now - search.current.at < 700 ? search.current.text : ""}${event.key.toLowerCase()}`, at: now };
          const found = options.findIndex((option) => option.label.toLowerCase().startsWith(search.current.text));
          if (found >= 0) next = found;
        }
        if (next !== undefined && !disabled && options.length) {
          event.preventDefault();
          setActive(next);
          setOpen(true);
        }
      }
    }}>
      <label htmlFor={id}>{label}</label>
      <button id={id} ref={trigger} type="button" role="combobox" className="cp-select-trigger" aria-label={label} aria-describedby={`${id}-value`} aria-expanded={open} aria-haspopup="listbox" aria-controls={listId} disabled={disabled || !options.length}
        onClick={() => { setActive(selected); setOpen((current) => !current); search.current.text = ""; }}>
        <span id={`${id}-value`}>{options[selected]?.label ?? "Choose"}</span><span className="cp-select-action" aria-hidden="true">Change</span>
      </button>
      {present && <div ref={list} id={listId} className="cp-select-list" role="listbox" aria-label={label}
        data-presence={state} inert={state === "closing" || undefined}>
        {options.map((option, index) => <button key={option.value} ref={(element) => { items.current[index] = element; }} type="button" role="option" aria-selected={option.value === value} tabIndex={index === active ? 0 : -1}
          onClick={() => { onChange(option.value); setOpen(false); trigger.current?.focus(); }}>
          {option.label}
        </button>)}
      </div>}
    </div>
  );
}
