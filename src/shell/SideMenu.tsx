import {
  createContext,
  type ReactNode,
  useEffect,
  useMemo,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  TbMenu2,
  TbDna,
  TbSparkles,
  TbCalendar,
  TbFeather,
  TbBrush,
  TbAppWindow,
  TbFolderPlus,
  TbFileText,
  TbDeviceFloppy,
  TbFileImport,
  TbRss,
  TbSettings,
  TbLayoutKanban,
  TbCircleDot,
  TbInfoCircle,
  TbHeadphones,
  TbCurrentLocation,
  TbDatabaseExport,
  TbDatabaseImport,
  TbBook,
  TbBooks,
  TbEraser,
  TbWorldUpload,
  TbPuzzle,
  TbDeviceMobileDown,
  TbRefresh,
} from "react-icons/tb";
import { MdFolderOpen } from "react-icons/md";
import { Menu, MenuButton, MenuItems } from "@headlessui/react";
import { usePopper } from "react-popper";
import { useCurrentViewContext } from "@/state/useCurrentView";
import { PluginIcon } from "@/plugins/PluginIcon";
import useHotkeys from "@/lib/hooks/useHotkeys";
import {
  onOpenFile,
  onListDir,
  onSave,
  openJsonFile,
} from "@/workspace/useOpen";
import { isTauri, isWeb } from "@/workspace/util";
import { flushBeforeExit } from "@/shell/flushAll";
import { useStore } from "@/state/store";
import type { SideMenuOrientation } from "@/state/userSettings";
import useIsMobile, { isMobileWidth } from "@/lib/hooks/useIsMobile";
import { ViewAction } from "@/state/viewReducer";
import Dropdown, { DropdownItem } from "@/ui/Dropdown";
import { Tooltip } from "@/ui/ui";
import Portal from "@/ui/Portal";
import Logo from "@/ui/Logo";
import SyncButton from "@/sync/SyncButton";
import { isPublishAvailable, usePublishUi } from "@/publish/publish";
import { usePlayer } from "@/player/playerStore";
import { useTTS } from "@/reader/tts/tts";
import { pluginViews } from "@/plugins/registry";
import { pluginCommands, runCommand } from "@/plugins/commands";
import { useTrustedVersion } from "@/plugins/trusted";
import { installApp, isIos, isStandalone, usePwa } from "@/host/web/pwa";
import { showMessage } from "@/host/web/browser";
import { chooseAndRestoreBackup } from "@/host/web/backup";
import { useT } from "@/i18n";
import { newDrawing } from "@/draw/open";
import { canOpenDrawingWindow } from "@/draw/window";

const SideMenuOrientationContext = createContext<SideMenuOrientation>("auto");

const useIsHorizontalMenu = () => {
  const orientation = useContext(SideMenuOrientationContext);
  const mobile = useIsMobile();
  return orientation === "horizontal" || (orientation === "auto" && mobile);
};

const useTooltipPlacement = () => (useIsHorizontalMenu() ? "top" : "right");

