import { useCallback, useEffect, useRef, useState } from "react";
import { store, useStore } from "@/state/store";
import { useCurrentViewContext } from "@/state/useCurrentView";
import { BaseModal } from "@/ui/BaseModal";
import { Select, Spinner, Toggle } from "@/ui/ui";
import { openFilePath } from "@/workspace/open";
import { joinPath } from "@/workspace/util";
import { tk, useT } from "@/i18n";
import { syncInfo, syncSetup, type SyncInfo } from "./api";
import { syncWorkspace, useSyncState } from "./syncWorkspace";

type Props = {
  ws: string;
  isOpen: boolean;
  handleClose: () => void;
};

type Form = {
  url: string;
  username: string;
  token: string;
  authorName: string;
  authorEmail: string;
};

const formOf = (info?: SyncInfo): Form => ({
  url: info?.remoteUrl ?? "",
  username: info?.username ?? "",
  token: "",
  authorName: info?.authorName ?? "",
  authorEmail: info?.authorEmail ?? "",
});

const inputClass = "input input-sm w-full";

/** minutes between automatic syncs */
const INTERVALS: [number, string][] = [
  [0, tk("Never")],
  [5, tk("5 minutes")],
  [15, tk("15 minutes")],
  [30, tk("30 minutes")],
  [60, tk("Hour")],
];

