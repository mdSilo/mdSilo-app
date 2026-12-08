import {
  ForwardedRef,
  forwardRef,
  HTMLAttributes,
  memo,
  useCallback,
} from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { TbBrush, TbCaretRight, TbNote, TbPhoto } from "react-icons/tb";
import { NoteTreeItem, store, useStore } from "@/state/store";
import { isMobileWidth } from "@/lib/hooks/useIsMobile";
import { imageExtensions } from "@/lib/file-extensions";
import useOnNoteLinkClick from "@/writer/hooks/useOnNoteLinkClick";
import { openBeside } from "@/writer/beside";
import { Tooltip } from "@/ui/ui";
import { checkFileIsMd, getFileExt } from "@/workspace/process";
import { listDir, openUrl } from "@/workspace/open";
import { joinPath, normalizeSlash } from "@/workspace/util";
import { DRAWING_DIR, READING_DIR, WRITING_DIR } from "@/workspace/layout";
import { drawingOfSvg, isDrawingFile } from "@/draw/drawing";
import { openDrawing } from "@/draw/open";
import { isBookFile } from "@/reader/document";
import BookIcon, { bookIconOf } from "@/reader/components/BookIcon";
import { bookPathOfAnnotations } from "@/reader/annotations/annotations";
import { useCurrentViewContext } from "@/state/useCurrentView";
import { viewersOf } from "@/plugins/registry";
import { useT } from "@/i18n";
import SidebarItem from "./SidebarItem";
import {
  SidebarBookDropdown,
  SidebarDirDropdown,
  SidebarDrawingDropdown,
  SidebarNoteDropdown,
} from "./SidebarDropdown";
import { parentOf } from "./treeMove";

// indent of each nesting level in the tree
export const INDENT_PER_LEVEL = 16;

interface Props extends HTMLAttributes<HTMLDivElement> {
  node: NoteTreeItem;
  isHighlighted?: boolean;
  depth?: number;
  isExpanded?: boolean;
  /** the dir of the row, where the dragged item would be moved to */
  isDropTarget?: boolean;
}

/** Data of a row to drag and drop: the dropped item moves into dir. */
export type TreeDndData = { node?: NoteTreeItem; dir: string };

