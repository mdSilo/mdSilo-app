import type { ReactNode } from "react";
import { TbChevronRight } from "react-icons/tb";
import { useStore } from "@/state/store";
import { AlphaBadge } from "@/ui/AlphaBadge";
import {
  STARTUP_VIEWS,
  type OpenOnStartup,
  type SideMenuOrientation,
  type StartupView,
} from "@/state/userSettings";
import { Section, SECTION_ROW, Select, Toggle } from "@/ui/ui";
import { BaseModal } from "@/ui/BaseModal";
import { isTauri, isWeb } from "@/workspace/util";
import { allCustomThemes } from "@/custom/themes";
import { LANGUAGES, SYSTEM_LANGUAGE, useT } from "@/i18n";
import { ThemeSelect } from "./ThemeEditorModal";
import { StorageSetting } from "./StorageSetting";

const isSideMenuOrientation = (value: string): value is SideMenuOrientation =>
  value === "auto" || value === "vertical" || value === "horizontal";

const isOpenOnStartup = (value: string): value is OpenOnStartup =>
  value === "previous" || value === "pinned" || value === "none";

const isStartupView = (value: string): value is StartupView =>
  STARTUP_VIEWS.some(([view]) => view === value);

type Props = {
  isOpen: boolean;
  handleClose: () => void;
};

/**
 * The settings of the whole app. The editor, the reader and the feed reader
 * have their own settings, in their views.
 */
