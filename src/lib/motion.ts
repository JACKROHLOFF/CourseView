/**
 * CourseView's motion: every move is a damped spring with unit mass, so
 * things have weight and momentum and come to rest the way objects do.
 *
 * A spring is described the way designers feel it:
 *   response      the period of the undamped oscillation, in seconds
 *                 (how quickly it gets there), ω = 2π / response;
 *   dampingRatio  ζ: 1 arrives without overshoot, < 1 overshoots a little.
 * With mass m = 1: stiffness k = ω², damping c = 2ζω.
 *
 * CSS gets each spring as a `linear()` easing sampled from the analytic
 * solution plus the duration it takes to settle, so transitions retarget
 * naturally when interrupted. Interactive motion that must keep velocity
 * (a dragged card let go) uses `animateSpring`, which integrates the same
 * equation frame by frame.
 *
 * Direction (2026-11): subtle and weighty. Everyday controls never visibly
 * bounce; only a dropped card or a toggle snapping on overshoots, a few %.
 */

export type SpringSpec = {
  /** Seconds. */
  response: number;
  /** ζ, 0 < ζ. */
  dampingRatio: number;
};

/** Settled once it stays within this fraction of the distance. */
const SETTLE_EPSILON = 0.002;

export const SPRINGS = {
  /** Press-in on buttons, tiles, toggles. Critically damped, quick. */
  press: { response: 0.12, dampingRatio: 1 },
  /** Thumbs, knobs, hover lift, cards entering. ~1.5% overshoot. */
  settle: { response: 0.32, dampingRatio: 0.8 },
  /** Sheets, dialogs, height changes, step slides. Heavy, no overshoot. */
  glide: { response: 0.42, dampingRatio: 1 },
  /** A dropped card landing, a toggle snapping on. ~5% overshoot. */
  drop: { response: 0.36, dampingRatio: 0.68 },
} as const satisfies Record<string, SpringSpec>;

export type SpringName = keyof typeof SPRINGS;

/**
 * Position of a spring released at rest from 0 toward 1 (or with an initial
 * velocity v0, in distance-per-second), at time t seconds.
 */
export function springPosition(spec: SpringSpec, t: number, v0 = 0): number {
  const omega = (2 * Math.PI) / spec.response;
  const zeta = spec.dampingRatio;
  // Displacement from the target: x(0) = -1, x'(0) = v0.
  const x0 = -1;
  if (zeta < 1) {
    const omegaD = omega * Math.sqrt(1 - zeta * zeta);
    const envelope = Math.exp(-zeta * omega * t);
    const b = (v0 + zeta * omega * x0) / omegaD;
    return 1 + envelope * (x0 * Math.cos(omegaD * t) + b * Math.sin(omegaD * t));
  }
  if (zeta === 1) {
    return 1 + Math.exp(-omega * t) * (x0 + (v0 + omega * x0) * t);
  }
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -omega * (zeta - root);
  const r2 = -omega * (zeta + root);
  const c2 = (v0 - r1 * x0) / (r2 - r1);
  const c1 = x0 - c2;
  return 1 + c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);
}

/** Seconds until the spring stays within SETTLE_EPSILON of its target. */
export function settleTime(spec: SpringSpec): number {
  const step = 1 / 240;
  let lastOutside = 0;
  for (let t = 0; t < 4; t += step) {
    if (Math.abs(1 - springPosition(spec, t)) > SETTLE_EPSILON) {
      lastOutside = t;
    }
  }
  return lastOutside + step;
}

export type SpringCurve = { easing: string; durationMs: number; overshoot: number };

const presetCurves = new Map<SpringName, { specKey: string; curve: SpringCurve }>();

/** Fixed CSS presets are sampled once; custom springCurve calls stay independent. */
export function presetSpringCurve(name: SpringName): SpringCurve {
  const spec = SPRINGS[name];
  const specKey = `${spec.response}:${spec.dampingRatio}`;
  const previous = presetCurves.get(name);
  if (previous?.specKey === specKey) return previous.curve;
  const curve = springCurve(spec);
  presetCurves.set(name, { specKey, curve });
  return curve;
}

