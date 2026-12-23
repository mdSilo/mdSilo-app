import React, {
  lazy,
  memo,
  Suspense,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import copy from "copy-to-clipboard";
import { TbCaretRight as IconCaretRight } from "react-icons/tb";
import MsEditor, {
  Attach,
  embeds,
  theme as baseTheme,
  type Extension,
} from "mdsmirror";
import { fileSrcOf, useNoteDrawings } from "@/draw/noteDrawings";
import { useCodeRenderers } from "@/plugins/codeBlocks";
import { useEditorSelectionActions } from "@/plugins/EditorSelectionActions";
import PluginNoteMode, { usePluginNoteModes } from "@/plugins/PluginNoteMode";
import {
  trustedExtensions,
  trustedExtensionsKey,
  useTrustedVersion,
} from "@/plugins/trusted";
import { EDITOR_THEME } from "@/lib/themes";
import Title from "@/writer/Title";
import Toc, { Heading } from "@/writer/Toc";
import { Spinner } from "@/ui/ui";
import ErrorBoundary from "@/ui/ErrorBoundary";
import { updateIssueNoteLinks } from "@/issue/issueStore";
import { issueOfNoteText } from "@/issue/issueOfText";
import { SidebarTab, store, useStore } from "@/state/store";
import type { Note as NoteType } from "@/types/model";
import { defaultNote } from "@/types/model";
import { imageNameOf, saveToAssets } from "@/writer/assets";
import { useImageDrop } from "@/writer/hooks/useImageDrop";
import useLinkHandlers from "@/writer/hooks/useLinkHandlers";
import { listDirPath } from "@/workspace/useOpen";
import { useCurrentViewContext } from "@/state/useCurrentView";
import { ProvideCurrentMd } from "@/writer/useCurrentMd";
import {
  ciStringEqual,
  regDateStr,
  decodeHTMLEntity,
  emitCustomEvent,
} from "@/lib/helper";
import { imageExtensions, docExtensions } from "@/lib/file-extensions";
import { encodeHref, safeDecode } from "@/lib/mdlink";
import { invalidName } from "@/workspace/renamePath";
import FileAPI from "@/workspace/files";
import { writeFile, deleteFile } from "@/workspace/write";
import { scheduleSave, flushSave } from "@/workspace/pendingSaves";
import { conflictOf } from "@/workspace/savedText";
import { reloadsOf } from "@/workspace/noteReloads";
// what the files of the notes open hold, for the saves
import "@/workspace/outsideChanges";
import {
  addToListedDir,
  openFileDilog,
  openFilePath,
  openFilePaths,
  openUrl,
  saveDilog,
} from "@/workspace/open";
import {
  joinPaths,
  getDirPath,
  setWindowTitle,
  normalizeSlash,
  getParentDir,
  getAssetProtocol,
} from "@/workspace/util";
import { getFileExt } from "@/workspace/process";
import { useWritingRoot } from "@/workspace/useWorkspace";
import { fontFamilyWithCjk, useFonts } from "@/custom/fonts";
import { isLookupText } from "@/reader/dictionary/dictionary";
import { useT } from "@/i18n";
import { useAiSelectionActions } from "@/ai/chat/editorActions";

const SuggestedLinks = lazy(() => import("@/ai/SuggestedLinks"));
import { setEditor } from "./editors";
import { QUOTE_MIME } from "./beside";
import { noteContentId } from "./hooks/useExport";
import NoteHeader from "./NoteHeader";
import Backlinks from "./backlinks/Backlinks";
import IssueRefs from "./IssueRefs";
import updateBacklinks from "./backlinks/updateBacklinks";
import { useEditorLookup } from "./editorLookup";

// the raw markdown (CodeMirror) and mindmap (markmap) modes, loaded on use
const RawMarkdown = lazy(() => import("@/writer/md/Markdown"));
const Mindmap = lazy(() =>
  import("@/writer/mindmap/mindmap").then((m) => ({ default: m.Mindmap })),
);

const CONTENT_SYNC_MS = 800;

type Props = {
  noteId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  highlightedPath?: any; // TODO
  className?: string;
  /** the note beside the note or book shown, see beside.ts */
  beside?: boolean;
  /** beside a book: close the book, this note shown alone */
  closeBook?: () => void;
};

function Note(props: Props) {
  const t = useT();
  const { noteId, className, beside = false, closeBook } = props;
  // console.log("loading",noteId)
  const [showBacklink, setShowBacklink] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const editorInstance = useRef<MsEditor>(null);
  // code blocks drawn by plugins, ```plantuml
  const { codeRenderers, key: codeRenderersKey } = useCodeRenderers();
  // buttons of plugins on the text selected
  const selectionActions = useEditorSelectionActions(noteId);
  const aiActions = useAiSelectionActions(noteId);
  // links to notes on the same ideas, by the embeddings (opt-in)
  const suggestLinks = useStore((state) =>
    Boolean(state.aiSettings.embeddings && state.aiSettings.linkSuggestions),
  );
  // read when the editor is made: a new one when trusted plugins change them
  useTrustedVersion();
  const extensionsKey = trustedExtensionsKey();
  const extensions = useMemo(
    () => trustedExtensions() as Extension[],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extensionsKey],
  );
  const getHeading = useCallback(() => {
    setHeadings(editorInstance.current?.getHeadings() ?? []);
  }, []);

  useEffect(() => {
    getHeading();
  }, [noteId, getHeading]); // to trigger change on dep change

  useEffect(() => {
    emitCustomEvent("PageLoaded", noteId);
  }, [noteId]);

  // another note: no popup of a lookup in the one before
  useEffect(() => () => useEditorLookup.getState().clear(), [noteId]);

  const darkMode = useStore((state) => state.darkMode);
  const font = useStore((state) => state.font);
  const codeFont = useStore((state) => state.codeFont);
  const cjkFont = useStore((state) => state.cjkFont);
  const customFonts = useFonts();
  const fontSize = useStore((state) => state.fontSize);
  const fontWt = useStore((state) => state.fontWt);
  const lineHt = useStore((state) => state.lineHeight);
  const chosenMode = useStore((state) => state.rawMode);
  // a mode of a plugin, if it is still there and enabled; WYSIWYG otherwise
  const pluginModes = usePluginNoteModes();
  const pluginMode = chosenMode.startsWith("plugin:")
    ? pluginModes.find((m) => m.name === chosenMode)
    : undefined;
  const rawMode =
    chosenMode.startsWith("plugin:") && !pluginMode ? "wysiwyg" : chosenMode;
  const readMode = useStore((state) => state.readMode);
  const isRTL = useStore((state) => state.isRTL);
  const useAsset = useStore((state) => state.useAsset);
  const isCheckSpellOn = useStore((state) => state.isCheckSpellOn);

  const initDir = useStore((state) => state.initDir);
  const currentDir = useStore((state) => state.currentDir);
  // `./` paths (assets) are relative to it: writing/ in the workspace layout
  const notesRoot = useWritingRoot();

  // need to update timely if possible
  const protocol = getAssetProtocol();

  const isNoteExists = useStore((state) => state.notes.has(noteId));
  const [titleRev, setTitleRev] = useState(0);
  // get note and properties: title,  content value....
  const thisNote: NoteType = useStore((state) => state.currentNote[noteId]);
  // no record of it, e.g. its folder opened again: read from its file, what was
  // typed saved first. Without one nothing would be saved, see `notePath`.
  const isRead = Boolean(thisNote);
  const [isUnreadable, setIsUnreadable] = useState(false);
  useEffect(() => {
    if (!isNoteExists || isRead) return;
    let gone = false;
    setIsUnreadable(false);
    const read = async () => {
      await flushSave(noteId);
      if (gone) return;
      const note = await openFilePath(noteId, true);
      if (!gone && !note) setIsUnreadable(true);
    };
    void read().catch((e) => {
      console.error(`Failed to read ${noteId}`, e);
      if (!gone) setIsUnreadable(true);
    });
    return () => {
      gone = true;
    };
  }, [noteId, isNoteExists, isRead]);
  const isDaily = thisNote?.is_daily ?? false;
  const title = thisNote?.title || "";
  const mdContent = thisNote?.content || " "; // show ' ' if null

  // const doc = parser.parse(mdContent);
  // console.log(">> doc: ", doc);
  // const json = getJSONContent(doc);
  // console.log(">>json: ", json);

  const notePath = thisNote?.file_path;
  const shortNotePath =
    initDir && notePath
      ? notePath.replace(
          initDir,
          normalizeSlash(initDir).split("/").pop() || ".",
        )
      : notePath;
  // dir of this note, relative image paths like `img/a.png` are relative to it
  const noteDir = notePath
    ? normalizeSlash(notePath).replace(/\/[^/]*$/, "") || "/"
    : undefined;

  // for context
  const currentView = useCurrentViewContext();
  const state = currentView.state;
  // the pictures of drawings: made, edited from here (see draw/)
  const drawingProps = useNoteDrawings(
    noteDir,
    notesRoot,
    currentView.dispatch,
    beside,
  );
  const dispatch = currentView.dispatch;
  const currentNoteValue = useMemo(
    () => ({ ty: "note", id: noteId, state, dispatch, beside, closeBook }),
    [dispatch, noteId, state, beside, closeBook],
  );

  // note action
  const deleteNote = useStore((state) => state.deleteNote);
  const upsertNote = useStore((state) => state.upsertNote);

  // Keep the note content in the store fresh too (tasks, issue sync,
  // backlinks and search read it), debounced to not re-render on each key.
  const contentTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const pendingContent = useRef<string | null>(null);
  const flushContent = useCallback(() => {
    if (contentTimer.current) clearTimeout(contentTimer.current);
    contentTimer.current = undefined;
    if (pendingContent.current !== null) {
      store
        .getState()
        .updateNote({ id: noteId, content: pendingContent.current });
      pendingContent.current = null;
      // update TOC if any
      getHeading();
    }
  }, [noteId, getHeading]);
  const syncContent = useCallback(
    (text: string) => {
      pendingContent.current = text;
      if (contentTimer.current) clearTimeout(contentTimer.current);
      contentTimer.current = setTimeout(flushContent, CONTENT_SYNC_MS);
    },
    [flushContent],
  );
  // the note is shown again from its file: the text of before is dropped
  const reloads = useRef(reloadsOf(noteId));
  useEffect(
    () => () => {
      if (reloadsOf(noteId) !== reloads.current) pendingContent.current = null;
      flushContent();
    },
    [noteId, flushContent],
  );

  // write to local file, once the typing pauses
  const onContentChange = useCallback(
    (text: string) => {
      if (!notePath) return;
      // end the file with a newline, as a text file should
      scheduleSave(notePath, text && !text.endsWith("\n") ? `${text}\n` : text);
      syncContent(text);
    },
    [notePath, syncContent],
  );

  const onMarkdownChange = useCallback(
    (text: string) => {
      if (!notePath) return;
      scheduleSave(notePath, text);
      syncContent(text);
    },
    [notePath, syncContent],
  );
  // the note is closed or another one is opened: save it now
  useEffect(
    () => () => {
      if (notePath) void flushSave(notePath);
    },
    [notePath],
  );

  const isLoading = useStore((state) => state.isLoading);
  // the window is of the note or book shown, not of the note beside
  useEffect(() => {
    if (!beside) setWindowTitle(`${title} - mdSilo`, isLoading);
  }, [beside, title, isLoading]);

  // update locally
  const onTitleChange = useCallback(
    async (newtitle: string) => {
      const trimmed = newtitle.trim();
      if (trimmed === title) return;
      const newTitle = trimmed || getUntitledTitle(noteId);
      if (invalidName(newTitle)) {
        setTitleRev((n) => n + 1);
        return;
      }
      const notesMap = store.getState().notes;
      const isTitleUnique =
        notesMap
          .values()
          .findIndex(
            (n) =>
              !n.is_dir && n.id !== noteId && ciStringEqual(n.title, newTitle),
          ) === -1;
      if (!isTitleUnique) {
        setTitleRev((n) => n + 1);
        return;
      }
      // flush pending edits before renaming on disk
      await flushSave(noteId);
      // not saved, changed outside: the user is asked first, not renamed
      if (conflictOf(noteId)) {
        setTitleRev((n) => n + 1);
        return;
      }
      await openFilePath(noteId, false);
      const oldPath = noteId;
      const dirPath = await getDirPath(oldPath);
      const newPath = await joinPaths(dirPath, [`${newTitle}.md`]);
      const sameCaseInsensitive = ciStringEqual(oldPath, newPath);
      if (!sameCaseInsensitive && (await new FileAPI(newPath).exists())) {
        setTitleRev((n) => n + 1);
        return;
      }
      const swapContent =
        store.getState().notes.get(noteId)?.content ?? mdContent;
      if (sameCaseInsensitive) {
        await deleteFile(oldPath);
        await writeFile(newPath, swapContent);
      } else {
        try {
          await writeFile(newPath, swapContent);
        } catch {
          setTitleRev((n) => n + 1);
          return;
        }
        await deleteFile(oldPath);
      }
      const oldNote = store.getState().notes.get(noteId);
      deleteNote(oldPath);
      const newNote = {
        ...(oldNote ?? defaultNote),
        id: newPath,
        title: newTitle,
        file_path: newPath,
      };
      upsertNote(newNote);
      addToListedDir(dirPath, [newNote]);
      await updateBacklinks(title, newTitle);
      await updateIssueNoteLinks(oldPath, newPath, title, newTitle);
      await openFilePath(newPath, true);
      dispatch({ view: "md", params: { noteId: newPath } });
    },
    [noteId, title, mdContent, deleteNote, upsertNote, dispatch],
  );

  // Search
  const onSearchText = useCallback(async (text: string, ty?: string) => {
    store.getState().setSidebarTab(SidebarTab.Search);
    store.getState().setSidebarSearchQuery(text);
    store.getState().setSidebarSearchType(ty || "content");
    store.getState().setIsSidebarOpen(true);
  }, []);

  // Create new note, return encoded title as url: [title](encoded title as url)
  const onCreateNote = useCallback(
    async (title: string) => {
      title = title.trim();
      const existingNote = store
        .getState()
        .notes.values()
        .find((n) => !n.is_dir && ciStringEqual(n.title, title));
      if (existingNote) {
        return encodeHref(existingNote.title);
      }
      if (!title || invalidName(title)) {
        return encodeHref(title);
      }
      const parentDir = await getDirPath(notePath);
      await createNewNote(parentDir, title);

      return encodeHref(title);
    },
    [notePath],
  );

  // open link: url, note title or issue:N; missing notes are created
  const onMissingNote = useCallback(
    async (title: string) => {
      const parentDir = await getDirPath(notePath);
      return await createNewNote(parentDir, title);
    },
    [notePath],
  );
  const { onSearchLink, onSearchItem, onOpenLink } = useLinkHandlers({
    onMissingNote,
  });

  // a file of the device to link: copied into the assets, or where it is
  const attachPath = useCallback(
    async (filePath: string) => {
      if (!(notesRoot && useAsset)) {
        // the local path, resolved to url by `resolveSrc` on display
        return { fullPath: filePath, src: encodeURI(filePath) };
      }
      const [path, relative] = await invoke<string[]>("copy_file_to_assets", {
        srcPath: filePath,
        workDir: notesRoot,
      });
      // in the tree now, not once the watcher tells (if ever: a copy
      // in place, the web version)
      if (path) void openFilePaths([path]);
      return {
        fullPath: path || filePath,
        src: encodeURI(relative || filePath),
      };
    },
    [notesRoot, useAsset],
  );

  // attach file
  const onAttachFile = useCallback(
    async (accept: string) => {
      const ext = accept === "image/*" ? imageExtensions : docExtensions;
      const filePath = await openFileDilog(ext, false);
      if (filePath && typeof filePath === "string") {
        const { fullPath, src } = await attachPath(filePath);
        const fileInfo = new FileAPI(fullPath);
        if (await fileInfo.exists()) {
          const fileMeta = await fileInfo.getMetadata();
          const fname = fileMeta.file_name;
          const fileExt = getFileExt(fname);
          const attach: Attach = {
            type: accept === "image/*" ? `image/${fileExt}` : fileExt,
            name: fname,
            size: fileMeta.size,
            src,
          };
          return [attach];
        }
      }
      return [];
    },
    [attachPath],
  );

  // images pasted, or dropped on the web: only their data, saved in the assets
  const onUploadImage = useCallback(
    async (file: File) => {
      if (!notesRoot) throw new Error("No workspace is open");
      const { href } = await saveToAssets(
        notesRoot,
        imageNameOf(file),
        async () => new Uint8Array(await file.arrayBuffer()),
      );
      return href;
    },
    [notesRoot],
  );
  // only errors: a dialog on each copy ("Copied") would stop the writing
  const onEditorMessage = useCallback(
    (msg: string, code: string) => {
      if (code === "error")
        void invoke("msg_dialog", { title: t("Error"), msg });
    },
    [t],
  );

  // image files dropped on the desktop
  const contentRef = useRef<HTMLDivElement>(null);
  useImageDrop(contentRef, async (paths, at) => {
    const editor = editorInstance.current;
    if (!editor || rawMode !== "wysiwyg" || readMode) return;
    const images: string[] = [];
    for (const path of paths) {
      try {
        const { src } = await attachPath(path);
        images.push(`![](${src.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
      } catch (e) {
        // the other images are inserted all the same
        onEditorMessage(e instanceof Error ? e.message : String(e), "error");
      }
    }
    if (!images.length) return;
    // another note may be shown by now
    if (editorInstance.current === editor)
      editor.insertMarkdown(images.join("\n\n"), at);
  });

  // open Attachment file using default application (confined to workspace)
  const onClickAttachment = useCallback(
    async (href: string) => {
      const decoded = safeDecode(href.trim());
      if (!decoded) return;
      if (/^https?:\/\//i.test(decoded)) {
        await openUrl(decoded);
        return;
      }
      // an absolute path, as chosen by the user (executables are refused in Rust)
      if (/^(file:\/\/|\/(?!\/)|[a-zA-Z]:[\\/])/.test(decoded)) {
        await openUrl(decoded);
        return;
      }
      if (!notesRoot || !decoded.startsWith("./")) return;
      const rel = decoded.slice(2).replace(/\\/g, "/");
      const parts: string[] = [];
      for (const seg of rel.split("/")) {
        if (!seg || seg === ".") continue;
        if (seg === "..") return; // block traversal outside workspace
        parts.push(seg);
      }
      if (!parts.length) return;
      const realHref = `${normalizeSlash(notesRoot)}/${parts.join("/")}`;
      await openUrl(realHref);
    },
    [notesRoot],
  );

  const onSaveDiagram = useCallback(
    async (svg: string, ty: string) => {
      if (!notesRoot) return;
      const rawSVG = decodeHTMLEntity(svg);
      const safeTitle =
        title
          .trim()
          .replace(/[\\/:*?"<>|]+/g, "-")
          .replaceAll(" ", "-") || "untitled";
      const fname = `${safeTitle}-${ty}.svg`;
      const dir = await saveDilog(fname);
      if (!dir) return;
      const saveDir = normalizeSlash(dir);
      await writeFile(saveDir, rawSVG);
    },
    [notesRoot, title],
  );

  // copy heading hash or hashtag hash
  const onCopyHash = useCallback(
    (hash: string) => {
      copy(`${title}${hash}`);
    },
    [title],
  );

  const customTheme = useMemo(
    () => ({
      ...EDITOR_THEME,
      fontFamily: fontFamilyWithCjk(
        font,
        cjkFont,
        customFonts,
        baseTheme.fontFamily,
      ),
      ...(codeFont || cjkFont
        ? {
            fontFamilyMono: fontFamilyWithCjk(
              codeFont,
              cjkFont,
              customFonts,
              baseTheme.fontFamilyMono,
            ),
          }
        : null),
      fontScale: [fontSize / 1.1, lineHt / 1.6, fontWt / 400],
    }),
    [font, cjkFont, codeFont, customFonts, fontSize, lineHt, fontWt],
  );

  const noteContainerClassName = "flex flex-col w-full bg-base-100";
  const errorContainerClassName = `${noteContainerClassName} items-center justify-center h-full p-4`;

  if (!isNoteExists || (!isRead && isUnreadable)) {
    return (
      <div className={errorContainerClassName}>
        <p>
          {t("The note does not exist:")} {noteId}
        </p>
      </div>
    );
  }
  // being read: no editor yet, nothing typed in it would be saved
  if (!isRead) return <div className={noteContainerClassName} />;

  return (
    <ErrorBoundary
      fallback={
        <div className={errorContainerClassName}>
          <p>{t("An unexpected error occurred when rendering this note.")}</p>
        </div>
      }
    >
      <ProvideCurrentMd value={currentNoteValue}>
        <div id={noteId} className={`${noteContainerClassName} ${className}`}>
          <NoteHeader setShowBacklink={setShowBacklink} />
          <div className="flex flex-col flex-1 overflow-x-hidden overflow-y-auto">
            <div className="flex flex-col flex-1 w-full mx-auto px-8 md:px-12">
              <div
                className="px-2 pb-1 text-base-content/60 text-sm cursor-pointer"
                onClick={async (e) => {
                  e.preventDefault();
                  const parentDir: string = await getParentDir(notePath);
                  if (parentDir === currentDir) return;
                  await listDirPath(parentDir, false);
                }}
              >
                {shortNotePath}
              </div>
              <Title
                key={`${noteId}-${titleRev}`}
                className="px-2 pb-1"
                initialTitle={title}
                onChange={onTitleChange}
                isDaily={isDaily}
              />
              {rawMode === "wysiwyg" && headings.length > 0 ? (
                <Toc headings={headings} />
              ) : null}
              <div
                className="flex-1 px-2 pt-2 pb-8"
                id={noteContentId(beside)}
                ref={contentRef}
                spellCheck={isCheckSpellOn}
                // the empty space below the text; not the end of a selection
                // made by the mouse, nor a menu of the editor
                onClick={(e) => {
                  if (rawMode !== "wysiwyg" || pluginMode) return;
                  if (!e.currentTarget.contains(e.target as Node)) return;
                  if (window.getSelection()?.isCollapsed === false) return;
                  editorInstance.current?.focusFromBelow(e.clientY);
                }}
                // a quote dragged from a book: put where dropped
                onDragOverCapture={(e) => {
                  if (!e.dataTransfer.types.includes(QUOTE_MIME)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }}
                onDropCapture={(e) => {
                  const md = e.dataTransfer.getData(QUOTE_MIME);
                  const editor = editorInstance.current;
                  if (!md || !editor || rawMode !== "wysiwyg") return;
                  e.preventDefault();
                  e.stopPropagation();
                  editor.insertMarkdown(md, {
                    left: e.clientX,
                    top: e.clientY,
                  });
                  // the drop not seen by the editor: its drop cursor taken
                  // away as at the end of a drag (the drag ends in the book)
                  editor.view.dom.dispatchEvent(new Event("dragend"));
                }}
              >
                <Suspense fallback={<Spinner className="mx-auto" />}>
                  {pluginMode ? (
                    <PluginNoteMode
                      key={`${pluginMode.name}:${noteId}`}
                      plugin={pluginMode.plugin}
                      mode={pluginMode.mode}
                      noteId={noteId}
                      title={title}
                      content={mdContent}
                      readOnly={readMode}
                      onChange={onMarkdownChange}
                    />
                  ) : rawMode === "raw" ? (
                    <RawMarkdown
                      key={`raw-${noteId}`}
                      initialContent={mdContent}
                      onChange={onMarkdownChange}
                      dark={darkMode}
                      readMode={readMode}
                      fontFamily={fontFamilyWithCjk(
                        codeFont,
                        cjkFont,
                        customFonts,
                        "monospace", // as CodeMirror
                      )}
                      className={"text-xl"}
                    />
                  ) : rawMode === "mindmap" ? (
                    <Mindmap
                      key={`mp-${noteId}`}
                      title={title}
                      mdValue={mdContent}
                      initDir={notesRoot}
                    />
                  ) : (
                    <MsEditor
                      key={`wys-${noteId}-${codeRenderersKey}-${extensionsKey}`}
                      ref={(editor) => {
                        editorInstance.current = editor;
                        // for plugins, see plugins/editorApi.ts
                        setEditor(noteId, editor);
                      }}
                      value={mdContent}
                      dark={darkMode}
                      readOnly={readMode}
                      readOnlyWriteCheckboxes={readMode}
                      dir={isRTL ? "rtl" : "ltr"}
                      theme={customTheme}
                      onChange={onContentChange}
                      onSearchLink={onSearchLink}
                      onSearchItem={onSearchItem}
                      onCreateLink={onCreateNote}
                      onSearchSelectText={(txt: string) => onSearchText(txt)}
                      onCreateIssue={(txt: string) =>
                        issueOfNoteText(txt, noteId, title)
                      }
                      onClickHashtag={(txt: string) =>
                        onSearchText(txt, "hashtag")
                      }
                      onOpenLink={onOpenLink}
                      attachFile={onAttachFile}
                      uploadFile={onUploadImage}
                      onShowToast={onEditorMessage}
                      onClickAttachment={onClickAttachment}
                      onSaveDiagram={onSaveDiagram}
                      {...drawingProps}
                      codeRenderers={codeRenderers}
                      selectionActions={selectionActions}
                      aiActions={aiActions}
                      onLookUpText={useEditorLookup.getState().show}
                      canLookUpText={isLookupText}
                      onCopyHash={onCopyHash}
                      embeds={embeds}
                      extensions={extensions}
                      rootPath={notesRoot}
                      docPath={noteDir}
                      protocol={protocol}
                      resolveSrc={fileSrcOf}
                    />
                  )}
                </Suspense>
              </div>
              <button
                className="inline-flex items-center p-1 mt-2 group"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowBacklink(!showBacklink);
                }}
              >
                <IconCaretRight
                  className={`mr-1 text-base-content/60 ${showBacklink ? "rotate-90" : ""}`}
                  size={16}
                  fill="currentColor"
                />
                {t("BackLinks")}
              </button>
              <div className="pt-2 border-t-2 border-base-300">
                {showBacklink ? (
                  <Backlinks className="mx-4 mb-8" isCollapse={false} />
                ) : null}
              </div>
              {suggestLinks ? (
                <Suspense fallback={null}>
                  <SuggestedLinks noteId={noteId} />
                </Suspense>
              ) : null}
              <IssueRefs noteId={noteId} title={title} className="mb-8" />
            </div>
          </div>
        </div>
      </ProvideCurrentMd>
    </ErrorBoundary>
  );
}

export default memo(Note);

// Get a unique "Untitled" title, ignoring the specified noteId.
const getUntitledTitle = (noteId: string) => {
  const title = "Untitled";

  const getResult = () => (suffix > 0 ? `${title} ${suffix}` : title);

  let suffix = 0;
  const notesArr: readonly NoteType[] = store.getState().notes.values();
  while (
    notesArr.findIndex(
      (note) => note?.id !== noteId && ciStringEqual(note?.title, getResult()),
    ) > -1
  ) {
    suffix += 1;
  }

  return getResult();
};

const createNewNote = async (parentDir: string, title: string) => {
  const safe = title.trim();
  if (!safe || invalidName(safe)) {
    throw new Error(`Invalid note title: ${title}`);
  }
  const notePath = await joinPaths(parentDir, [`${safe}.md`]);
  const newNote = {
    ...defaultNote,
    id: notePath,
    title: safe,
    file_path: notePath,
    is_daily: regDateStr.test(safe),
  };
  if (!(await new FileAPI(notePath).exists())) {
    await writeFile(notePath, " ");
  }
  store.getState().upsertNote(newNote);
  addToListedDir(parentDir, [newNote]);

  return notePath;
};
