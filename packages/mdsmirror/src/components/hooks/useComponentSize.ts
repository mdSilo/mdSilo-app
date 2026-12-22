import * as React from "react";

type Size = { width: number; height: number };

/** The size of the element, kept up to date */
export default function useComponentSize(
  ref: React.RefObject<HTMLElement | null>
): Size {
  const [size, setSize] = React.useState<Size>({ width: 0, height: 0 });

  React.useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, [ref]);

  return size;
}
