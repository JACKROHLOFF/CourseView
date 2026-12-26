/** Leave an open choice list in the same Tab order as its single closed button. */
export function focusOutsideChoices(container: HTMLElement, backwards: boolean): boolean {
  const scope = container.getRootNode() as Document | ShadowRoot;
  const candidates = Array.from(scope.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, iframe, [contenteditable="true"], [tabindex]')).filter((element) => {
    if (element.tabIndex < 0 || element.matches(":disabled") || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const view = element.ownerDocument.defaultView;
    for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
      const style = view?.getComputedStyle(parent);
      if (style?.display === "none" || style?.visibility === "hidden") return false;
    }
    return true;
  });
  const inside = candidates.map((element, index) => container.contains(element) ? index : -1).filter((index) => index >= 0);
  if (!inside.length) return false;
  const next = candidates[backwards ? inside[0] - 1 : inside[inside.length - 1] + 1];
  if (!next) return false;
  next.focus();
  return true;
}