export default function SideMenu() {
  const currentView = useCurrentViewContext();
  const viewTy = currentView.state.view;
  const dispatch = currentView.dispatch;

  const dispatchView = useCallback(
    (view: ViewAction) => dispatch(view),
    [dispatch],
  );

  const currentDir = useStore((state) => state.currentDir);
  // books are in the workspace layout only
  const hasReading = useStore((state) => state.layout === "workspace");
  // the book last read in the workspace, to go back to
  const lastBook = useStore((state) =>
    state.initDir ? state.lastBooks[state.initDir] : undefined,
  );

  const hotkeys = useMemo(
    () => [
      {
        hotkey: "mod+shift+r",
        callback: () => dispatchView({ view: "feed" }),
      },
      {
        hotkey: "mod+shift+g",
        callback: () => dispatchView({ view: "graph" }),
      },
      {
        hotkey: "mod+shift+c",
        callback: () => dispatchView({ view: "chronicle" }),
      },
      {
        hotkey: "mod+shift+t",
        // the Task view became the Tasks tab of Issues
        callback: () => dispatchView({ view: "issues", tab: "tasks" }),
      },
      // Projects replaced the Kanban board and keep its hotkey
      {
        hotkey: "mod+shift+k",
        callback: () => dispatchView({ view: "project" }),
      },
      {
        hotkey: "mod+shift+i",
        callback: () => dispatchView({ view: "issues" }),
      },
      {
        hotkey: "mod+shift+l",
        callback: () => dispatchView({ view: "library" }),
      },
      {
        hotkey: "mod+shift+b",
        callback: () => {
          if (hasReading && lastBook)
            dispatchView({ view: "book", path: lastBook });
        },
      },
      // New Drawing, as Ctrl/⌘+N is New Writing
      {
        hotkey: "alt+n",
        callback: () => {
          if (currentDir) void newDrawing(dispatch, "auto");
        },
      },
    ],
    [dispatchView, dispatch, currentDir, hasReading, lastBook],
  );
  useHotkeys(hotkeys);
  const orientation = useStore((state) => state.sideMenuOrientation);
  const mobile = useIsMobile();
  const isHorizontal =
    orientation === "horizontal" || (orientation === "auto" && mobile);
  // a phone, "auto": the menu is a dropdown in the bar of the view (ViewMenu),
  // the hotkeys above stay
  const inView = orientation === "auto" && mobile;
  // a row on top: the buttons scroll sideways when they do not fit (a phone),
  // the bottom section (player, sync, settings) stays at the end; a column
  // scrolls down, e.g. on a phone held sideways
  const menuClassName = isHorizontal
    ? "flex flex-row items-center w-full min-w-0 shrink-0 px-1 bg-base-200"
    : "flex flex-col h-full pb-3 bg-base-200";
  const buttonsClassName = isHorizontal
    ? "flex flex-row items-center flex-1 min-w-0 overflow-x-auto no-scrollbar"
    : "flex flex-col flex-1 min-h-0 overflow-y-auto no-scrollbar";
  const bottomClassName = isHorizontal ? "shrink-0 ml-auto" : "shrink-0";
  if (inView) return null;

  return (
    <SideMenuOrientationContext.Provider value={orientation}>
      <div className={menuClassName}>
        <div className={buttonsClassName} id="side-menu-btns">
          <LogoMenu />
          <OpenButton />
          <FeedButton
            viewTy={viewTy}
            onDispatch={() => dispatchView({ view: "feed" })}
          />
          {hasReading ? (
            <LibraryButton
              viewTy={viewTy}
              onDispatch={() => dispatchView({ view: "library" })}
            />
          ) : null}
          {hasReading && lastBook ? (
            <BookButton
              viewTy={viewTy}
              path={lastBook}
              onDispatch={() => dispatchView({ view: "book", path: lastBook })}
            />
          ) : null}
          {currentDir ? (
            <>
              <NewButton />
              <IssuesButton
                viewTy={viewTy}
                onDispatch={() => dispatchView({ view: "issues" })}
              />
              <ProjectButton
                viewTy={viewTy}
                onDispatch={() => dispatchView({ view: "project" })}
              />
              <ChronButton
                viewTy={viewTy}
                onDispatch={() => dispatchView({ view: "chronicle" })}
              />
              <GraphButton
                viewTy={viewTy}
                onDispatch={() => dispatchView({ view: "graph" })}
              />
            </>
          ) : null}
          <ChatButton />
          {isTauri ? (
            <PluginsButton
              viewTy={viewTy}
              hasWorkspace={Boolean(currentDir)}
              onDispatch={dispatchView}
            />
          ) : null}
          <FileButton />
        </div>
        <div className={bottomClassName}>
          <BottomSection />
        </div>
      </div>
    </SideMenuOrientationContext.Provider>
  );
}

const LogoMenu = () => {
  const isHorizontal = useIsHorizontalMenu();
  const tooltipPlacement = useTooltipPlacement();

  return (
    <Dropdown
      buttonChildren={
        <Logo width={24} height={24} wrapperClassName="text-center p-1.5" />
      }
      buttonClassName="block focus:outline-hidden"
      itemsClassName="w-56"
      placement={isHorizontal ? "bottom-start" : "right-start"}
      tooltipContent="mdSilo"
      tooltipPlacement={tooltipPlacement}
    >
      <AppMenuItems />
    </Dropdown>
  );
};

/** Reload the app, e.g. when it got stuck: what waits to be saved is written first. */
async function reloadApp() {
  try {
    await flushBeforeExit();
  } catch (e) {
    console.error("Failed to save before reloading:", e);
  }
  window.location.reload();
}