const round = (value: number) => Number(value.toFixed(3));

/** The spring as a CSS `linear()` easing and the duration that goes with it. */
export function springCurve(spec: SpringSpec, samples = 40): SpringCurve {
  const duration = settleTime(spec);
  const points: number[] = [];
  let peak = 0;
  for (let i = 0; i <= samples; i += 1) {
    const value = i === samples ? 1 : springPosition(spec, (duration * i) / samples);
    peak = Math.max(peak, value);
    points.push(round(value));
  }
  points[0] = 0;
  return {
    easing: `linear(${points.join(", ")})`,
    durationMs: Math.round(duration * 1000),
    overshoot: round(Math.max(0, peak - 1)),
  };
}

/** Exits accelerate away, like something falling; always shorter than entrances. */
export const FALL = { easing: "cubic-bezier(0.32, 0, 0.67, 0)", durationMs: 160 } as const;
/** Color and opacity changes: not physical, so a short plain fade. */
export const FADE = { easing: "cubic-bezier(0.25, 0.1, 0.25, 1)", durationMs: 120 } as const;

/**
 * Elevation under one overhead light: a tight key shadow plus a soft
 * ambient one, both falling straight down. `--cp-shadow-ink` is warm ink in
 * light and near-black in dark.
 */
const ELEVATION = [
  "0 0 0 transparent",
  "0 1px 1px var(--cp-shadow-key), 0 1px 3px var(--cp-shadow-ambient)",
  "0 2px 4px var(--cp-shadow-key), 0 8px 20px var(--cp-shadow-ambient)",
  "0 6px 10px var(--cp-shadow-key), 0 18px 40px var(--cp-shadow-ambient)",
] as const;

let cachedTokens: string | null = null;

/**
 * The motion and elevation custom properties, for `:root` (CourseView's
 * pages) and `:host` (its shadow roots). Reduced motion keeps fades and
 * collapses every transform spring to an instant change.
 */
export function motionTokensCss(): string {
  if (cachedTokens) {
    return cachedTokens;
  }
  const lines: string[] = [];
  for (const name of Object.keys(SPRINGS) as SpringName[]) {
    const curve = presetSpringCurve(name);
    lines.push(`  --cp-spring-${name}: ${curve.easing};`);
    lines.push(`  --cp-dur-${name}: ${curve.durationMs}ms;`);
  }
  lines.push(`  --cp-fall: ${FALL.easing};`, `  --cp-dur-fall: ${FALL.durationMs}ms;`);
  lines.push(`  --cp-fade: ${FADE.easing};`, `  --cp-dur-fade: ${FADE.durationMs}ms;`);
  lines.push(
    "  --cp-shadow-ink: 33, 29, 25;",
    "  --cp-shadow-key: rgba(var(--cp-shadow-ink), 0.08);",
    "  --cp-shadow-ambient: rgba(var(--cp-shadow-ink), 0.07);",
  );
  ELEVATION.forEach((value, level) => lines.push(`  --cp-elev-${level}: ${value};`));
  const reduced = Object.keys(SPRINGS).map((name) => `    --cp-dur-${name}: 1ms;`).concat("    --cp-dur-fall: 1ms;");
  cachedTokens = [
    "/* Generated by src/lib/motion.ts (motionTokensCss). Do not edit by hand. */",
    ":root, :host {",
    ...lines,
    "}",
    ':root[data-cp-tone="dark"], :host([data-cp-tone="dark"]) {',
    "  --cp-shadow-ink: 0, 0, 0;",
    "  --cp-shadow-key: rgba(var(--cp-shadow-ink), 0.32);",
    "  --cp-shadow-ambient: rgba(var(--cp-shadow-ink), 0.38);",
    "}",
    "@media (prefers-reduced-motion: reduce) {",
    "  :root, :host {",
    ...reduced,
    "  }",
    "}",
    "",
  ].join("\n");
  return cachedTokens;
}

/** `transform var(--cp-dur-settle) var(--cp-spring-settle)` etc. */
export function springTransition(property: string, name: SpringName): string {
  return `${property} var(--cp-dur-${name}) var(--cp-spring-${name})`;
}

