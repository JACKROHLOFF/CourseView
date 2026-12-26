import { schedulePaint } from "@/lib/pageLifecycle";
import type { BrightspaceSkinColors } from "@/lib/theme";
import type { SkinSurface } from "./surfaces";

export const INJECTED_STYLE_ATTR = "data-courseview-skin";
/** Marks an injection that needs :host(...) selectors outside :host-context. */
export const UNSCOPED = "/* unscoped */";

type Injection = NonNullable<SkinSurface["inject"]>;
type Rule = Pick<SkinSurface, "selector" | "shadowPath" | "observeWithin"> & {
  tag: string; inject: Injection; order: number; css?: string;
};
type ObservedRoot = ShadowRoot | Element;
type Path = { rule: Rule; depth: number };
type Watch = { paths: Path[]; dynamic: boolean };
type Installed = { element: HTMLStyleElement; sheet?: CSSStyleSheet; rule: Rule };

// Sheets belong to one document, but never retain that document or its roots
// through a global strong reference. Authored ink is deliberately not shared.
const sharedSheets = new WeakMap<Document, Map<string, CSSStyleSheet | null>>();
const OWNED = "[data-courseview-owned],#courseview-root,#courseview-native-root,#courseview-overlay-root,#courseview-editor-root";

/** Styles only allow-listed components, discovering additions once per frame. */
export class ComponentStyler {
  private readonly rules: Rule[] = [];
  private readonly targets = new Map<ShadowRoot, Rule>();
  private readonly injected = new Map<ShadowRoot, Installed>();
  private readonly watches = new Map<ObservedRoot, Watch>();
  private readonly pendingHosts = new Map<Element, Path[]>();
  private readonly tasks = new Map<Element, Path[]>();
  private readonly dirty = new Set<ShadowRoot>();
  private readonly waitingFor = new Set<string>();
  private readonly observer?: MutationObserver;
  private colors?: BrightspaceSkinColors;
  private colorsKey = "";
  private initialized = false;
  private stopped = false;
  private cancelRefresh: (() => void) | null = null;
  private needsPrune = false;

  constructor(private readonly doc: Document, surfaces: readonly SkinSurface[]) {
    for (const surface of surfaces) {
      if (surface.tag && surface.inject) {
        this.rules.push({
          selector: surface.selector, tag: surface.tag, shadowPath: surface.shadowPath,
          observeWithin: surface.observeWithin, inject: surface.inject,
          order: this.rules.length,
          css: typeof surface.inject === "string" ? wrap(surface.inject) : undefined,
        });
      }
    }
    const Observer = doc.defaultView?.MutationObserver;
    if (Observer) {
      this.observer = new Observer((records) => {
        for (const record of records) {
          if (this.ours(record.target)) continue;
          if (record.type === "childList" && ![...record.addedNodes, ...record.removedNodes].some((node) => !this.ours(node))) continue;
          const watch = this.watchFor(record.target);
          if (!watch) continue;
          if (watch.dynamic) {
            const root = record.target.getRootNode();
            if (this.targets.has(root as ShadowRoot)) this.dirty.add(root as ShadowRoot);
          }
          if (record.type === "childList") {
            for (const node of record.addedNodes) this.enqueue(node, watch.paths);
            if ([...record.removedNodes].some((node) => !this.ours(node))) this.needsPrune = true;
          }
        }
        if (this.tasks.size || this.dirty.size || this.needsPrune) this.queueRefresh();
      });
    }
  }

  /** The only full discovery is initial activation. Palette changes reuse known roots. */
  start(colors?: BrightspaceSkinColors): void {
    if (this.stopped) return;
    const key = colors ? JSON.stringify(colors) : this.colorsKey;
    const colorsChanged = key !== this.colorsKey;
    this.colors = colors ?? this.colors;
    this.colorsKey = key;
    if (!this.initialized) {
      this.initialized = true;
      for (const rule of this.rules) {
        if (rule.observeWithin) {
          for (const container of this.doc.querySelectorAll(rule.observeWithin)) {
            this.watch(container, { rule, depth: 0 });
          }
        }
        this.scan(this.doc, rule, 0);
      }
      this.waitForDefinitions();
    } else {
      this.retryPending();
      if (colorsChanged) {
        for (const [root, rule] of this.targets) {
          if (typeof rule.inject === "function") this.apply(root, rule);
        }
      }
    }
  }

  /** The document observer supplies added subtrees, never a request to rescan the page. */
  handleAdded(node: Node): void {
    this.enqueue(node, this.rules.map((rule) => ({ rule, depth: 0 })));
    if (this.tasks.size) this.queueRefresh();
  }

  /** Detached component roots must not remain retained until the next theme change. */
  handleRemoved(node: Node): void {
    if (this.ours(node)) return;
    this.needsPrune = true;
    this.queueRefresh();
  }