/** The items of the logo menu: settings, about the app, install it. */
export function AppMenuItems({ settings = true }: { settings?: boolean }) {
  const t = useT();
  const setIsSidebarOpen = useStore((state) => state.setIsSidebarOpen);
  const setIsSettingsOpen = useStore((state) => state.setIsSettingsOpen);
  const setIsAboutOpen = useStore((state) => state.setIsAboutOpen);
  // the web version: as an app of its own, offline and on the home screen
  const canInstall = usePwa((s) => s.canInstall);
  const iosHint = isWeb && !canInstall && isIos() && !isStandalone();

  return (
    <>
      {settings ? (
        <DropdownItem
          onClick={() => {
            if (isMobileWidth()) {
              setIsSidebarOpen(false);
            }
            setIsSettingsOpen(true);
          }}
        >
          <TbSettings size={18} className="mr-1" />
          <span>{t("Settings")}</span>
        </DropdownItem>
      ) : null}
      <DropdownItem
        className={settings ? "border-t border-base-300" : ""}
        onClick={() => setIsAboutOpen(true)}
      >
        <TbInfoCircle size={18} className="mr-1" />
        <span>{t("About")}</span>
      </DropdownItem>
      <DropdownItem onClick={reloadApp}>
        <TbRefresh size={18} className="mr-1" />
        <span>{t("Reload App")}</span>
      </DropdownItem>
      {isWeb && canInstall ? (
        <DropdownItem
          className="border-t border-base-300"
          onClick={() => void installApp()}
        >
          <TbDeviceMobileDown size={18} className="mr-1" />
          <span>{t("Install App")}</span>
        </DropdownItem>
      ) : null}
      {iosHint ? (
        <DropdownItem
          className="border-t border-base-300"
          onClick={() =>
            showMessage(
              t("Install mdSilo"),
              t(
                "In Safari, tap Share, then Add to Home Screen. It opens as an app, works offline, and Safari keeps its files.",
              ),
            )
          }
        >
          <TbDeviceMobileDown size={18} className="mr-1" />
          <span>{t("Add to Home Screen")}</span>
        </DropdownItem>
      ) : null}
      {!isWeb && (
        <DropdownItem
          onClick={async () => {
            const dir_path = await invoke<string>("create_mdsilo_dir");
            await invoke("open_url", { url: dir_path });
          }}
        >
          <TbCurrentLocation size={18} className="mr-1" />
          <span>{t("Local mdsilo")}</span>
        </DropdownItem>
      )}
    </>
  );
}

const btnClass = "title flex items-center text-lg p-1.5";
const btnIconClass = "shrink-0 mx-px text-base-content/70";

type MenuItemProps = {
  isHighlighted?: boolean;
  onClick?: () => void;
  children: ReactNode;
};

const MenuItem = ({ isHighlighted, onClick, children }: MenuItemProps) => {
  const isHorizontal = useIsHorizontalMenu();
  // a tint plus an accent bar on the edge facing the content
  const highlightClass = isHorizontal
    ? "bg-primary/20 shadow-[inset_0_-2px_0_var(--color-primary)]"
    : "bg-primary/20 shadow-[inset_2px_0_0_var(--color-primary)]";

  return (
    <div
      className={`text-base-content ${isHighlighted ? highlightClass : "hover:bg-base-content/10"}`}
      onClick={onClick}
    >
      {children}
    </div>
  );
};

