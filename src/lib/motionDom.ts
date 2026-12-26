import { motionTokensCss } from "./motion";

/** Puts the motion and elevation tokens on one of CourseView's own pages (popup, setup). */
export function installMotionTokens(doc: Document): void {
  if (doc.getElementById("courseview-motion")) {
    return;
  }
  const style = doc.createElement("style");
  style.id = "courseview-motion";
  style.textContent = motionTokensCss();
  doc.head.prepend(style);
}