  private ours(node: Node): boolean {
    const element = node.nodeType === 1 ? node as Element : node.parentElement;
    return Boolean(element?.hasAttribute(INJECTED_STYLE_ATTR) || element?.closest(OWNED));
  }

  private enqueue(node: Node, paths: Path[]): void {
    const View = this.doc.defaultView;
    if (this.stopped || !View || !(node instanceof View.Element) || this.ours(node)) return;
    const pending = this.tasks.get(node) ?? [];
    for (const path of paths) {
      if (!pending.some((other) => other.rule === path.rule && other.depth === path.depth)) pending.push(path);
    }
    if (pending.length) this.tasks.set(node, pending);
  }

  private queueRefresh(): void {
    if (this.cancelRefresh || this.stopped) return;
    this.cancelRefresh = schedulePaint(this.doc, () => {
      this.cancelRefresh = null;
      this.refresh();
    });
  }

  private refresh(): void {
    if (this.stopped) return;
    if (this.needsPrune) this.prune();
    const tasks = [...this.tasks];
    this.tasks.clear();
    const queued = new Map(tasks);
    for (const [node, paths] of tasks) {
      if (!node.isConnected || coveredByAncestor(node, paths, queued)) continue;
      for (const { rule, depth } of paths) {
        if (depth === 0 && rule.observeWithin) {
          for (const container of this.matches(node, rule.observeWithin)) this.watch(container, { rule, depth: 0 });
        }
        this.scan(node, rule, depth);
      }
    }
    for (const root of this.dirty) {
      const rule = this.targets.get(root);
      if (root.isConnected && rule && typeof rule.inject === "function") this.apply(root, rule);
    }
    this.dirty.clear();
  }

  private matches(scope: Document | ShadowRoot | Element, selector: string): Element[] {
    const found = [...scope.querySelectorAll(selector)];
    if (scope.nodeType === 1 && (scope as Element).matches(selector)) found.unshift(scope as Element);
    return found;
  }

  private scan(scope: Document | ShadowRoot | Element, rule: Rule, depth: number): void {
    const selector = depth === 0 ? rule.selector : rule.shadowPath![depth - 1];
    for (const host of this.matches(scope, selector)) this.visit(host, rule, depth);
  }

  private visit(host: Element, rule: Rule, depth: number): void {
    const root = host.shadowRoot;
    if (!root) {
      const pending = this.pendingHosts.get(host) ?? [];
      if (!pending.some((path) => path.rule === rule && path.depth === depth)) pending.push({ rule, depth });
      this.pendingHosts.set(host, pending);
      return;
    }
    const next = rule.shadowPath?.[depth];
    if (next) {
      const path = { rule, depth: depth + 1 };
      // A known path has already been explored; additions are handled from records.
      if (this.watch(root, path)) this.scan(root, rule, depth + 1);
      return;
    }
    const previous = this.targets.get(root);
    if (previous && previous.order > rule.order) return;
    this.targets.set(root, rule);
    if (typeof rule.inject === "function") this.watch(root, undefined, true);
    if (previous !== rule || !this.injected.has(root)) this.apply(root, rule);
  }

  private watch(root: ObservedRoot, path?: Path, dynamic = false): boolean {
    let watch = this.watches.get(root);
    const added = !watch || Boolean(path && !watch.paths.some((other) => other.rule === path.rule && other.depth === path.depth));
    const attributesChanged = dynamic && !watch?.dynamic;
    if (!watch) {
      watch = { paths: [], dynamic };
      this.watches.set(root, watch);
    }
    if (path && added) watch.paths.push(path);
    watch.dynamic ||= dynamic;
    if (added || attributesChanged) this.observe(root, watch);
    return added;
  }

  private observe(root: ObservedRoot, watch: Watch): void {
    this.observer?.observe(root, {
      childList: true,
      subtree: true,
      ...(watch.dynamic ? {
        attributes: true,
        attributeFilter: ["style", "color", "bgcolor", "href"],
      } : {}),
    });
  }

  private watchFor(node: Node): Watch | undefined {
    const root = node.getRootNode();
    const exact = this.watches.get(root as ShadowRoot);
    if (exact) return exact;
    // Walk up to the nearest watched container instead of testing every one.
    for (let current: Node | null = node; current && current !== root; current = current.parentNode) {
      const watch = this.watches.get(current as ObservedRoot);
      if (watch) return watch;
    }
    return undefined;
  }

  private waitForDefinitions(): void {
    const registry = this.doc.defaultView?.customElements;
    if (!registry) return;
    for (const { tag, shadowPath = [] } of this.rules) {
      for (const name of [tag, ...shadowPath]) {
        if (!registry.get(name) && !this.waitingFor.has(name)) {
          this.waitingFor.add(name);
          void registry.whenDefined(name).then(() => this.retryPending(name)).catch(() => undefined);
        }
      }
    }
  }

