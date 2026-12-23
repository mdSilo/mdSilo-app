const hasFiles = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** a file input takes the files dropped on it */
const isFileInput = (target: EventTarget | null) =>
  !!(target as Element | null)?.closest?.('input[type="file"]');

/**
 * Files dropped where nothing takes them: the browser would open them, in a
 * new tab or in place of the app. Those handled (the editor, the library, a
 * drawing) are left alone: it listens last, on the window, or the document of
 * a frame, whose events do not reach the window.
 * @returns to stop it
 */
export function ignoreStrayDrops(on: Window | Document): () => void {
  const over = (event: Event) => {
    const e = event as DragEvent;
    if (e.defaultPrevented || !hasFiles(e) || isFileInput(e.target)) return;
    e.preventDefault();
    // the cursor says that it can't be dropped here
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
  };
  const drop = (event: Event) => {
    const e = event as DragEvent;
    if (e.defaultPrevented || !hasFiles(e) || isFileInput(e.target)) return;
    e.preventDefault();
  };
  on.addEventListener("dragover", over);
  on.addEventListener("drop", drop);
  return () => {
    on.removeEventListener("dragover", over);
    on.removeEventListener("drop", drop);
  };
}
