import { useEffect, useRef } from "react";
import isHotkey from "is-hotkey";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/**
 mod+n: new note
 mod+p: new page(item)  // reserve
 mod+s: save note  // reserve
 Esc, esc  quite
 ...
**/
export default function useHotkeys(
  hotkeys: { hotkey: string; callback: () => void }[],
) {
  const ref = useRef(hotkeys);
  ref.current = hotkeys;
  useEffect(() => {
    const handleKeyboardShortcuts = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const editable = isEditableTarget(event.target);
      for (const { hotkey, callback } of ref.current) {
        if (
          editable &&
          !/\b(mod|ctrl|meta|alt)\+/i.test(hotkey) &&
          !/^esc(ape)?$/i.test(hotkey.trim())
        ) {
          continue;
        }
        if (isHotkey(hotkey, event)) {
          event.preventDefault();
          callback();
        }
      }
    };
    document.addEventListener("keydown", handleKeyboardShortcuts);
    return () =>
      document.removeEventListener("keydown", handleKeyboardShortcuts);
  }, []);
}
