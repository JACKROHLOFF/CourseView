const SVG_NS = "http://www.w3.org/2000/svg";

export const LOGO_KEY_FILTER_ID = "cp-skin-logo-key";

/**
 * For RGB in [0, 1], min(R, G, B) is the amount of white in the pixel.
 * Subtract that white in premultiplied space to leave A * (RGB - white)
 * with alpha A * (1 - white), where A is the original alpha. The ramp
 * treats a minimum channel of 0.95 or more as white to remove JPEG noise.
 */
export function createLogoKeySvg(doc: Document): SVGSVGElement {
  function element<Tag extends keyof SVGElementTagNameMap>(tag: Tag, attrs: Record<string, string>) {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, value);
    }
    return node;
  }

  const svg = element("svg", { width: "0", height: "0", "aria-hidden": "true", "data-courseview-skin": "" });
  svg.style.position = "absolute";
  const filter = element("filter", { id: LOGO_KEY_FILTER_ID, "color-interpolation-filters": "sRGB" });
  const channels = { red: "1 0 0 0 0", green: "0 1 0 0 0", blue: "0 0 1 0 0" };
  for (const [result, row] of Object.entries(channels)) {
    filter.append(element("feColorMatrix", {
      in: "SourceGraphic",
      values: `${row}  ${row}  ${row}  0 0 0 0 1`,
      result,
    }));
  }

  const ramp = element("feComponentTransfer", {});
  ramp.append(element("feFuncA", {
    type: "table",
    tableValues: Array.from({ length: 21 }, (_, index) => index >= 19 ? 1 : index / 20).join(" "),
  }));
  filter.append(
    element("feBlend", { in: "red", in2: "green", mode: "darken", result: "redGreen" }),
    element("feBlend", { in: "redGreen", in2: "blue", mode: "darken" }),
    element("feColorMatrix", { values: "0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1 0 0 0 0" }),
    ramp,
    element("feComposite", { in2: "SourceAlpha", operator: "in", result: "white" }),
    element("feComposite", { in: "SourceGraphic", in2: "white", operator: "arithmetic", k2: "1", k3: "-1" }),
  );
  svg.append(filter);
  return svg;
}
