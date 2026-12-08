import { useState } from "react";
import { BaseModal } from "@/ui/BaseModal";
import { createDirRecursive, joinPaths } from "@/workspace/util";
import { invalidName } from "@/workspace/renamePath";
import { useT } from "@/i18n";

type Props = {
  dirPath: string;
  isOpen: boolean;
  handleClose: () => void;
};

export default function DirNewModal(props: Props) {
  const t = useT();
  const { dirPath, isOpen, handleClose } = props;
  const [inputText, setInputText] = useState("");
  const [error, setError] = useState("");

  // a single folder, in this folder: no path, nothing hidden or reserved
  const create = async () => {
    const name = inputText.trim();
    const bad = invalidName(name);
    if (bad) {
      setError(bad);
      return;
    }
    const newDir = await joinPaths(dirPath, [name]);
    await createDirRecursive(newDir);
    setInputText("");
    setError("");
    handleClose();
  };

  return (
    <BaseModal
      title={t("Create New Subfolder")}
      isOpen={isOpen}
      handleClose={handleClose}
    >
      <form
        className="flex flex-col justify-center px-6"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <p className="text-sm text-center">{dirPath}</p>
        <div className={`flex flex-col flex-1 overflow-y-auto`}>
          <input
            type="text"
            className="block py-1 mx-4 my-2 bg-base-200 border-base-300 rounded-sm"
            placeholder={t("New subfolder name")}
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              setError("");
            }}
            aria-invalid={Boolean(error)}
            autoFocus
          />
          {error && (
            <p role="alert" className="mx-4 text-xs text-error">
              {error}
            </p>
          )}
        </div>
        <button type="submit" className="mt-4 font-bold pop-btn">
          {t("Create Subfolder")}
        </button>
      </form>
    </BaseModal>
  );
}
