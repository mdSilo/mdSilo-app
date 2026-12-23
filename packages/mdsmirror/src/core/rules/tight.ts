// A reference of a footnote, `[^1]`: its `^` does not start a superscript
const FOOTNOTE = /\[\^[^\s[\]^]+\]/y;

const isFootnote = (src: string, pos: number) => {
  if (src[pos - 1] !== "[") return false;
  FOOTNOTE.lastIndex = pos - 1;
  return FOOTNOTE.test(src);
};

const isEscaped = (src: string, pos: number) => {
  let start = pos;
  while (src[start - 1] === "\\") start--;
  return (pos - start) % 2 === 1;
};

/**
 * Whether the `^` at `pos` may open or close a superscript: there is another
 * one after or before it, with no whitespace between but escaped, `x^a\ b^`.
 * As in Pandoc: there is none in `x^2 + y^2`.
 */
export function tightDelim(src: string, pos: number, max = src.length) {
  if (isFootnote(src, pos)) return { open: false, close: false };

  const reaches = (step: 1 | -1) => {
    for (let i = pos + step; i >= 0 && i < max; i += step) {
      const isDelim = src[i] === src[pos] && !isFootnote(src, i);
      if ((isDelim || /\s/.test(src[i])) && !isEscaped(src, i)) {
        return isDelim && i !== pos + step;
      }
    }
    return false;
  };
  return { open: reaches(1), close: reaches(-1) };
}
