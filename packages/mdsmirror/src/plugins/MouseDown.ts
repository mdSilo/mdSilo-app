import { Plugin } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import Extension from "../core/Extension";

/**
 * Focus the editor where it is scrolled to: WebKit scrolls to the selection
 * before, wherever it is, even with `preventScroll`.
 */
function focusInPlace(view: EditorView) {
  const scrolled: { el: Element; top: number; left: number }[] = [];
  for (let el: Element | null = view.dom; el; el = el.parentElement) {
    scrolled.push({ el, top: el.scrollTop, left: el.scrollLeft });
  }
  view.dom.focus({ preventScroll: true });
  for (const { el, top, left } of scrolled) {
    if (el.scrollTop !== top) el.scrollTop = top;
    if (el.scrollLeft !== left) el.scrollLeft = left;
  }
}

/**
 * Since prosemirror-view 1.43 the editor selects with the mouse by itself: on
 * a mousedown it takes the focus and prevents the default. That is not for the
 * fields drawn in it (the languages of a code block, the box of a task): the
 * list of a <select> would not open. And the page must not jump away from what
 * is clicked as the editor gets the focus.
 */
export default class MouseDown extends Extension {
  get name() {
    return "mouse-down";
  }

  get plugins() {
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            mousedown: (view, event) => {
              if (
                event.target instanceof Element &&
                event.target.closest("select, input, textarea")
              ) {
                // not for the editor, and its default is kept
                return true;
              }
              if (event.button === 0 && view.editable && !view.hasFocus()) {
                focusInPlace(view);
              }
              return false;
            },
          },
        },
      }),
    ];
  }
}
