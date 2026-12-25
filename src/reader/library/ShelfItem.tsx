import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  TbChevronLeft,
  TbChevronRight,
  TbCloud,
  TbCloudOff,
} from "react-icons/tb";
import { IconButton } from "@/ui/ui";
import { t, tn, useT } from "@/i18n";
import BookIcon from "../components/BookIcon";
import { formatDuration, totalSeconds } from "./stats";
import {
  formatSeries,
  isGroup,
  plainText,
  type ShelfBook,
  type ShelfGroup,
  type ShelfItem,
  type ViewMode,
} from "./shelf";
import BookCover, { EDGE } from "./BookCover";
import { useCoverUrl, type Covers } from "./covers";

/** The ids of the items to drag and drop: `book:<hash>`, `group:<key>`. */
export const dndIdOf = (item: ShelfItem) =>
  isGroup(item) ? `group:${item.key}` : `book:${item.hash}`;

type Props = {
  item: ShelfItem;
  mode: ViewMode;
  covers: Covers;
  onOpen: (item: ShelfItem) => void;
  onDetails: (book: ShelfBook) => void;
  /** the files of the books synced, or not */
  onSync: (hashes: string[], synced: boolean) => void;
  /** books are being selected: a click selects, no dragging */
  selecting?: boolean;
  selected?: Set<string>;
  onSelect?: (hashes: string[], on: boolean) => void;
};

/** How many of the books are: none, some, all. */
const share = (books: ShelfBook[], test: (b: ShelfBook) => boolean) => {
  const n = books.filter(test).length;
  return n === 0 ? "none" : n === books.length ? "all" : "some";
};

/**
 * A book or a group on the shelf: opened by a click; a book dragged onto
 * another book or a group to group them. While selecting, a click selects
 * the book, or all the books of the group.
 */