const SidebarNoteLink = (
  props: Props,
  forwardedRef: ForwardedRef<HTMLDivElement>,
) => {
  const t = useT();
  const {
    node,
    isHighlighted,
    depth = 0,
    isExpanded = false,
    isDropTarget = false,
    className = "",
    style,
    ...otherProps
  } = props;
  // console.log("node: ", node)
  const filePath = node.id;
  const setIsSidebarOpen = useStore((state) => state.setIsSidebarOpen);
  const toggleExpandedDir = useStore((state) => state.toggleExpandedDir);
  // console.log("isLoading", isLoading, node.id);
  const { onClick: onNoteLinkClick } = useOnNoteLinkClick();
  const { dispatch } = useCurrentViewContext();
  // a book of a workspace: read in the app
  const isBook =
    useStore((state) => state.layout === "workspace") && isBookFile(node.id);
  const isDir = node.is_dir;
  const isNonMd = !isDir && !checkFileIsMd(node.id);
  const isImage = imageExtensions.includes(getFileExt(node.id).toLowerCase());
  const isDrawing = !isDir && isDrawingFile(node.id);
  // the picture of a drawing: moved and renamed with it
  const isDrawingPicture = useStore(
    (state) =>
      !isDir &&
      Boolean(
        state.initDir &&
        drawingOfSvg(node.id, joinPath(state.initDir, DRAWING_DIR)),
      ),
  );
  // reading/ and writing/ of a workspace: the two roots of the tree
  const rootLabel = useStore((state) => {
    if (!isDir || depth !== 0 || state.layout !== "workspace" || !state.initDir)
      return "";
    const id = normalizeSlash(node.id);
    if (id === joinPath(state.initDir, READING_DIR)) return t("Reading");
    if (id === joinPath(state.initDir, WRITING_DIR)) return t("Writing");
    if (id === joinPath(state.initDir, DRAWING_DIR)) return t("Drawing");
    return "";
  });
  // drag to move it, drop on a dir or a file of the dir to move into the dir
  const {
    setNodeRef: setDragRef,
    listeners: dragListeners,
    isDragging,
  } = useDraggable({
    id: node.id,
    data: { node, dir: parentOf(node.id) } satisfies TreeDndData,
    // the workspace roots stay
    disabled: Boolean(rootLabel),
  });
  const { setNodeRef: setDropRef } = useDroppable({
    id: node.id,
    data: {
      dir: isDir ? normalizeSlash(node.id) : parentOf(node.id),
    } satisfies TreeDndData,
  });
  const setRowRef = useCallback(
    (el: HTMLDivElement | null) => {
      setDropRef(el);
      if (typeof forwardedRef === "function") forwardedRef(el);
      else if (forwardedRef) forwardedRef.current = el;
    },
    [setDropRef, forwardedRef],
  );

  const onClickFile = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      // console.log("click, isLoading", isLoading, node.id);
      if (isDir) {
        // expand or collapse in place, load the sub dir lazily
        const dirPath = normalizeSlash(node.id);
        if (!isExpanded && !store.getState().noteTree[dirPath]) {
          await listDir(dirPath, false);
        }
        toggleExpandedDir(dirPath, !isExpanded);
        return;
      }
      // with Ctrl, ⌘ or Alt: beside the note shown (parallel writing)
      const beside = (e.ctrlKey || e.metaKey || e.altKey) && !isMobileWidth();
      if (beside && isBook) {
        // the book shown, the note shown beside it
        const shown = store.getState().currentNoteId;
        dispatch({ view: "book", path: node.id });
        if (shown) await openBeside(shown);
        return;
      }
      if (beside && !isNonMd && (await openBeside(node.id))) return;
      if (isDrawing) {
        await openDrawing(node.id, dispatch, beside ? "beside" : "view");
      } else if (isBook) {
        dispatch({ view: "book", path: node.id });
      } else if (isNonMd) {
        // a plugin opens it, or the app of the system
        const [opener] = viewersOf(node.id);
        if (opener)
          dispatch({
            view: "plugin-file",
            plugin: opener.plugin.id,
            path: node.id,
          });
        else await openUrl(node.id);
      } else {
        await onNoteLinkClick(node.id);
      }
      if (isMobileWidth()) {
        setIsSidebarOpen(false);
      }
    },
    [
      dispatch,
      isBook,
      isDir,
      isDrawing,
      isExpanded,
      isNonMd,
      node.id,
      onNoteLinkClick,
      setIsSidebarOpen,
      toggleExpandedDir,
    ],
  );

  // add 16px for every level of nesting, plus 8px base padding
  const leftPadding = depth * INDENT_PER_LEVEL + 8;

  return (
    <SidebarItem
      ref={setRowRef}
      className={`relative flex items-center justify-between overflow-x-visible! group focus:outline-hidden ${isDropTarget ? "ring-2 ring-inset ring-primary" : ""} ${isDragging ? "opacity-50" : ""} ${className}`}
      isHighlighted={isHighlighted}
      style={style}
      {...otherProps}
    >
      <div
        ref={setDragRef}
        {...dragListeners}
        role="button"
        className="flex items-center flex-1 px-2 py-1 overflow-hidden select-none text-ellipsis whitespace-nowrap"
        onClick={onClickFile}
        style={{ paddingLeft: `${leftPadding}px` }}
        draggable={false}
      >
        <div className="p-1 mr-1 rounded-sm hover:bg-base-content/15">
          {isDir ? (
            <TbCaretRight
              className={`shrink-0 text-base-content/60 transform transition-transform ${isExpanded ? "rotate-90" : ""}`}
              size={16}
              fill="currentColor"
            />
          ) : bookIconOf(node.id) ? (
            <BookIcon path={node.id} />
          ) : isDrawing ? (
            <TbBrush
              className="shrink-0 text-base-content/60"
              size={16}
              color="teal"
            />
          ) : isImage ? (
            <TbPhoto
              className="shrink-0 text-base-content/60"
              size={16}
              color="orange"
            />
          ) : (
            <TbNote
              className="shrink-0 text-base-content/60"
              size={16}
              color="purple"
            />
          )}
        </div>
        <Tooltip content={filePath} disabled={!filePath}>
          {rootLabel ? (
            <span className="text-xs font-semibold tracking-wider uppercase text-base-content/70">
              {rootLabel}
            </span>
          ) : (
            <span className="overflow-hidden text-ellipsis whitespace-nowrap">
              {/* the annotations of a book, named after it */}
              {!isDir && bookPathOfAnnotations(node.id) ? (
                <>
                  <span className="text-sm text-base-content/50">
                    {node.title}
                  </span>
                  <span className="ml-1 text-xs text-base-content/50">
                    {t("notes")}
                  </span>
                </>
              ) : (
                <>{node.title}</>
              )}
            </span>
          )}
        </Tooltip>
      </div>
      {/* stick to the visible right edge when the tree scrolls horizontally */}
      <div className="sticky right-0 flex-none bg-inherit">
        {isDir ? (
          <SidebarDirDropdown dirPath={node.id} className={ACTIONS_CLASS} />
        ) : isBook ? (
          <SidebarBookDropdown bookPath={node.id} className={ACTIONS_CLASS} />
        ) : isDrawing || isDrawingPicture ? (
          <SidebarDrawingDropdown path={node.id} className={ACTIONS_CLASS} />
        ) : !isNonMd ? (
          <SidebarNoteDropdown noteId={node.id} className={ACTIONS_CLASS} />
        ) : null}
      </div>
    </SidebarItem>
  );
};

/**
 * the actions of an item: shown on a touch screen (no hover), else on hover,
 * and while focused by the keyboard (the item or its menu)
 */
const ACTIONS_CLASS =
  "[@media(hover:hover)]:opacity-[0.001] group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100";

export default memo(forwardRef(SidebarNoteLink));
