import { invoke } from "@tauri-apps/api/core";
import { lazy, Suspense, useMemo, useEffect } from "react";
import "@/styles/styles.css";
import "tippy.js/dist/tippy.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ProvideCurrentView } from "@/state/useCurrentView";
import useHotkeys from "@/lib/hooks/useHotkeys";
import useTheme from "@/lib/hooks/useTheme";
import { useLanguage } from "@/i18n/useLanguage";
import useViewportReset from "@/lib/hooks/useViewportReset";
import { useCustomFonts } from "@/custom/fonts";
import { useCustomThemes } from "@/custom/themes";
import { usePlugins } from "@/plugins/registry";
import { PluginsModal } from "@/plugins/PluginManager";
import { PluginAnswerModal } from "@/plugins/PluginAnswer";
import { TrustedPlugins } from "@/plugins/trusted";
import { SharedBookPrompt } from "@/reader/library/SharedBookPrompt";
import { PluginDev } from "@/plugins/dev";
import ThemeEditorModal from "@/shell/settings/ThemeEditorModal";
import FontsModal from "@/shell/settings/FontsModal";
import AiSettingsModal from "@/ai/AiSettingsModal";
import ProfileModal from "@/ai/ProfileModal";
import CorsProxyModal from "@/shell/settings/CorsProxySetting";
import SharingSettingsModal from "@/share/SharingSettings";
import OfferPrompt from "@/share/OfferPrompt";
import NoteConflictPrompt from "@/writer/NoteConflictPrompt";

// loaded when first opened
const ChatPane = lazy(() => import("@/ai/chat/ChatPane"));
import DictionariesModal from "@/reader/dictionary/DictionariesModal";
import EditorLookupPopup from "@/writer/LookupPopup";
import { store, useStore, onStoreHydrated, SidebarTab } from "@/state/store";
import { hasWindows, shareSettings } from "@/state/windowSync";
import { flushAll, flushBeforeExit } from "@/shell/flushAll";
import { keepConflicts } from "@/workspace/outsideChanges";
import { isAndroid, isTauri, isWeb } from "@/workspace/util";
import { openWebWorkspace, reportSlowSettings } from "@/workspace/useOpen";
import FindOrCreateModal from "@/writer/NoteNewModal";
import SideMenu from "@/shell/SideMenu";
import { ViewMenuFallback } from "@/shell/ViewMenu";
import { routeMain } from "@/shell/windows";
import { syncOnExit, useAutoSync } from "@/sync/autoSync";
import PublishModal from "@/publish/PublishModal";
import Sidebar from "@/shell/sidebar/Sidebar";
import Player from "@/player/Player";
import MainView from "@/shell/MainView";
import SettingsModal from "@/shell/settings/SettingsModal";
import AboutModal from "@/shell/settings/AboutModal";
import PwaPrompts from "@/shell/PwaPrompts";
import UpdatePrompt from "@/shell/UpdatePrompt";

