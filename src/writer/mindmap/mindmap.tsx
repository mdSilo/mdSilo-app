import React, { useCallback, useEffect, useRef } from "react";
import { Transformer } from "markmap-lib";
import { Markmap } from "markmap-view";
import { writeFile } from "@/workspace/write";
import { normalizeSlash } from "@/workspace/util";
import { saveDilog } from "@/workspace/open";
import { sanitizeMindmapHtml } from "@/lib/sanitize";
import { useStore } from "@/state/store";
import "./mindmap.css";
import { useT } from "@/i18n";

type Props = {
  title: string;
  mdValue: string;
  initDir?: string;
  className?: string;
};

type MarkmapNode = {
  content: string;
  children?: MarkmapNode[];
  [key: string]: unknown;
};

let sharedTransformer: Transformer | null = null;
function getTransformer(): Transformer {
  if (!sharedTransformer) {
    sharedTransformer = new Transformer();
    // Disable raw HTML parsing so untrusted Markdown cannot inject tags/handlers
    (sharedTransformer as unknown as { md?: { set?: (o: { html: boolean }) => void } }).md?.set?.({
      html: false,
    });
  }
  return sharedTransformer;
}

function sanitizeTree<T extends MarkmapNode>(node: T): T {
  return {
    ...node,
    content: node.content ? sanitizeMindmapHtml(node.content) : "",
    ...(node.children ? { children: node.children.map(sanitizeTree) } : null),
  };
}

function safeMarkmapId(title: string): string {
  const slug = title
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug ? `mm-${slug}` : "mm-mindmap";
}

export function Mindmap(props: Props) {
  const t = useT();
  const { title, mdValue, initDir, className = "" } = props;
  const darkMode = useStore((state) => state.darkMode);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const markmapRef = useRef<Markmap | null>(null);

  useEffect(() => {
    if (!svgRef.current || !mdValue.trim()) {
      return;
    }

    const { root } = getTransformer().transform(mdValue);
    const cleanRoot = sanitizeTree(root as unknown as MarkmapNode) as unknown as typeof root;
    if (markmapRef.current && typeof markmapRef.current.setData === "function") {
      markmapRef.current.setData(cleanRoot);
    } else {
      markmapRef.current?.destroy();
      markmapRef.current = Markmap.create(
        svgRef.current,
        {
          id: safeMarkmapId(title),
          embedGlobalCSS: true,
        },
        cleanRoot,
      );
    }
  }, [mdValue, title]);

  useEffect(() => {
    return () => {
      markmapRef.current?.destroy();
      markmapRef.current = null;
    };
  }, []);

  const saveSVG = useCallback(async () => {
    const svgElement = svgRef.current;
    if (!svgElement || !initDir) return;
    const safeTitle =
      title
        .trim()
        .replace(/[\\/:*?"<>|]+/g, "-")
        .replaceAll(" ", "-") || "untitled";
    const fname = `${safeTitle}-mindmap.svg`;
    const dir = await saveDilog(fname);
    if (!dir) return;
    const clone = svgElement.cloneNode(true) as SVGSVGElement;
    const w = svgElement.clientWidth;
    const h = svgElement.clientHeight;
    if (w && h) {
      clone.setAttribute("viewBox", `0 0 ${w} ${h}`);
    }
    clone.setAttribute("style", "background-color:white");
    const saveDir = normalizeSlash(dir);
    await writeFile(saveDir, clone.outerHTML);
  }, [initDir, title]);

  return (
    <div
      className={`w-full h-full bg-base-200 ${darkMode ? "markmap-dark" : ""} ${className}`}
    >
      <svg
        id="mindmap"
        ref={svgRef}
        version="1.1"
        xmlns="http://www.w3.org/2000/svg"
        xmlnsXlink="http://www.w3.org/1999/xlink"
        width="100%"
      />
      <div className="flex items-center justify-center mt-2">
        <button className="text-xs hover:bg-base-content/15" onClick={saveSVG}>
          {t("SAVE RAW SVG")}
        </button>
      </div>
    </div>
  );
}
