import { useEffect, useRef } from "react";
import { imageExtensions } from "@/lib/file-extensions";
import { getFileExt } from "@/workspace/process";
import { isTauri } from "@/workspace/util";

const isImagePath = (path: string) =>
  imageExtensions.includes(getFileExt(path).toLowerCase());

/**
 * The image files of the device dropped on the element, on the desktop: the
 * webview takes them, the page is told only their paths. On the web the editor
 * gets them itself.
 */
export function useImageDrop(
  target: React.RefObject<HTMLElement | null>,
  onDrop: (paths: string[], at: { left: number; top: number }) => void,
) {
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let gone = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent(({ payload }) => {
          if (payload.type !== "drop") return;
          // said to be in physical pixels: so only on Windows
          const scale = navigator.platform.startsWith("Win")
            ? window.devicePixelRatio || 1
            : 1;
          const left = payload.position.x / scale;
          const top = payload.position.y / scale;
          const on = document.elementFromPoint(left, top);
          if (!on || !target.current?.contains(on)) return;
          const images = payload.paths.filter(isImagePath);
          if (images.length) onDropRef.current(images, { left, top });
        }),
      )
      .then((fn) => {
        if (gone) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      unlisten?.();
    };
  }, [target]);
}