  private retryPending(tag?: string): void {
    if (this.stopped) return;
    for (const [host, paths] of [...this.pendingHosts]) {
      if (!host.isConnected) this.pendingHosts.delete(host);
      else if ((!tag || host.localName === tag) && host.shadowRoot) {
        this.pendingHosts.delete(host);
        for (const { rule, depth } of paths) this.visit(host, rule, depth);
      }
    }
  }

  private apply(root: ShadowRoot, rule: Rule): void {
    let installed = this.injected.get(root);
    if (installed && installed.rule !== rule) {
      this.remove(root);
      installed = undefined;
    }
    const content = typeof rule.inject === "string" ? rule.inject : this.readUnstyled(root, rule.inject, installed?.element);
    if (!content) {
      this.remove(root);
      return;
    }
    const css = rule.css ?? wrap(content);
    let entry = installed;
    if (!entry) {
      const element = this.doc.createElement("style");
      element.setAttribute(INJECTED_STYLE_ATTR, "");
      entry = { element, rule };
      this.injected.set(root, entry);
      if (typeof rule.inject === "string") {
        entry.sheet = this.sharedSheet(css) ?? undefined;
      }
    }
    if (entry.sheet) {
      // Declare the layer at the original <style> position. This preserves
      // important-layer precedence even when D2L also adopts layered sheets.
      entry.element.textContent = "@layer courseview-skin;";
      if (entry.element.parentNode !== root) root.appendChild(entry.element);
      try {
        if (!root.adoptedStyleSheets.includes(entry.sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, entry.sheet];
        return;
      } catch {
        entry.sheet = undefined;
      }
    }
    if (entry.element.textContent !== css) entry.element.textContent = css;
    if (entry.element.parentNode !== root) root.appendChild(entry.element);
  }

  private sharedSheet(css: string): CSSStyleSheet | null {
    const View = this.doc.defaultView;
    if (!View?.CSSStyleSheet?.prototype.replaceSync || !View.ShadowRoot.prototype.hasOwnProperty("adoptedStyleSheets")) return null;
    let cache = sharedSheets.get(this.doc);
    if (!cache) { cache = new Map(); sharedSheets.set(this.doc, cache); }
    if (cache.has(css)) return cache.get(css)!;
    let sheet: CSSStyleSheet | null = null;
    try { sheet = new View.CSSStyleSheet(); sheet.replaceSync(css); } catch { sheet = null; }
    cache.set(css, sheet);
    return sheet;
  }

  private readUnstyled(root: ShadowRoot, inject: Exclude<Injection, string>, style?: HTMLStyleElement): string {
    if (!this.colors) return "";
    const sheet = style?.sheet;
    // Toggling the sheet invalidates the root's styles: only for a real read.
    return inject(root, this.colors, (read) => {
      if (sheet) sheet.disabled = true;
      try { return read(); }
      finally { if (sheet) sheet.disabled = false; }
    });
  }

  private remove(root: ShadowRoot): void {
    const installed = this.injected.get(root);
    if (!installed) return;
    if (installed.sheet) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== installed.sheet);
    installed.element.remove();
    this.injected.delete(root);
  }

  private prune(): void {
    this.needsPrune = false;
    for (const root of this.targets.keys()) {
      if (!root.isConnected) { this.remove(root); this.targets.delete(root); this.dirty.delete(root); }
    }
    let changed = false;
    for (const root of this.watches.keys()) {
      if (!root.isConnected) { this.watches.delete(root); changed = true; }
    }
    for (const host of this.pendingHosts.keys()) if (!host.isConnected) this.pendingHosts.delete(host);
    if (changed) {
      this.observer?.disconnect();
      for (const [root, watch] of this.watches) this.observe(root, watch);
    }
  }

  stop(): void {
    this.stopped = true;
    this.cancelRefresh?.();
    this.cancelRefresh = null;
    this.observer?.disconnect();
    for (const root of this.injected.keys()) this.remove(root);
    this.targets.clear(); this.watches.clear(); this.pendingHosts.clear(); this.tasks.clear(); this.dirty.clear();
  }
}

function wrap(css: string): string {
  if (css.startsWith(UNSCOPED)) return `@layer courseview-skin {\n${css}\n}`;
  return `@layer courseview-skin {\n:host-context(html[data-cp-skin]) {\n${css}\n}\n}`;
}

/**
 * A node added inside another node added in the same frame is scanned with
 * it: a rule's selector query from the ancestor already reaches it.
 */
function coveredByAncestor(node: Element, paths: readonly Path[], queued: ReadonlyMap<Element, readonly Path[]>): boolean {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const outer = queued.get(parent);
    if (outer && paths.every((path) => path.depth === 0 && outer.some((other) => other.rule === path.rule && other.depth === 0))) return true;
  }
  return false;
}
