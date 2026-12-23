import { useRef, useState } from "react";
import { useT } from "@/i18n";
import { BaseModal } from "@/ui/BaseModal";
import {
  resolveConflict,
  type ConflictChoice,
} from "@/workspace/outsideChanges";
import { useNoteConflicts } from "@/workspace/savedText";

/**
 * Asks which text of a note to keep, edited here and changed by another
 * program at the same time. Closed without a choice, both are kept.
 */
export default function NoteConflictPrompt() {
  const t = useT();
  const path = useNoteConflicts((s) => Object.keys(s.conflicts)[0]);
  const [busy, setBusy] = useState(false);
  // at once, not at the next render: a click outside closes twice
  const choosing = useRef(false);
  const [error, setError] = useState("");

  const choose = async (choice: ConflictChoice) => {
    if (!path || choosing.current) return;
    choosing.current = true;
    setBusy(true);
    setError("");
    try {
      await resolveConflict(path, choice);
    } catch (e) {
      setError(String(e));
    } finally {
      choosing.current = false;
      setBusy(false);
    }
  };

  const choices: [ConflictChoice, string][] = [
    ["both", t("Keep both: my version as a copy")],
    ["mine", t("Keep my version")],
    ["theirs", t("Use the version of the file")],
  ];
  return (
    <BaseModal
      title={t("The note was changed by another program")}
      isOpen={Boolean(path)}
      handleClose={() => void choose("both")}
    >
      <div className="flex flex-col justify-center px-6">
        <p className="text-sm text-center text-base-content/70 break-words">
          {t(
            "{name} has edits not saved here, and its file was changed meanwhile.",
            { name: path?.split("/").pop() ?? "" },
          )}
        </p>
        {choices.map(([choice, label]) => (
          <button
            key={choice}
            type="button"
            className="mt-2 font-bold pop-btn"
            disabled={busy}
            onClick={() => void choose(choice)}
          >
            {label}
          </button>
        ))}
        {error ? <p className="mt-2 text-sm text-error">{error}</p> : null}
      </div>
    </BaseModal>
  );
}