export default function SettingsModal({ isOpen, handleClose }: Props) {
  const t = useT();
  const setIsPluginsOpen = useStore((state) => state.setIsPluginsOpen);

  const setThemeEditing = useStore((state) => state.setThemeEditing);
  const theme = useStore((state) => state.theme);
  const customThemes = useStore((state) => state.customThemes);
  const workspaceThemes = useStore((state) => state.workspaceThemes);
  const current = allCustomThemes({ customThemes, workspaceThemes }).find(
    (t) => `user-${t.id}` === theme,
  );
  // the editor of a theme, in a dialog of its own in place of this one
  const editTheme = (id: string) => {
    handleClose();
    setThemeEditing(id);
  };
  const setIsFontsOpen = useStore((state) => state.setIsFontsOpen);
  const setIsDictionariesOpen = useStore(
    (state) => state.setIsDictionariesOpen,
  );
  const setIsAiSettingsOpen = useStore((state) => state.setIsAiSettingsOpen);
  const setIsCorsProxyOpen = useStore((state) => state.setIsCorsProxyOpen);
  const setIsSharingSettingsOpen = useStore(
    (state) => state.setIsSharingSettingsOpen,
  );
  const sideMenuOrientation = useStore((state) => state.sideMenuOrientation);
  const setSideMenuOrientation = useStore(
    (state) => state.setSideMenuOrientation,
  );
  const openOnStartup = useStore((state) => state.openOnStartup);
  const setOpenOnStartup = useStore((state) => state.setOpenOnStartup);
  const language = useStore((state) => state.language);
  const setLanguage = useStore((state) => state.setLanguage);
  const startupView = useStore((state) => state.startupView);
  const setStartupView = useStore((state) => state.setStartupView);
  const checkForUpdates = useStore((state) => state.checkForUpdates);
  const setCheckForUpdates = useStore((state) => state.setCheckForUpdates);

  const row = `${SECTION_ROW} flex flex-col justify-center`;
  return (
    <BaseModal
      title={t("Settings")}
      isOpen={isOpen}
      handleClose={handleClose}
      scrollBody
    >
      <div className="flex flex-col gap-4 p-1 py-2 text-sm text-left">
        <Section title={t("Appearance")}>
          <div className={row}>
            <Select
              label={t("Language")}
              value={language}
              onChange={setLanguage}
            >
              <option value={SYSTEM_LANGUAGE}>{t("Follow System")}</option>
              {LANGUAGES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
          <div className={`${row} gap-2`}>
            <ThemeSelect />
            <div className="flex justify-end gap-2">
              {current ? (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => editTheme(current.id)}
                >
                  {t("Edit Theme")}
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => editTheme("new")}
              >
                {t("New Theme")}
              </button>
            </div>
          </div>
          <div className={row}>
            <Select
              label={t("Side Menu Orientation")}
              value={sideMenuOrientation}
              onChange={(value) => {
                if (isSideMenuOrientation(value)) setSideMenuOrientation(value);
              }}
            >
              <option value="auto">{t("Auto (responsive)")}</option>
              <option value="vertical">{t("Vertical")}</option>
              <option value="horizontal">{t("Horizontal")}</option>
            </Select>
          </div>
        </Section>
        <Section title={t("Startup")}>
          <div className={row}>
            <Select
              label={t("Open on Startup")}
              value={openOnStartup}
              onChange={(value) => {
                if (isOpenOnStartup(value)) setOpenOnStartup(value);
              }}
            >
              <option value="previous">{t("Previous Folder")}</option>
              <option value="pinned">{t("Pinned Folder")}</option>
              <option value="none">{t("Nothing")}</option>
            </Select>
          </div>
          <div className={row}>
            <Select
              label={t("View on Startup")}
              value={startupView}
              onChange={(value) => {
                if (isStartupView(value)) setStartupView(value);
              }}
            >
              {STARTUP_VIEWS.map(([view, name]) => (
                <option key={view} value={view}>
                  {t(name)}
                </option>
              ))}
            </Select>
          </div>
          {isTauri && !isWeb ? (
            <div className={row}>
              <Toggle
                label={t("Check for Updates on Startup")}
                checked={checkForUpdates}
                onChange={setCheckForUpdates}
              />
            </div>
          ) : null}
        </Section>
        <Section title={t("More")}>
          <SettingsLink
            label={t("Fonts")}
            action={t("Manage Fonts")}
            onClick={() => {
              handleClose();
              setIsFontsOpen(true);
            }}
          />
          <SettingsLink
            label={t("Dictionaries")}
            action={t("Manage Dictionaries")}
            onClick={() => {
              handleClose();
              setIsDictionariesOpen(true);
            }}
          />
          <SettingsLink
            label={
              <span className="flex items-center gap-1">
                {t("AI")}
                <AlphaBadge />
              </span>
            }
            action={t("Manage AI Providers")}
            onClick={() => {
              handleClose();
              setIsAiSettingsOpen(true);
            }}
          />
          {isTauri ? (
            <SettingsLink
              label={t("Plugins")}
              action={t("Manage Plugins")}
              onClick={() => {
                handleClose();
                setIsPluginsOpen(true);
              }}
            />
          ) : null}
          {isTauri && !isWeb ? (
            <SettingsLink
              label={
                <span className="flex items-center gap-1">
                  {t("Sharing")}
                  <AlphaBadge testId="sharing-alpha" />
                </span>
              }
              action={t("Share books with other devices")}
              onClick={() => {
                handleClose();
                setIsSharingSettingsOpen(true);
              }}
            />
          ) : null}
          {isWeb ? (
            <SettingsLink
              label={t("CORS Proxy")}
              action={t("Set Proxy")}
              onClick={() => {
                handleClose();
                setIsCorsProxyOpen(true);
              }}
            />
          ) : null}
        </Section>
        {isWeb ? <StorageSetting /> : null}
        <p className="px-1 text-xs text-base-content/60">
          {t(
            "The editor, the reader and the feed reader have their own settings, in their views; the fonts added in Fonts show in their font lists.",
          )}
        </p>
      </div>
    </BaseModal>
  );
}

/** A row of the settings that opens a dialog of its own: the whole row is the button */
function SettingsLink({
  label,
  action,
  onClick,
}: {
  label: ReactNode;
  action: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={action}
      className={`${SECTION_ROW} flex items-center justify-between gap-2 w-full text-left first:rounded-t-box last:rounded-b-box hover:bg-base-200 active:bg-base-300 focus-visible:outline-2 focus-visible:outline-primary`}
      onClick={onClick}
    >
      <span className="min-w-0">{label}</span>
      <span className="flex items-center gap-1 text-xs text-base-content/60 shrink-0">
        {action}
        <TbChevronRight size={16} aria-hidden="true" />
      </span>
    </button>
  );
}
