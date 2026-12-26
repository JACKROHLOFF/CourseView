import type { BrightspaceSkinColors } from "@/lib/theme";
import { INJECTED_STYLE_ATTR } from "./componentStyles";
import { STUDENT_HELP_FRAME } from "./surfaces";

const HELP_PATH = "/d2l/lp/customwidgets/6606/frame/519";

/** Styles only USC's same-origin student help document, through its host page. */
export class StudentHelpStyler {
  private readonly styles = new Map<HTMLIFrameElement, HTMLStyleElement>();
  private css = "";

  constructor(private readonly doc: Document) {}

  sync(colors: BrightspaceSkinColors): void {
    if (!this.css) {
      this.doc.addEventListener("load", this.onLoad, true);
    }
    this.css = `@layer courseview-skin {
      html, body.d2l-body {
        color-scheme: dark !important;
        background: transparent !important;
      }
      .d2l-htmlblock.d2l-htmlblock-inline-widget {
        color: ${colors.textStandard} !important;
        --d2l-color-ferrite: ${colors.textStandard} !important;
        --d2l-theme-text-color-static-standard: ${colors.textStandard} !important;
      }
      .d2l-htmlblock.d2l-htmlblock-inline-widget a:any-link {
        color: ${colors.link} !important;
        text-decoration: underline !important;
      }
      .d2l-htmlblock.d2l-htmlblock-inline-widget a:is(:hover, :focus-visible) {
        color: ${colors.linkHover} !important;
      }
    }`;
    this.refresh();
  }

  stop(): void {
    this.doc.removeEventListener("load", this.onLoad, true);
    for (const style of this.styles.values()) {
      style.remove();
    }
    this.styles.clear();
    this.css = "";
  }

  private readonly onLoad = (event: Event): void => {
    const Frame = this.doc.defaultView?.HTMLIFrameElement;
    if (Frame && event.target instanceof Frame
      && (event.target.matches(STUDENT_HELP_FRAME) || this.styles.has(event.target))) {
      this.refresh();
    }
  };

  private refresh(): void {
    const frames = new Set(this.doc.querySelectorAll<HTMLIFrameElement>(STUDENT_HELP_FRAME));
    for (const [frame, style] of this.styles) {
      if (!frames.has(frame)) {
        style.remove();
        this.styles.delete(frame);
      }
    }
    for (const frame of frames) {
      const child = this.helpDocument(frame);
      const previous = this.styles.get(frame);
      if (child?.head && previous?.parentNode === child.head) {
        if (previous.textContent !== this.css) {
          previous.textContent = this.css;
        }
        continue;
      }
      previous?.remove();
      this.styles.delete(frame);
      if (child?.head) {
        const style = child.createElement("style");
        style.setAttribute(INJECTED_STYLE_ATTR, "");
        style.textContent = this.css;
        child.head.appendChild(style);
        this.styles.set(frame, style);
      }
    }
  }

  private helpDocument(frame: HTMLIFrameElement): Document | null {
    const origin = this.doc.location?.origin;
    if (!origin || !isHelpUrl(frame.src, origin)) {
      return null;
    }
    const child = frame.contentDocument;
    // A redirect, sandbox, or initial about:blank can differ from the src.
    return child && isHelpUrl(child.URL, origin) ? child : null;
  }
}

function isHelpUrl(value: string, origin: string): boolean {
  if (!URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return url.origin === origin && url.pathname === HELP_PATH;
}
