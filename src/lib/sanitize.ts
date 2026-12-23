import DOMPurify, { type Config } from "dompurify";

/*
  HTML from outside, e.g. feed articles. Besides scripts and event handlers
  (removed by DOMPurify), nothing that can restyle, cover or pose as the app:
  no style sheets, inline styles, classes (e.g. `fixed inset-0`), ids or forms.
*/
const EXTERNAL_HTML: Config = {
  USE_PROFILES: { html: true },
  // the TeX of math as text, by `markMath`: MathML itself is not kept
  ADD_TAGS: ["math-inline", "math-display"],
  FORBID_TAGS: [
    "style",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "option",
  ],
  FORBID_ATTR: ["style", "class", "id", "autoplay"],
};

// links open outside the app, without access to it (HTML & SVG <a>)
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (
    node.tagName.toLowerCase() === "a" &&
    (node.hasAttribute("href") || node.hasAttribute("xlink:href"))
  ) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

/** Sanitize HTML from outside the app before rendering it. */
export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, EXTERNAL_HTML);
}

/*
  The nodes of a mind map, made by markmap from the note (raw HTML off): the
  classes and inline styles of KaTeX and highlight.js, with MathML and the
  SVG of KaTeX, but no scripts, style sheets, forms or frames.
*/
const MINDMAP_HTML: Config = {
  USE_PROFILES: { html: true, mathMl: true, svg: true },
  FORBID_TAGS: [
    "style",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "option",
    "foreignObject",
    "iframe",
  ],
  FORBID_ATTR: ["id", "autoplay"],
};

/** Sanitize the HTML of the nodes of a mind map, keeping math and code highlighting. */
export function sanitizeMindmapHtml(html: string): string {
  return DOMPurify.sanitize(html, MINDMAP_HTML);
}

/*
  A picture drawn by a plugin, e.g. a code block as SVG: shapes and their
  styles, ids for gradients and markers, but no scripts, no style sheets
  (they would restyle the app), no forms, no frames, nothing foreign.
*/
const PLUGIN_PICTURE: Config = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  FORBID_TAGS: [
    "style",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "option",
    "foreignObject",
    "iframe",
  ],
  FORBID_ATTR: ["autoplay"],
};

/** Sanitize the SVG or HTML drawn by a plugin; show it in a box that contains its layout (`contain: paint`). */
export function sanitizePluginPicture(html: string): string {
  return DOMPurify.sanitize(html, PLUGIN_PICTURE);
}
