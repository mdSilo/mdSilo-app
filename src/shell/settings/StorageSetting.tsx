import { useCallback, useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { useT } from "@/i18n";
import { Section, SECTION_ROW } from "@/ui/ui";
import {
  canExportToFolder,
  chooseAndRestoreBackup,
  exportBackup,
  exportToFolder,
  lastBackup,
} from "@/host/web/backup";
import { persistStorage } from "@/host/web/pwa";
import {
  clearAllData,
  formatBytes,
  storageStatus,
  type StorageStatus,
} from "@/host/web/siteData";

const run = (what: string, fn: () => Promise<unknown>) => () =>
  void fn().catch((e) => console.error(`Failed to ${what}:`, e));

/**
 * The web version keeps all in this browser: how much, whether the browser
 * may clear it, the backups, and clearing it all.
 */
export function StorageSetting() {
  const t = useT();
  const [status, setStatus] = useState<StorageStatus>();
  const [backedUp, setBackedUp] = useState<number | undefined | null>(null);
  const [denied, setDenied] = useState(false);

  const refresh = useCallback(async () => {
    setStatus(await storageStatus());
    setBackedUp(await lastBackup());
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const keep = async () => {
    const ok = await persistStorage();
    setDenied(!ok);
    await refresh();
  };

  const restore = async () => {
    const count = await chooseAndRestoreBackup();
    // the notes, issues and the library are loaded again
    if (count !== null) window.location.reload();
  };

  const clearAll = async () => {
    const ok = await ask(
      t(
        "Delete all the notes, books, feeds, fonts and settings kept in this browser? Back up first: this cannot be undone.",
      ),
      { title: t("Clear All Data") },
    );
    if (!ok) return;
    await clearAllData();
    window.location.reload();
  };

  const btn = "btn btn-sm";
  return (
    <Section title={t("Storage")}>
      <div className={`${SECTION_ROW} flex flex-col gap-2`}>
        {status?.usage !== undefined && status.quota ? (
          <span>
            {t("Used {used} of {quota}", {
              used: formatBytes(status.usage),
              quota: formatBytes(status.quota),
            })}
          </span>
        ) : null}
        {status?.usage !== undefined && status.quota ? (
          <progress
            className="w-full h-1.5 progress progress-primary"
            value={status.usage}
            max={status.quota}
            aria-hidden="true"
          />
        ) : null}
        <p
          className={`text-xs ${status?.persisted ? "text-base-content/70" : "text-warning"}`}
        >
          {status?.persisted
            ? t("Kept: the browser does not clear it when short of space.")
            : t(
                "Not kept: the browser may clear it when short of space, Safari after 7 days without a visit.",
              )}
          {denied && !status?.persisted
            ? ` ${t("The browser said no: install the app (Add to Home Screen) to keep it.")}`
            : null}
        </p>
        {status && !status.persisted && status.canPersist ? (
          <button
            type="button"
            className={`${btn} btn-primary self-start`}
            onClick={run("keep the data", keep)}
          >
            {t("Keep My Data")}
          </button>
        ) : null}
      </div>
      <div className={`${SECTION_ROW} flex flex-col gap-2`}>
        <p className="text-xs text-base-content/70">
          {backedUp === null
            ? null
            : backedUp === undefined
              ? t("Never backed up.")
              : t("Last backup: {date}", {
                  date: new Date(backedUp).toLocaleString(),
                })}
        </p>
        <div className="grid grid-cols-2 gap-2 [&>:last-child:nth-child(odd)]:col-span-2">
          <button
            type="button"
            className={btn}
            onClick={run("back up", async () => {
              await exportBackup();
              await refresh();
            })}
          >
            {t("Back Up (zip)")}
          </button>
          {canExportToFolder() ? (
            <button
              type="button"
              className={btn}
              onClick={run("back up to a folder", async () => {
                await exportToFolder();
                await refresh();
              })}
            >
              {t("Back Up to Folder")}
            </button>
          ) : null}
          <button
            type="button"
            className={btn}
            onClick={run("restore the backup", restore)}
          >
            {t("Restore Backup")}
          </button>
        </div>
      </div>
      <div className={SECTION_ROW}>
        <button
          type="button"
          className={`${btn} btn-error btn-outline w-full`}
          onClick={run("clear the data", clearAll)}
        >
          {t("Clear All Data")}
        </button>
      </div>
    </Section>
  );
}