export default memo(function ShelfItemView(props: Props) {
  const { item, mode, onOpen, selecting = false, selected, onSelect } = props;
  const id = dndIdOf(item);
  const drag = useDraggable({ id, disabled: isGroup(item) || selecting });
  const drop = useDroppable({ id });
  const style = drag.transform
    ? {
        transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`,
      }
    : undefined;
  const label = isGroup(item) ? item.name : item.title;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(item);
    }
  };

  return (
    <div
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      style={style}
      // a group is not dragged: not aria-disabled either
      {...(isGroup(item) || selecting
        ? {}
        : { ...drag.attributes, ...drag.listeners })}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={
        selecting
          ? share(isGroup(item) ? item.books : [item], (b) =>
              Boolean(selected?.has(b.hash)),
            ) !== "none"
          : undefined
      }
      data-testid={isGroup(item) ? "shelf-group" : "shelf-book"}
      onClick={() => onOpen(item)}
      onKeyDown={onKeyDown}
      className={`relative rounded-md outline-none cursor-pointer select-none focus-visible:ring-2 focus-visible:ring-primary ${
        drag.isDragging ? "relative z-10 opacity-80 shadow-lg" : ""
      } ${drop.isOver && !drag.isDragging ? "ring-2 ring-primary bg-primary/10" : ""} ${
        mode === "grid"
          ? "p-2 hover:bg-base-200"
          : "px-3 py-2 border-b border-base-200 hover:bg-base-200/60"
      }`}
    >
      {selecting ? (
        <SelectBox
          books={isGroup(item) ? item.books : [item]}
          label={label}
          selected={selected}
          onSelect={onSelect}
        />
      ) : null}
      <ShelfItemContent
        item={item}
        mode={mode}
        covers={props.covers}
        onDetails={props.onDetails}
        onSync={props.onSync}
      />
    </div>
  );
});

type ContentProps = Pick<
  Props,
  "item" | "mode" | "covers" | "onDetails" | "onSync"
>;

/**
 * What a book or a group shows: not drawn again as an item is dragged, or
 * as another one is (the drag and drop hooks are above it).
 */
export const ShelfItemContent = memo(function ShelfItemContent({
  item,
  ...props
}: ContentProps) {
  return isGroup(item) ? (
    <GroupItem group={item} {...props} />
  ) : (
    <BookItem book={item} {...props} />
  );
});

/**
 * The books selected: all, some (of a group), none. Checked, all of them
 * selected; unchecked, none.
 */
function SelectBox({
  books,
  label,
  selected,
  onSelect,
}: {
  books: ShelfBook[];
  label: string;
  selected?: Set<string>;
  onSelect?: Props["onSelect"];
}) {
  const t = useT();
  const state = share(books, (b) => Boolean(selected?.has(b.hash)));
  return (
    <input
      type="checkbox"
      className="absolute z-10 checkbox checkbox-sm checkbox-primary top-3 left-3"
      aria-label={t("Select {label}", { label })}
      checked={state === "all"}
      ref={(el) => {
        if (el) el.indeterminate = state === "some";
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onChange={() =>
        onSelect?.(
          books.map((b) => b.hash),
          state !== "all",
        )
      }
    />
  );
}

/** The sync of the files of some books: on for all, off for all. */
function SyncButton({
  books,
  onSync,
}: {
  books: ShelfBook[];
  onSync: Props["onSync"];
}) {
  const state = share(books, (b) => Boolean(b.synced));
  const one = books.length === 1;
  const synced = books.filter((b) => b.synced).length;
  const title = one
    ? state === "all"
      ? t("The book file is synced with the workspace (git): click to stop")
      : t(
          "Only the notes and progress are synced: click to sync the book file too",
        )
    : state === "all"
      ? `All ${books.length} book files synced with the workspace (git): click to stop`
      : `${synced} of ${books.length} book files synced: click to sync them all`;
  return (
    <ShelfButton
      title={title}
      onClick={() =>
        onSync(
          books.map((b) => b.hash),
          state !== "all",
        )
      }
    >
      {state === "none" ? (
        <TbCloudOff size={14} />
      ) : (
        <TbCloud size={14} className={state === "some" ? "opacity-50" : ""} />
      )}
    </ShelfButton>
  );
}

/** The cover of a book, read as it shows. */
function ShelfCover({
  book,
  covers,
  small,
}: {
  book: ShelfBook;
  covers: Covers;
  small?: boolean;
}) {
  return (
    <BookCover book={book} url={useCoverUrl(covers, book)} small={small} />
  );
}

function BookItem({
  book,
  mode,
  covers,
  onDetails,
  onSync,
}: Omit<ContentProps, "item"> & { book: ShelfBook }) {
  const t = useT();
  const percent = Math.round((book.state?.fraction ?? 0) * 100);
  const seconds = totalSeconds(book.state?.time);
  const series = formatSeries(book);
  const footer = (
    <div className="flex items-center gap-1 text-xs text-base-content/60">
      <span className="flex-1 truncate">
        {book.state?.fraction ? `${percent}%` : ""}
        {seconds > 0
          ? `${book.state?.fraction ? " · " : ""}${formatDuration(seconds)}`
          : ""}
      </span>
      {mode === "list" && book.status ? (
        <span className="badge badge-ghost badge-xs">{book.status}</span>
      ) : null}
      <SyncButton books={[book]} onSync={onSync} />
      <ShelfButton
        title={t("Book details - {format}", { format: book.format })}
        onClick={() => onDetails(book)}
      >
        <BookIcon path={book.path} size={14} />
      </ShelfButton>
    </div>
  );
  const cover = (
    <div className="aspect-28/41 w-full">
      <ShelfCover book={book} covers={covers} />
    </div>
  );
  const title = book.here
    ? book.file
    : t("Not on this device: the book file is not synced");

  if (mode === "grid") {
    return (
      <div
        className={`flex flex-col gap-1 ${book.here ? "" : "opacity-60"}`}
        title={title}
      >
        {cover}
        <div className="text-xs font-semibold truncate">{book.title}</div>
        {/* the same height read or not: the rows of the grid alike */}
        {book.state?.fraction ? (
          <progress
            className="w-full h-1 progress progress-primary"
            value={percent}
            max={100}
          />
        ) : (
          <div className="h-1" />
        )}
        {footer}
      </div>
    );
  }
  return (
    <div
      className={`flex gap-4 ${book.here ? "" : "opacity-60"}`}
      title={title}
    >
      <div className="w-16 shrink-0">{cover}</div>
      <div className="flex flex-col flex-1 min-w-0 gap-0.5">
        <div className="font-semibold line-clamp-1">{book.title}</div>
        <div className="text-sm text-base-content/70 line-clamp-1">
          {book.author}
        </div>
        {series ? (
          <div className="text-sm text-base-content/60 line-clamp-1">
            {series}
          </div>
        ) : null}
        <div className="flex-1 text-xs text-base-content/60 line-clamp-2">
          {plainText(book.description)}
        </div>
        {footer}
      </div>
    </div>
  );
}

function GroupItem({
  group,
  mode,
  covers,
  onSync,
}: Omit<ContentProps, "item"> & { group: ShelfGroup }) {
  const count = (
    <div className="flex items-center gap-1 text-xs text-base-content/60">
      <span className="flex-1">
        {tn("{count} book", "{count} books", group.books.length)}
      </span>
      <SyncButton books={group.books} onSync={onSync} />
    </div>
  );
  if (mode === "grid") {
    return (
      <div className="flex flex-col gap-1">
        <div
          className={`grid grid-cols-2 grid-rows-2 gap-1 p-1.5 rounded-sm aspect-28/41 bg-base-200 ${EDGE}`}
        >
          {group.books.slice(0, 4).map((book) => (
            <ShelfCover key={book.hash} book={book} covers={covers} small />
          ))}
        </div>
        <div className="text-xs font-semibold truncate">{group.name}</div>
        <div className="h-1" />
        {count}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-4">
      <CoverRow group={group} covers={covers} />
      <div className="w-40 min-w-24 shrink-0">
        <div className="font-semibold truncate">{group.name}</div>
        {count}
      </div>
    </div>
  );
}

/** The covers of a row drawn at first, then added near its end. */
const ROW_STEP = 20;

/**
 * The covers of a group in a row, scrolled; by arrows too:
 * each shown when there is more on its side, half a row a click. A long row
 * is drawn as it is scrolled.
 */
function CoverRow({ group, covers }: { group: ShelfGroup; covers: Covers }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const total = group.books.length;
  const [drawn, setDrawn] = useState(ROW_STEP);
  const check = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    // near the end of those drawn: more of them
    if (max - el.scrollLeft <= el.clientWidth)
      setDrawn((n) => (n < total ? n + ROW_STEP : n));
    setMore({
      left: max > 5 && el.scrollLeft > 5,
      right: max > 5 && el.scrollLeft < max - 5,
    });
  }, [total]);
  useEffect(() => {
    check();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [check, drawn]);
  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    el?.scrollBy({ left: dir * el.clientWidth * 0.5, behavior: "smooth" });
  };
  const arrow = (dir: 1 | -1) => (
    <div
      className={`absolute inset-y-0 w-12 pointer-events-none ${dir < 0 ? "left-0 bg-linear-to-r" : "right-0 bg-linear-to-l"} from-base-100/90 to-transparent`}
    >
      <button
        className={`absolute -translate-y-1/2 top-1/2 btn btn-circle btn-xs pointer-events-auto bg-base-100 shadow-sm ${dir < 0 ? "left-1" : "right-1"}`}
        aria-label={dir < 0 ? t("Scroll left") : t("Scroll right")}
        // not a drag of the item, not opening the group
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          scroll(dir);
        }}
      >
        {dir < 0 ? <TbChevronLeft size={14} /> : <TbChevronRight size={14} />}
      </button>
    </div>
  );
  return (
    <div className="relative min-w-0 shrink" data-testid="cover-row">
      <div
        ref={ref}
        className="flex h-24 gap-2 overflow-x-auto"
        style={{ scrollbarWidth: "none" }}
        onScroll={check}
      >
        {group.books.slice(0, drawn).map((book) => (
          <div key={book.hash} className="h-full aspect-28/41 shrink-0">
            <ShelfCover book={book} covers={covers} small />
          </div>
        ))}
      </div>
      {more.left ? arrow(-1) : null}
      {more.right ? arrow(1) : null}
    </div>
  );
}

/** Not a drag of the item, not a click on it. */
function ShelfButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <IconButton
      size="xs"
      title={title}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </IconButton>
  );
}