/**
 * The same transition with the curve written out, for stylesheets that live
 * in someone else's document (the Brightspace skin), where CourseView's
 * custom properties are not defined.
 */
export function springTransitionLiteral(property: string, name: SpringName | "fade"): string {
  if (name === "fade") {
    return `${property} ${FADE.durationMs}ms ${FADE.easing}`;
  }
  const curve = presetSpringCurve(name);
  return `${property} ${curve.durationMs}ms ${curve.easing}`;
}

function reducedMotionQuery(view: Window | undefined): MediaQueryList | undefined {
  try {
    return view?.matchMedia?.("(prefers-reduced-motion: reduce)");
  } catch {
    return undefined;
  }
}

export function prefersReducedMotion(view: Window | undefined = typeof window === "undefined" ? undefined : window): boolean {
  return Boolean(reducedMotionQuery(view)?.matches);
}

export type SpringAnimation = {
  /** Retarget mid-flight; keeps the current velocity. */
  setTarget: (target: number) => void;
  /** Current value and velocity. */
  state: () => { value: number; velocity: number };
  stop: () => void;
};

/**
 * Drives one number toward a target with a real spring, frame by frame,
 * starting with the given velocity (units per second). Calls `onFrame`
 * each frame and `onRest` once settled. Retargeting keeps momentum, so a
 * card let go mid-flick carries on and settles instead of restarting.
 * Under reduced motion it jumps straight to the target.
 */
export function animateSpring(options: {
  from: number;
  to: number;
  velocity?: number;
  spring?: SpringSpec;
  onFrame: (value: number, velocity: number) => void;
  onRest?: () => void;
  view?: Window;
}): SpringAnimation {
  const view = options.view ?? window;
  const reducedMotion = reducedMotionQuery(view);
  const spec = options.spring ?? SPRINGS.settle;
  const omega = (2 * Math.PI) / spec.response;
  const stiffness = omega * omega;
  const damping = 2 * spec.dampingRatio * omega;
  let value = options.from;
  let velocity = options.velocity ?? 0;
  let target = options.to;
  let frame: number | null = null;
  let last: number | null = null;
  let stopped = false;
  let atRest = false;

  const rest = () => {
    if (frame !== null) {
      view.cancelAnimationFrame(frame);
    }
    frame = null;
    last = null;
    atRest = true;
    value = target;
    velocity = 0;
    options.onFrame(value, velocity);
    options.onRest?.();
  };

  const tick = (now: number) => {
    frame = null;
    if (stopped) {
      return;
    }
    if (reducedMotion?.matches) {
      rest();
      return;
    }
    const elapsed = last === null ? 0 : Math.max(0, Math.min(0.064, (now - last) / 1000));
    last = now;
    // Semi-implicit Euler in small steps: stable for these stiffnesses.
    const steps = Math.max(1, Math.ceil(elapsed / (1 / 240)));
    const dt = elapsed / steps;
    for (let i = 0; i < steps; i += 1) {
      const force = -stiffness * (value - target) - damping * velocity;
      velocity += force * dt;
      value += velocity * dt;
    }
    const scale = Math.max(1, Math.abs(target - options.from));
    if (Math.abs(value - target) < SETTLE_EPSILON * scale && Math.abs(velocity) < 0.05 * scale) {
      rest();
      return;
    }
    options.onFrame(value, velocity);
    // A frame callback can stop or retarget the spring itself.
    if (!stopped && !atRest && frame === null) {
      frame = view.requestAnimationFrame(tick);
    }
  };

  const start = () => {
    if (reducedMotion?.matches) {
      rest();
      return;
    }
    if (frame === null) {
      last ??= view.performance.now();
      frame = view.requestAnimationFrame(tick);
    }
  };
  start();

  return {
    setTarget(next) {
      if (stopped || (atRest && next === target)) {
        return;
      }
      target = next;
      atRest = false;
      start();
    },
    state: () => ({ value, velocity }),
    stop() {
      stopped = true;
      if (frame !== null) {
        view.cancelAnimationFrame(frame);
        frame = null;
      }
    },
  };
}