const OpenButton = () => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const setIsSidebarOpen = useStore((state) => state.setIsSidebarOpen);
  const isSidebarOpen: boolean = useStore((state) => state.isSidebarOpen);

  return (
    <MenuItem isHighlighted={isSidebarOpen}>
      <Tooltip content={t("Explorer (Alt+X)")} placement={tooltipPlacement}>
        <button
          aria-label={t("Explorer")}
          className={btnClass}
          onClick={() => setIsSidebarOpen(!isSidebarOpen)}
        >
          <TbMenu2 size={22} className={btnIconClass} />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

/**
 * New: a writing or a drawing. The drawing opens beside the note or book
 * shown, else alone; or in a window of its own (desktop).
 */
const NewButton = () => {
  const t = useT();
  const isHorizontal = useIsHorizontalMenu();
  const tooltipPlacement = useTooltipPlacement();
  const { dispatch } = useCurrentViewContext();
  const setIsSidebarOpen = useStore((state) => state.setIsSidebarOpen);
  const setIsFindOrCreateModalOpen = useStore(
    (state) => state.setIsFindOrCreateModalOpen,
  );
  const isFindOrCreateModalOpen = useStore(
    (state) => state.isFindOrCreateModalOpen,
  );
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [popperElement, setPopperElement] = useState<HTMLElement | null>(null);
  const { styles, attributes } = usePopper(btnRef.current, popperElement, {
    placement: isHorizontal ? "bottom-start" : "right-start",
  });

  const onNewWriting = useCallback(() => {
    if (isMobileWidth()) {
      setIsSidebarOpen(false);
    }
    setIsFindOrCreateModalOpen((isOpen) => !isOpen);
  }, [setIsSidebarOpen, setIsFindOrCreateModalOpen]);

  return (
    <MenuItem isHighlighted={isFindOrCreateModalOpen}>
      <Menu>
        {({ open }) => (
          <>
            <MenuButton
              ref={btnRef}
              aria-label={t("New")}
              className="hover:bg-base-content/10"
            >
              <Tooltip
                content={t("New Writing or Drawing")}
                placement={tooltipPlacement}
                // not over the menu it opens
                disabled={open}
              >
                <span className={btnClass}>
                  <TbFeather
                    size={22}
                    className="shrink-0 mx-px text-primary"
                  />
                </span>
              </Tooltip>
            </MenuButton>
            {open && (
              <Portal>
                <MenuItems
                  ref={setPopperElement}
                  className="z-20 w-56 overflow-hidden bg-base-200 rounded-sm shadow-popover focus:outline-hidden"
                  static
                  style={styles.popper}
                  {...attributes.popper}
                >
                  <DropdownItem onClick={onNewWriting}>
                    <TbFeather size={18} className="mr-1 text-primary" />
                    <span className="flex-1">{t("New Writing")}</span>
                    <kbd className="text-xs text-base-content/50">Ctrl/⌘+N</kbd>
                  </DropdownItem>
                  <DropdownItem
                    onClick={() => void newDrawing(dispatch, "auto")}
                  >
                    <TbBrush size={18} className="mr-1 text-teal-600" />
                    <span className="flex-1">{t("New Drawing")}</span>
                    <kbd className="text-xs text-base-content/50">Alt+N</kbd>
                  </DropdownItem>
                  {canOpenDrawingWindow ? (
                    <DropdownItem
                      onClick={() => void newDrawing(dispatch, "window")}
                    >
                      <TbAppWindow size={18} className="mr-1 text-teal-600" />
                      <span>{t("New Drawing in a Window")}</span>
                    </DropdownItem>
                  ) : null}
                </MenuItems>
              </Portal>
            )}
          </>
        )}
      </Menu>
    </MenuItem>
  );
};

type ButtonProps = {
  viewTy: string;
  onClick?: () => void;
  onDispatch: () => void;
};

const FeedButton = (props: ButtonProps) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, onClick, onDispatch } = props;

  const setIsSidebarOpen = useStore((state) => state.setIsSidebarOpen);

  const onViewFeed = useCallback(() => {
    setIsSidebarOpen(false);
    onDispatch();
  }, [setIsSidebarOpen, onDispatch]);

  return (
    <MenuItem isHighlighted={viewTy === "feed"} onClick={onClick}>
      <Tooltip
        content={t("Feed Reader (Ctrl/⌘+Shift+R)")}
        placement={tooltipPlacement}
      >
        <button className={btnClass} onClick={onViewFeed}>
          <TbRss size={22} className="shrink-0 mx-px text-orange-600" />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

const LibraryButton = (props: ButtonProps) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, onClick, onDispatch } = props;

  return (
    <MenuItem
      isHighlighted={viewTy === "library" || viewTy === "vocabulary"}
      onClick={onClick}
    >
      <Tooltip
        content={t("Library (Ctrl/⌘+Shift+L)")}
        placement={tooltipPlacement}
      >
        <button className={btnClass} onClick={onDispatch}>
          <TbBooks size={22} className="shrink-0 mx-px text-base-content/70" />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

/** Back to the book last read, where it was left. */
const BookButton = (props: ButtonProps & { path: string }) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, path, onClick, onDispatch } = props;
  const name = path.split("/").pop() ?? path;

  return (
    <MenuItem isHighlighted={viewTy === "book"} onClick={onClick}>
      <Tooltip
        // i18n-ignore: the name of the book
        content={`${name} (Ctrl/⌘+Shift+B)`}
        placement={tooltipPlacement}
      >
        <button
          aria-label={t("Last Book")}
          className={btnClass}
          onClick={onDispatch}
        >
          <TbBook size={22} className="shrink-0 mx-px text-primary" />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

/** The chat with the AI beside the view, see ai/chat */
const ChatButton = () => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const isChatOpen = useStore((state) => state.isChatOpen);
  const setIsChatOpen = useStore((state) => state.setIsChatOpen);
  return (
    <MenuItem isHighlighted={isChatOpen}>
      <Tooltip content={t("AI Chat (Ctrl/⌘+J)")} placement={tooltipPlacement}>
        <button
          className={btnClass}
          aria-label={t("AI Chat (Ctrl/⌘+J)")}
          onClick={() => setIsChatOpen(!isChatOpen)}
        >
          <TbSparkles size={22} className={btnIconClass} />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

const GraphButton = (props: ButtonProps) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, onClick, onDispatch } = props;

  return (
    <MenuItem isHighlighted={viewTy === "graph"} onClick={onClick}>
      <Tooltip
        content={t("Graph View (Ctrl/⌘+Shift+G)")}
        placement={tooltipPlacement}
      >
        <button className={btnClass} onClick={onDispatch}>
          <TbDna size={22} className={btnIconClass} />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

const ChronButton = (props: ButtonProps) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, onClick, onDispatch } = props;

  return (
    <MenuItem isHighlighted={viewTy === "chronicle"} onClick={onClick}>
      <Tooltip
        content={t("Chronicle View (Ctrl/⌘+Shift+C)")}
        placement={tooltipPlacement}
      >
        <button className={btnClass} onClick={onDispatch}>
          <TbCalendar size={22} className={btnIconClass} />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

const IssuesButton = (props: ButtonProps) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, onClick, onDispatch } = props;

  return (
    <MenuItem
      isHighlighted={viewTy === "issues" || viewTy === "issue"}
      onClick={onClick}
    >
      <Tooltip
        content={t("Issues (Ctrl/⌘+Shift+I), Tasks (Ctrl/⌘+Shift+T)")}
        placement={tooltipPlacement}
      >
        <button
          aria-label={t("Issues")}
          className={btnClass}
          onClick={onDispatch}
        >
          <TbCircleDot size={22} className={btnIconClass} />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

const ProjectButton = (props: ButtonProps) => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const { viewTy, onClick, onDispatch } = props;

  return (
    <MenuItem isHighlighted={viewTy === "project"} onClick={onClick}>
      <Tooltip
        content={t("Projects (Ctrl/⌘+Shift+K)")}
        placement={tooltipPlacement}
      >
        <button
          aria-label={t("Projects")}
          className={btnClass}
          onClick={onDispatch}
        >
          <TbLayoutKanban size={22} className={btnIconClass} />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

/** The plugins: their views (of a workspace), and the plugin manager */
const PluginsButton = ({
  viewTy,
  hasWorkspace,
  onDispatch,
}: {
  viewTy: string;
  hasWorkspace: boolean;
  onDispatch: (view: ViewAction) => void;
}) => {
  const t = useT();
  const isHorizontal = useIsHorizontalMenu();
  const tooltipPlacement = useTooltipPlacement();

  return (
    <MenuItem isHighlighted={viewTy === "plugin"}>
      <Dropdown
        buttonChildren={
          <>
            <TbPuzzle size={22} className={btnIconClass} />
            <span className="sr-only">{t("Plugins")}</span>
          </>
        }
        buttonClassName={btnClass}
        itemsClassName="w-56"
        placement={isHorizontal ? "bottom-start" : "right-start"}
        tooltipContent={t("Plugins")}
        tooltipPlacement={tooltipPlacement}
      >
        <PluginMenuItems hasWorkspace={hasWorkspace} onDispatch={onDispatch} />
      </Dropdown>
    </MenuItem>
  );
};

/** The items of the plugins menu: views, commands, the plugin manager. */
export function PluginMenuItems({
  hasWorkspace,
  onDispatch,
}: {
  hasWorkspace: boolean;
  onDispatch: (view: ViewAction) => void;
}) {
  const t = useT();
  const installedPlugins = useStore((state) => state.installedPlugins);
  const pluginStates = useStore((state) => state.pluginStates);
  const setIsPluginsOpen = useStore((state) => state.setIsPluginsOpen);
  // and what trusted plugins add as they run
  useTrustedVersion();
  const views = hasWorkspace ? pluginViews(installedPlugins, pluginStates) : [];
  const commands = pluginCommands(installedPlugins, pluginStates);
  // commands are given the note or the book shown
  const { state: viewState } = useCurrentViewContext();

  return (
    <>
      {views.map(({ plugin, view }) => (
        <DropdownItem
          key={`${plugin.id}/${view.id}`}
          onClick={() =>
            onDispatch({ view: "plugin", plugin: plugin.id, viewId: view.id })
          }
        >
          <PluginIcon plugin={plugin} size={18} className="mr-1" />
          <span className="truncate">{view.title}</span>
          <span className="ml-auto pl-2 text-xs truncate text-base-content/60">
            {plugin.manifest?.name}
          </span>
        </DropdownItem>
      ))}
      {commands.map((found, i) => (
        <DropdownItem
          key={`${found.plugin.id}:${found.command.id}`}
          className={i === 0 && views.length ? "border-t border-base-300" : ""}
          onClick={() => void runCommand(found, viewState)}
        >
          <PluginIcon plugin={found.plugin} size={18} className="mr-1" />
          <span className="truncate">{found.command.title}</span>
          <span className="ml-auto pl-2 text-xs truncate text-base-content/60">
            {found.plugin.manifest?.name}
          </span>
        </DropdownItem>
      ))}
      <DropdownItem
        className={
          views.length || commands.length ? "border-t border-base-300" : ""
        }
        onClick={() => setIsPluginsOpen(true)}
      >
        <TbSettings size={18} className="mr-1" />
        <span>{t("Manage Plugins")}</span>
      </DropdownItem>
    </>
  );
}

export function FileDrop() {
  const t = useT();
  const initDir = useStore((state) => state.initDir);
  // the web version starts with a demo: the manual, a book and some issues
  const [hasDemo, setHasDemo] = useState(false);
  useEffect(() => {
    if (isWeb)
      void invoke<boolean>("has_demo")
        .then(setHasDemo)
        .catch(() => setHasDemo(false));
  }, []);
  const onRemoveDemo = useCallback(async () => {
    const ok = await ask(
      t(
        "Remove the demo: the manual, the sample book with its highlight, and the sample issues and project? ",
      ) + t("What you added is kept. This cannot be undone."),
      { title: t("Remove demo") },
    );
    if (!ok) return;
    try {
      await invoke("remove_demo");
      // the notes, issues and the library are loaded again
      window.location.reload();
    } catch (e) {
      console.error("Failed to remove the demo:", e);
    }
  }, [t]);

  return (
    <>
      <DropdownItem onClick={onListDir}>
        <TbFolderPlus size={18} className="mr-1" />
        <Tooltip content={t("Open Folder")}>
          <span>{t("Open Folder")}</span>
        </Tooltip>
      </DropdownItem>
      <DropdownItem onClick={onOpenFile}>
        <TbFileText size={18} className="mr-1" />
        <Tooltip content={t("Open .md")}>
          <span>{t("Open File")}</span>
        </Tooltip>
      </DropdownItem>
      <DropdownItem onClick={openJsonFile}>
        <TbFileImport size={18} className="mr-1" />
        <Tooltip content={t("Open JSON")}>
          <span>{t("Import JSON")}</span>
        </Tooltip>
      </DropdownItem>
      {isWeb && (
        <DropdownItem
          className="border-t-2 border-base-300"
          onClick={async () => {
            try {
              await invoke("export_backup");
            } catch (e) {
              console.error("Failed to export backup:", e);
            }
          }}
        >
          <TbDatabaseExport size={18} className="mr-1" />
          <Tooltip content={t("Export Backup")}>
            <span>{t("Backup")}</span>
          </Tooltip>
        </DropdownItem>
      )}
      {isWeb && (
        <DropdownItem
          onClick={async () => {
            try {
              const count = await chooseAndRestoreBackup();
              // the notes, issues and the library are loaded again
              if (count !== null) window.location.reload();
            } catch (e) {
              console.error("Failed to restore backup:", e);
            }
          }}
        >
          <TbDatabaseImport size={18} className="mr-1" />
          <Tooltip content={t("Restore a backup zip")}>
            <span>{t("Restore Backup")}</span>
          </Tooltip>
        </DropdownItem>
      )}
      {isWeb && hasDemo && (
        <DropdownItem onClick={onRemoveDemo}>
          <TbEraser size={18} className="mr-1" />
          <Tooltip
            content={t("Remove the manual, sample book and sample issues")}
          >
            <span>{t("Remove demo")}</span>
          </Tooltip>
        </DropdownItem>
      )}
      {isPublishAvailable && initDir && (
        <DropdownItem
          className="border-t-2 border-base-300"
          onClick={() => usePublishUi.setState({ isOpen: true })}
        >
          <TbWorldUpload size={18} className="mr-1" />
          <Tooltip content={t("Publish the notes as a static site")}>
            <span>{t("Publish")}</span>
          </Tooltip>
        </DropdownItem>
      )}
      <DropdownItem onClick={onSave} className="border-t-2 border-base-300">
        <TbDeviceFloppy size={18} className="mr-1" />
        <Tooltip content={t("Save All Data")}>
          <span>{t("Save")}</span>
        </Tooltip>
      </DropdownItem>
    </>
  );
}

const FileButton = () => {
  const t = useT();
  const isHorizontal = useIsHorizontalMenu();
  const tooltipPlacement = useTooltipPlacement();
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [popperElement, setPopperElement] = useState<HTMLElement | null>(null);
  const { styles, attributes } = usePopper(btnRef.current, popperElement, {
    placement: isHorizontal ? "bottom-start" : "right-start",
  });

  return (
    <Menu>
      {({ open }) => (
        <>
          <MenuButton ref={btnRef} className="hover:bg-base-content/10">
            <Tooltip content={t("File Menu")} placement={tooltipPlacement}>
              <span className={btnClass}>
                <MdFolderOpen size={22} className={btnIconClass} />
              </span>
            </Tooltip>
          </MenuButton>
          {open && (
            <Portal>
              <MenuItems
                ref={setPopperElement}
                className="z-20 w-42 overflow-hidden bg-base-200 rounded-sm shadow-popover focus:outline-hidden"
                static
                style={styles.popper}
                {...attributes.popper}
              >
                <FileDrop />
              </MenuItems>
            </Portal>
          )}
        </>
      )}
    </Menu>
  );
};

const BottomSection = () => {
  const tooltipPlacement = useTooltipPlacement();
  const isHorizontal = useIsHorizontalMenu();
  return (
    <div className={isHorizontal ? "flex" : "flex flex-col"}>
      <PlayerButton />
      <SyncButton
        className={btnClass}
        iconClassName={btnIconClass}
        tooltipPlacement={tooltipPlacement}
      />
      <SettingsButton />
    </div>
  );
};

/** Show or hide the player; colored while something is in it. */
const PlayerButton = () => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const shown = usePlayer((state) => state.shown);
  const reading = useTTS((state) => state.active);
  const pod = useStore((state) => state.currentPod);
  const hasPod = Boolean(pod);

  // const book = useTTS((state) => state.book);
  // const pbTitle = hasPod
  //   ? `Podcast${pod ? `: ${pod.title}` : ''}`
  //   : reading
  //     ? `Read aloud${book ? `: ${book}` : ''}`
  //     : '';
  // const tooltipContent = `${shown ? 'Hide' : 'Show'} ${hasPod || reading ? ' | ' : ''} ${pbTitle}`;

  return (
    <MenuItem isHighlighted={shown}>
      <Tooltip
        content={shown ? t("Hide The Player") : t("Show The Player")}
        placement={tooltipPlacement}
      >
        <button
          aria-label={t("Player")}
          className={btnClass}
          onClick={() => usePlayer.getState().setShown(!shown)}
        >
          <TbHeadphones
            size={22}
            className={
              reading || hasPod ? "shrink-0 mx-px text-primary" : btnIconClass
            }
          />
        </button>
      </Tooltip>
    </MenuItem>
  );
};

const SettingsButton = () => {
  const t = useT();
  const tooltipPlacement = useTooltipPlacement();
  const setIsSettingsOpen = useStore((state) => state.setIsSettingsOpen);

  return (
    <Tooltip content={t("Preferences")} placement={tooltipPlacement}>
      <button className={btnClass} onClick={() => setIsSettingsOpen(true)}>
        <TbSettings size={22} className={btnIconClass} />
      </button>
    </Tooltip>
  );
};
