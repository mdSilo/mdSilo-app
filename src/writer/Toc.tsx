import { useState } from "react";
import {
  TbCaretRight as IconCaretRight,
  TbPoint as IconPoint,
} from "react-icons/tb";
import { useT } from "@/i18n";

export type Heading = {
  title: string;
  level: number;
  id: string;
};

type Props = {
  headings: Heading[];
  metaInfo?: string;
  className?: string;
};

/** Scroll to the heading of an id nearest to an element: in its pane. */
export function scrollToHeading(from: Element, id: string): boolean {
  const selector = `[id="${CSS.escape(id)}"]`;
  for (let el = from.parentElement; el; el = el.parentElement) {
    const found = el.querySelector(selector);
    if (found) {
      found.scrollIntoView({ block: "start" });
      return true;
    }
  }
  return false;
}

export default function Toc(props: Props) {
  const t = useT();
  const { headings, metaInfo = "", className = "" } = props;
  const [showTOC, setShowTOC] = useState<boolean>(false);

  return (
    <>
      <button
        className="inline-flex items-center p-1 group"
        onClick={(e) => {
          e.stopPropagation();
          setShowTOC(!showTOC);
        }}
      >
        <IconCaretRight
          className={`mr-1 text-base-content/60 ${showTOC ? "rotate-90" : ""}`}
          size={16}
          fill="currentColor"
        />
        {t("Table of Contents")} {` ${metaInfo}`}
      </button>
      {showTOC && headings.length ? (
        <div className={`pb-4 border-b-2 border-base-300 ${className}`}>
          {headings.map((heading) => (
            <div
              key={heading.id}
              className="flex items-center select-none ms-link"
              style={{
                paddingLeft: `${heading.level * 12}px`,
                fontSize: `${Math.max((12 - heading.level) * 2, 16)}px`,
              }}
            >
              <IconPoint size={12} className="mr-1" fill="currentColor" />
              <a
                href={`#${heading.id}`}
                onClick={(e) => {
                  // the heading of this note: with a note beside, the other
                  // may have a heading of the same id, first in the page
                  if (scrollToHeading(e.currentTarget, heading.id))
                    e.preventDefault();
                }}
              >
                {heading.title}
              </a>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
