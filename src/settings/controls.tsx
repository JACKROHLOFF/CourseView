import { useId, type ReactNode } from "react";

/**
 * The one family of settings controls. The popup, the in-page settings, and
 * the theme editor all draw from here so a row looks the same everywhere.
 */

/* ─── Group (a labelled cluster inside a section) ───────────────────── */

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sp-group">
      <h3 className="sp-group-title">{title}</h3>
      {children}
    </div>
  );
}

/* ─── Choice Row (segmented radio group) ────────────────────────────── */

export function ChoiceRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="sp-choice-row">
      <legend className="sp-toggle-label">{label}</legend>
      <div className="sp-segmented">
        {options.map((option) => (
          <label
            key={option.value}
            className={`sp-segment${option.value === value ? " sp-segment--active" : ""}`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/* ─── Toggle Row ────────────────────────────────────────────────────── */

export function ToggleRow({
  checked,
  detail,
  hint,
  disabled = false,
  label,
  onChange,
}: {
  checked: boolean;
  detail?: string;
  hint?: string;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const switchId = useId();
  return (
    <label
      className={`sp-toggle-row${disabled ? " sp-disabled" : ""}`}
      htmlFor={switchId}
      title={hint}
    >
      <span className="sp-toggle-text">
        <span className="sp-toggle-label">{label}</span>
        {detail && <span className="sp-toggle-detail">{detail}</span>}
      </span>
      <span className="sp-switch-track" data-checked={checked} data-disabled={disabled}>
        <input
          id={switchId}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="sp-switch-input"
        />
        <span className="sp-switch-thumb" />
      </span>
    </label>
  );
}

/* ─── Slider Row ────────────────────────────────────────────────────── */

export function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  changed,
  onChange,
  onReset,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** How the current value reads beside the label (e.g. "18 px"). */
  format: (value: number) => string;
  /** True when the student moved it off the default; shows Reset. */
  changed: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
}) {
  const id = useId();
  return (
    <div className="sp-slider-row">
      <div className="sp-slider-head">
        <label className="sp-toggle-label" htmlFor={id}>{label}</label>
        <span className="sp-slider-value">{format(value)}</span>
        {changed && (
          <button type="button" className="sp-reset-link sp-slider-reset" onClick={onReset}>
            Reset
          </button>
        )}
      </div>
      <input
        id={id}
        className="sp-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

/* ─── Color Row ─────────────────────────────────────────────────────── */

export function ColorRow({
  label,
  value,
  fallback,
  onChange,
  onReset,
}: {
  label: string;
  /** The student's color, if they set one. */
  value: string | undefined;
  /** What is showing when they have not. */
  fallback: string;
  onChange: (value: string) => void;
  onReset: () => void;
}) {
  return (
    <div className="sp-color-row">
      <label className="color-field sp-custom-color">
        <span>{label}</span>
        <input
          type="color"
          value={value ?? fallback}
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {value && (
        <button type="button" className="sp-reset-link" onClick={onReset}>
          Reset
        </button>
      )}
    </div>
  );
}