/** Set up the sync of the workspace with a git remote, and sync. */
export default function SyncModal({ ws, isOpen, handleClose }: Props) {
  const t = useT();
  const { dispatch } = useCurrentViewContext();
  const { syncing, report, error, at, ws: syncedWs } = useSyncState();
  const syncSettings = useStore((state) => state.syncSettings);
  const setSyncSettings = useStore((state) => state.setSyncSettings);
  const [info, setInfo] = useState<SyncInfo>();
  const [form, setForm] = useState<Form>(formOf());
  const [forgetToken, setForgetToken] = useState(false);
  const [editing, setEditing] = useState(false);
  const [setupError, setSetupError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const refreshSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const next = await syncInfo(ws);
      if (seq !== refreshSeq.current) return;
      setInfo(next);
      setForm(formOf(next));
      setEditing(!next.isRepo || !next.remoteUrl);
    } catch (e) {
      if (seq !== refreshSeq.current) return;
      setSetupError(String(e));
    }
  }, [ws]);

  useEffect(() => {
    const seqRef = refreshSeq;
    if (isOpen) void refresh();
    return () => {
      seqRef.current++;
    };
  }, [isOpen, refresh]);
  // the count of changes, after a sync
  useEffect(() => {
    if (isOpen && !syncing && at) void refresh();
  }, [isOpen, syncing, at, refresh]);

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    setSaving(true);
    setSetupError(undefined);
    try {
      const next = await syncSetup(ws, {
        url: form.url,
        username: form.username,
        token: forgetToken ? "" : form.token || undefined,
        authorName: form.authorName,
        authorEmail: form.authorEmail,
      });
      setInfo(next);
      setForm(formOf(next));
      setForgetToken(false);
      setEditing(false);
    } catch (e) {
      setSetupError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const openNote = async (path: string) => {
    const file = joinPath(ws, path);
    await openFilePath(file, true);
    store.getState().setCurrentNoteId(file);
    dispatch({ view: "md", params: { noteId: file } });
    handleClose();
  };

  const ready = Boolean(info?.isRepo && info.remoteUrl);
  const lastReport = syncedWs === ws ? report : undefined;
  const lastError = syncedWs === ws ? error : undefined;

  return (
    <BaseModal
      title={t("Sync")}
      isOpen={isOpen}
      handleClose={handleClose}
      panelClassName="max-w-md"
    >
      <div className="flex flex-col gap-3 p-3 text-sm text-left bg-base-200">
        <p className="text-base-content/80">
          {t(
            "The workspace syncs as a git repository with a remote such as GitHub or Gitea, over HTTPS with a personal access token. Books sync only if chosen in the library.",
          )}
        </p>

        {ready && !editing ? (
          <div className="flex flex-col gap-1">
            <div className="break-all">
              <span className="text-base-content/70">{t("Remote:")} </span>
              {info?.remoteUrl}
              {info?.branch ? (
                <span className="text-base-content/70"> ({info.branch})</span>
              ) : null}
            </div>
            <div className="text-base-content/70">
              {info?.hasToken ? t("Token saved") : t("No token")} ·{" "}
              {t("{count} changed since the last sync", {
                count: info?.changes ?? 0,
              })}
            </div>
            <button
              className="self-start link link-primary text-xs"
              onClick={() => setEditing(true)}
            >
              {t("Change the remote")}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span>{t("Repository URL")}</span>
              <input
                className={inputClass}
                placeholder="https://github.com/me/notes.git"
                value={form.url}
                onChange={set("url")}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span>
                {t("Token")}{" "}
                {info?.hasToken ? (
                  <span className="text-base-content/70">
                    {t("(saved; empty to keep it)")}
                  </span>
                ) : null}
              </span>
              <input
                className={inputClass}
                type="password"
                autoComplete="off"
                placeholder={t(
                  "a personal access token, with write access to the repository",
                )}
                value={form.token}
                disabled={forgetToken}
                onChange={set("token")}
              />
            </label>
            {info?.hasToken ? (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={forgetToken}
                  onChange={(e) => setForgetToken(e.target.checked)}
                />
                {t("Forget the saved token")}
              </label>
            ) : null}
            <p className="text-xs text-base-content/70">
              {t(
                "The token is kept in the app data of this device, never in the workspace.",
              )}
            </p>
            <label className="flex flex-col gap-1">
              <span>
                {t("User name")}{" "}
                <span className="text-base-content/70">
                  {t("(if the host needs it with the token)")}
                </span>
              </span>
              <input
                className={inputClass}
                value={form.username}
                onChange={set("username")}
              />
            </label>
            <label className="flex flex-col flex-1 gap-1">
              <span>{t("Author(optional)")}</span>
              <input
                className={inputClass}
                placeholder={t("Name")}
                value={form.authorName}
                onChange={set("authorName")}
              />
            </label>
            <label className="flex flex-col flex-1 gap-1">
              <span>{t("Email(optional)")}</span>
              <input
                className={inputClass}
                placeholder="me@example.com"
                value={form.authorEmail}
                onChange={set("authorEmail")}
              />
            </label>
            {setupError ? (
              <div role="alert" className="text-error">
                {setupError}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              {ready ? (
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setEditing(false);
                    setForgetToken(false);
                    setForm(formOf(info));
                  }}
                >
                  {t("Cancel")}
                </button>
              ) : null}
              <button
                className="btn btn-sm btn-primary"
                disabled={!form.url.trim() || saving}
                onClick={save}
              >
                {t("Save")}
              </button>
            </div>
          </div>
        )}

        {ready && !editing ? (
          <button
            className="btn btn-sm btn-primary"
            disabled={syncing}
            onClick={() => void syncWorkspace(ws)}
          >
            {syncing ? <Spinner size="xs" color="neutral" /> : null}
            {syncing ? t("Syncing…") : t("Sync now")}
          </button>
        ) : null}

        {ready && !editing ? (
          <div className="flex flex-col gap-2 pt-2 border-t border-base-300">
            <span className="font-semibold">{t("Automatic sync")}</span>
            <Select
              label={t("Every")}
              value={String(syncSettings.interval)}
              onChange={(v) =>
                setSyncSettings({ ...syncSettings, interval: Number(v) })
              }
            >
              {INTERVALS.map(([minutes, name]) => (
                <option key={minutes} value={minutes}>
                  {t(name)}
                </option>
              ))}
            </Select>
            <Toggle
              label={t("When the app closes")}
              checked={syncSettings.onExit}
              onChange={(onExit) =>
                setSyncSettings({ ...syncSettings, onExit })
              }
            />
          </div>
        ) : null}

        {lastError ? (
          <div role="alert" className="break-words text-error">
            {lastError}
          </div>
        ) : null}
        {lastReport && !lastError ? (
          <div className="flex flex-col gap-1">
            <div className="text-base-content/70">
              {lastReport.pushed
                ? t("{count} changed from the remote, changes sent", {
                    count: lastReport.pulled.length,
                  })
                : t("{count} changed from the remote", {
                    count: lastReport.pulled.length,
                  })}
              {at ? ` · ${new Date(at).toLocaleTimeString()}` : ""}
            </div>
            {lastReport.conflicts.some((c) => c.copy) ? (
              <div className="flex flex-col gap-1">
                <div className="text-warning">
                  {t(
                    "Changed on both sides: the remote version is in the note, this device's beside it.",
                  )}
                </div>
                <ul className="flex flex-col gap-1">
                  {lastReport.conflicts
                    .filter((c) => c.copy)
                    .map((c) => (
                      <li key={c.path} className="break-all">
                        <FileLink path={c.path} open={openNote} />
                        {" ← "}
                        <FileLink path={c.copy!} open={openNote} />
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </BaseModal>
  );
}

/** A note opens on click; other files are only named. */
function FileLink({
  path,
  open,
}: {
  path: string;
  open: (path: string) => Promise<void>;
}) {
  if (!path.toLowerCase().endsWith(".md")) return <span>{path}</span>;
  return (
    <button className="link" onClick={() => void open(path)}>
      {path}
    </button>
  );
}