const App = () => {
  const isFindOrCreateModalOpen = useStore(
    (state) => state.isFindOrCreateModalOpen,
  );
  const setIsFindOrCreateModalOpen = useStore(
    (state) => state.setIsFindOrCreateModalOpen,
  );

  useTheme();
  useLanguage();
  useViewportReset();
  useCustomFonts();
  useCustomThemes();
  usePlugins();
  const sideMenuOrientation = useStore((state) => state.sideMenuOrientation);
  // a phone, "auto": no side menu, see ViewMenu
  const menuOnTop = sideMenuOrientation === "horizontal";

  const setSidebarTab = useStore((state) => state.setSidebarTab);
  const setIsSidebarOpen = useStore((state) => state.setIsSidebarOpen);
  const isChatOpen = useStore((state) => state.isChatOpen);
  const setIsChatOpen = useStore((state) => state.setIsChatOpen);
  const setIsSettingsOpen = useStore((state) => state.setIsSettingsOpen);
  const isSettingsOpen = useStore((state) => state.isSettingsOpen);
  const setIsAboutOpen = useStore((state) => state.setIsAboutOpen);
  const isAboutOpen = useStore((state) => state.isAboutOpen);

  const hotkeys = useMemo(
    () => [
      {
        hotkey: "mod+n",
        callback: () => setIsFindOrCreateModalOpen((isOpen) => !isOpen),
      },
      {
        hotkey: "alt+x",
        callback: () => setIsSidebarOpen((isOpen) => !isOpen),
      },
      {
        hotkey: "mod+j",
        callback: () => setIsChatOpen((isOpen) => !isOpen),
      },
      {
        hotkey: "mod+s",
        callback: () => {
          void flushAll().catch((e) => console.error("Failed to save:", e));
        },
      },
      {
        hotkey: "mod+shift+d",
        callback: () => setSidebarTab(SidebarTab.Silo),
      },
      {
        hotkey: "mod+shift+f",
        callback: () => setSidebarTab(SidebarTab.Search),
      },
      {
        hotkey: "mod+shift+h",
        callback: () => setSidebarTab(SidebarTab.Hashtag),
      },
      {
        hotkey: "mod+shift+p",
        callback: () => setSidebarTab(SidebarTab.Playlist),
      },
    ],
    [
      setIsFindOrCreateModalOpen,
      setIsSidebarOpen,
      setIsChatOpen,
      setSidebarTab,
    ],
  );
  useHotkeys(hotkeys);

  // web, Android: always work in a folder, in IndexedDB or Documents: open it
  // once settings (recent / pinned folder) are loaded from storage
  useEffect(() => {
    if (!isWeb && !isAndroid) return;
    // the settings may not load: the folder is not opened then, say why
    const slow = reportSlowSettings();
    const open = () => {
      slow.cancel();
      void openWebWorkspace().catch((error) => {
        console.error("Failed to open workspace:", error);
      });
    };
    const stop = onStoreHydrated(open);
    return () => {
      slow.cancel();
      stop();
    };
  }, []);

  // sync every few minutes, if set; on exit: below
  useAutoSync();

  // the digest of the feeds, once a day if set: a while after the start,
  // the feeds fetched by then
  const initDir = useStore((state) => state.initDir);
  useEffect(() => {
    if (!initDir) return;
    const timer = setTimeout(
      () => void import("@/ai/digest").then((m) => m.digestIfDue()),
      60_000,
    );
    // the index of search by meaning (opt-in), brought up to date quietly
    const embedTimer = setTimeout(() => {
      if (!store.getState().aiSettings.embeddings) return;
      void import("@/ai/embeddings")
        .then((m) => m.updateIndex())
        .catch((e: unknown) =>
          console.warn("The index by meaning was not updated", e),
        );
    }, 120_000);
    return () => {
      clearTimeout(timer);
      clearTimeout(embedTimer);
    };
  }, [initDir]);

  // closing the window (or quitting from the tray) leaves no time for the
  // timers of the saves: written first, as in a book window, then synced if
  // set. In one listener: the window is destroyed once any of them is done
  useEffect(() => {
    if (!hasWindows) return;
    const unlisten = getCurrentWindow().onCloseRequested(async () => {
      try {
        await flushBeforeExit();
      } catch (e) {
        console.error("Failed to save before closing:", e);
      }
      try {
        await syncOnExit();
        // what came in may be of the notes with edits
        await keepConflicts();
      } catch (e) {
        console.error("Failed to sync on exit:", e);
      }
    });
    return () => void unlisten.then((off) => off());
  }, []);

  // the settings changed in the book windows, and theirs
  useEffect(() => shareSettings(), []);

  useEffect(() => {
    void invoke("close_splashscreen").catch((error) => {
      console.error("Failed to close splashscreen:", error);
    });
  }, []);

  return (
    <ProvideCurrentView route={routeMain}>
      {/* the height of the visible area, see #app-container in styles.css */}
      <div id="app-container" className="flex flex-col">
        <div
          className={`flex w-full h-full min-h-0 bg-base-100 ${
            menuOnTop ? "flex-col" : "flex-row"
          }`}
        >
          <SideMenu />
          {/* min-w-0: shrink to the window, not to the widest content */}
          <div className="relative flex flex-1 min-h-0 min-w-0">
            {/* a view without a bar for the menu; under the sidebar */}
            <ViewMenuFallback />
            <Sidebar />
            <div className="relative flex flex-1 flex-col min-w-0 overflow-y-auto">
              <MainView />
            </div>
            {isChatOpen ? (
              <Suspense fallback={null}>
                <ChatPane />
              </Suspense>
            ) : null}
            <Player />
          </div>
          {isFindOrCreateModalOpen ? (
            <FindOrCreateModal setIsOpen={setIsFindOrCreateModalOpen} />
          ) : null}
          <PublishModal />
          <SettingsModal
            isOpen={isSettingsOpen}
            handleClose={() => setIsSettingsOpen(false)}
          />
          <AboutModal
            isOpen={isAboutOpen}
            handleClose={() => setIsAboutOpen(false)}
          />
          <PluginsModal />
          <ThemeEditorModal />
          <FontsModal />
          <AiSettingsModal />
          <ProfileModal />
          {isWeb ? <CorsProxyModal /> : null}
          {isTauri && !isWeb ? <SharingSettingsModal /> : null}
          {isTauri && !isWeb ? <OfferPrompt /> : null}
          <DictionariesModal />
          <EditorLookupPopup />
          <NoteConflictPrompt />
          <PluginAnswerModal />
          <TrustedPlugins />
          <PluginDev />
          {isWeb ? <PwaPrompts /> : null}
          {isTauri && !isWeb ? <UpdatePrompt /> : null}
          {isWeb ? <SharedBookPrompt /> : null}
        </div>
      </div>
    </ProvideCurrentView>
  );
};

export default App;
