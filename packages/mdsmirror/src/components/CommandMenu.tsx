import { findDomRefAtPos, findParentNode } from "prosemirror-utils";
import { EditorView } from "prosemirror-view";
import * as React from "react";
import { createPortal } from "react-dom";
import styled from "styled-components";
import { CommandFactory } from "../core/Extension";
import getDataTransferFiles from "../core/queries/getDataTransferFiles";
import insertFiles from "../core/commands/insertFiles";
import attachFiles, { Attach, insertNode } from "../core/commands/attachFiles";
import filterExcessSeparators from "./filterExcessSeparators";
import { EmbedDescriptor, MenuItem } from "./types";
import { ToastType } from "../types";
import { baseDictionary } from "../dictionary";
import Input from "./Input";
import VisuallyHidden from "./VisuallyHidden";

const capitalize = (name = "") =>
  name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();

const defaultPosition = {
  left: -1000,
  top: 0,
  bottom: undefined,
  isabove: false,
};

export type Props<T extends MenuItem = MenuItem> = {
  rtl: boolean;
  isActive: boolean;
  commands: Record<string, CommandFactory>;
  dictionary: typeof baseDictionary;
  view: EditorView;
  search: string;
  isSlash: boolean;
  attachFile?: (accept: string) => Promise<Attach[]>;
  /** make a new drawing: the picture of it to insert */
  onCreateDrawing?: () => Promise<{ src: string; alt?: string } | undefined>;
  handleSrc?: (src: string) => string;
  uploadFile?: (file: File) => Promise<string>;
  onFileUploadStart?: () => void;
  onFileUploadStop?: () => void;
  onShowToast?: (message: string, code: string) => void;
  onLinkToolbarOpen?: () => void;
  onClose: () => void;
  onClearSearch: () => void;
  embeds?: EmbedDescriptor[];
  renderMenuItem: (
    item: T,
    index: number,
    options: {
      selected: boolean;
      onClick: () => void;
    }
  ) => React.ReactNode;
  filterable?: boolean;
  items: T[];
  id?: string;
};

type State = {
  insertEmbed?: EmbedDescriptor;
  left?: number;
  top?: number;
  bottom?: number;
  isabove: boolean;
  selectedindex: number;
};

class CommandMenu<T extends MenuItem = MenuItem> extends React.Component<
  Props<T>,
  State
> {
  menuRef = React.createRef<HTMLDivElement>();
  inputRef = React.createRef<HTMLInputElement>();

  state: State = {
    left: -1000,
    top: 0,
    bottom: undefined,
    isabove: false,
    selectedindex: 0,
    insertEmbed: undefined,
  };

  componentDidMount() {
    window.addEventListener("keydown", this.handleKeyDown);
  }

  shouldComponentUpdate(nextProps: Props, nextState: State) {
    return (
      nextProps.search !== this.props.search ||
      nextProps.isActive !== this.props.isActive ||
      nextState !== this.state
    );
  }

  componentDidUpdate(prevProps: Props) {
    if (!prevProps.isActive && this.props.isActive) {
      // reset scroll position to top when opening menu as the contents are
      // hidden, not unrendered
      if (this.menuRef.current) {
        this.menuRef.current.scroll({ top: 0 });
      }
      const position = this.calculatePosition(this.props);

      this.setState({
        insertEmbed: undefined,
        selectedindex: 0,
        ...position,
      });
    } else if (prevProps.search !== this.props.search) {
      this.setState({ selectedindex: 0 });
    }
  }

  componentWillUnmount() {
    window.removeEventListener("keydown", this.handleKeyDown);
  }

  handleKeyDown = (event: KeyboardEvent) => {
    // composing: the keys are of the input method
    if (!this.props.isActive || event.isComposing) {
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();

      const item = this.filtered[this.state.selectedindex];

      if (item) {
        this.insertItem(item);
      } else {
        this.props.onClose();
      }
    }

    if (
      event.key === "ArrowUp" ||
      (event.key === "Tab" && event.shiftKey) ||
      (event.ctrlKey && event.key === "p")
    ) {
      event.preventDefault();
      event.stopPropagation();

      if (this.filtered.length) {
        const prevIndex = this.state.selectedindex - 1;
        const prev = this.filtered[prevIndex];

        this.setState({
          selectedindex: Math.max(
            0,
            prev?.name === "separator" ? prevIndex - 1 : prevIndex
          ),
        });
      } else {
        this.close();
      }
    }

    if (
      event.key === "ArrowDown" ||
      (event.key === "Tab" && !event.shiftKey) ||
      (event.ctrlKey && event.key === "n")
    ) {
      event.preventDefault();
      event.stopPropagation();

      if (this.filtered.length) {
        const total = this.filtered.length - 1;
        const nextIndex = this.state.selectedindex + 1;
        const next = this.filtered[nextIndex];

        this.setState({
          selectedindex: Math.min(
            next?.name === "separator" ? nextIndex + 1 : nextIndex,
            total
          ),
        });
      } else {
        this.close();
      }
    }

    if (event.key === "Escape") {
      this.close();
    }
  };

  insertItem = (item: any) => {
    switch (item.name) {
      case "image":
        return this.triggerFilePick("image/*");
      case "attachment":
        return this.triggerFilePick("*");
      case "drawing":
        return this.createDrawing();
      case "embed":
        return this.triggerLinkInput(item);
      case "link": {
        this.clearSearch();
        this.props.onClose();
        this.props.onLinkToolbarOpen?.();
        return;
      }
      default:
        this.insertBlock(item);
    }
  };

  close = () => {
    this.props.onClose();
    this.props.view.focus();
  };

  handleLinkInputKeydown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!this.props.isActive) {
      return;
    }
    if (!this.state.insertEmbed) {
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();

      const href = event.currentTarget.value;
      const matches = this.state.insertEmbed.matcher(href);

      if (!matches) {
        this.props.onShowToast?.(
          this.props.dictionary.embedInvalidLink,
          ToastType.Error
        );
        return;
      }

      this.insertBlock({
        name: "embed",
        attrs: {
          href,
        },
      });
    }

    if (event.key === "Escape") {
      this.props.onClose();
      this.props.view.focus();
    }
  };

  handleLinkInputPaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    if (!this.props.isActive) {
      return;
    }
    if (!this.state.insertEmbed) {
      return;
    }

    const href = event.clipboardData.getData("text/plain");
    const matches = this.state.insertEmbed.matcher(href);

    if (matches) {
      event.preventDefault();
      event.stopPropagation();

      this.insertBlock({
        name: "embed",
        attrs: {
          href,
        },
      });
    }
  };

  triggerFilePick = (accept: string) => {
    if (this.props.attachFile) {
      const { view, attachFile } = this.props;
      const { state } = view;
      this.clearSearch();
      attachFiles(view, state.selection.from, {
        accept,
        attachFile,
        handleSrc: this.props.handleSrc,
        isAttachment: accept === "*",
      });
      this.props.onClose();
    } else if (this.inputRef.current) {
      if (accept) {
        this.inputRef.current.accept = accept;
      }
      this.inputRef.current.click();
    }
  };

  createDrawing = () => {
    const { view, onCreateDrawing } = this.props;
    this.clearSearch();
    this.props.onClose();
    onCreateDrawing?.()
      .then((picture) => {
        if (picture)
          insertNode(
            view,
            "image",
            { src: picture.src, alt: picture.alt ?? null },
            false
          );
      })
      .catch((error) => console.error("Failed to make a drawing:", error));
  };

  triggerLinkInput = (item: EmbedDescriptor) => {
    this.setState({ insertEmbed: item });
  };

  handleFilePicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = getDataTransferFiles(event);
    const {
      view,
      uploadFile,
      onFileUploadStart,
      onFileUploadStop,
      onShowToast,
    } = this.props;
    const { state } = view;
    const parent = findParentNode((node) => !!node)(state.selection as any);

    this.clearSearch();

    if (!uploadFile) {
      throw new Error("no uploadFile callback provided");
    }

    if (parent) {
      insertFiles(view, event, parent.pos, files, {
        uploadFile,
        handleSrc: this.props.handleSrc,
        onFileUploadStart,
        onFileUploadStop,
        onShowToast,
        dictionary: this.props.dictionary,
        isAttachment: this.inputRef.current?.accept === "*",
      });
    }

    if (this.inputRef.current) {
      this.inputRef.current.value = "";
    }

    this.props.onClose();
  };

  clearSearch = () => {
    this.props.onClearSearch();
  };

  insertBlock(item: MenuItem) {
    this.clearSearch();

    const command = item.name ? this.props.commands[item.name] : undefined;

    if (command) {
      command(item.attrs);
    } else {
      this.props.commands[`create${capitalize(item.name)}`](item.attrs);
    }

    this.props.onClose();
  }

  get caretPosition(): { top: number; left: number } {
    const selection = window.document.getSelection();
    if (!selection || !selection.anchorNode || !selection.focusNode) {
      return {
        top: 0,
        left: 0,
      };
    }

    const range = window.document.createRange();
    range.setStart(selection.anchorNode, selection.anchorOffset);
    range.setEnd(selection.focusNode, selection.focusOffset);

    // This is a workaround for an edgecase where getBoundingClientRect will
    // return zero values if the selection is collapsed at the start of a newline
    // see reference here: https://stackoverflow.com/a/59780954
    const rects = range.getClientRects();
    if (rects.length === 0) {
      // probably buggy newline behavior, explicitly select the node contents
      if (range.startContainer && range.collapsed) {
        range.selectNodeContents(range.startContainer);
      }
    }

    const rect = range.getBoundingClientRect();
    return {
      top: rect.top,
      left: rect.left,
    };
  }

  calculatePosition(props: Props) {
    const { view } = props;
    const { selection } = view.state;
    let startPos;
    try {
      startPos = view.coordsAtPos(selection.from);
    } catch (err) {
      console.warn(err);
      return defaultPosition;
    }

    const domAtPos = view.domAtPos.bind(view);

    const ref = this.menuRef.current;
    const offsetHeight = ref ? ref.offsetHeight : 0;
    const node = findDomRefAtPos(selection.from, domAtPos);
    const paragraph: any = { node };

    if (
      !props.isActive ||
      !paragraph.node ||
      !paragraph.node.getBoundingClientRect
    ) {
      return defaultPosition;
    }

    const { left } = this.caretPosition;
    const { top, bottom, right } = paragraph.node.getBoundingClientRect();
    const margin = 24;

    let leftPos = left + window.scrollX;
    if (props.rtl && ref) {
      leftPos = right - ref.scrollWidth;
    }

    if (startPos.top - offsetHeight > margin) {
      return {
        left: leftPos,
        top: undefined,
        bottom: window.innerHeight - top - window.scrollY,
        isabove: false,
      };
    } else {
      return {
        left: leftPos,
        top: bottom + window.scrollY,
        bottom: undefined,
        isabove: true,
      };
    }
  }

  get filtered() {
    const {
      embeds = [],
      search = "",
      uploadFile,
      attachFile,
      onCreateDrawing,
      commands,
      filterable = true,
    } = this.props;
    let items: (EmbedDescriptor | MenuItem)[] = this.props.items;
    const embedItems: EmbedDescriptor[] = [];

    for (const embed of embeds) {
      if (embed.title && embed.icon) {
        embedItems.push({ ...embed, name: "embed" });
      }
    }

    if (embedItems.length) {
      // a new array: `items` is of the props, read again on each key
      items = [...items, { name: "separator" }, ...embedItems];
    }

    const filtered = items.filter((item) => {
      if (item.name === "separator") {
        return true;
      }

      // a drawing is made by the app, if it can
      if (item.name === "drawing") {
        if (!onCreateDrawing) return false;
      } else if (
        // Some extensions may be disabled, remove corresponding menu items
        item.name &&
        !commands[item.name] &&
        !commands[`create${capitalize(item.name)}`]
      ) {
        return false;
      }

      // If no upload callback has been passed, filter the image/attachment block out
      if (
        !(uploadFile || attachFile) &&
        (item.name === "image" || item.name === "attachment")
      ) {
        return false;
      }

      // some items (defaultHidden) are not visible until a search query exists
      if (!search) return !item.defaultHidden;

      const n = search.toLowerCase();
      if (!filterable) {
        return item;
      }
      return (
        (item.title || "").toLowerCase().includes(n) ||
        (item.keywords || "").toLowerCase().includes(n)
      );
    });

    return filterExcessSeparators(filtered);
  }

  render() {
    const { dictionary, isActive, uploadFile } = this.props;
    const items = this.filtered;
    const { insertEmbed, isabove, top, bottom, left } = this.state;

    return createPortal(
      <Wrapper
        id={this.props.id || "slash-menu-container"}
        $active={isActive}
        $isAbove={isabove}
        ref={this.menuRef}
        // inline: a styled position would make a class per position
        style={{ top, bottom, left }}
      >
        {insertEmbed ? (
          <LinkInputWrapper>
            <LinkInput
              type="text"
              placeholder={
                insertEmbed.title
                  ? dictionary.pasteLinkWithTitle(insertEmbed.title)
                  : dictionary.pasteLink
              }
              onKeyDown={this.handleLinkInputKeydown}
              onPaste={this.handleLinkInputPaste}
              autoFocus
            />
          </LinkInputWrapper>
        ) : (
          <List>
            {items.map((item, index) => {
              if (item.name === "separator") {
                return (
                  <ListItem key={index}>
                    <hr />
                  </ListItem>
                );
              }

              if (!item.title) {
                return null;
              }

              const handlePointer = () => {
                if (this.state.selectedindex !== index) {
                  this.setState({ selectedindex: index });
                }
              };

              return (
                <ListItem
                  key={index}
                  onPointerMove={handlePointer}
                  onPointerDown={handlePointer}
                >
                  {this.props.renderMenuItem(item as any, index, {
                    selected: index === this.state.selectedindex,
                    onClick: () => this.insertItem(item),
                  })}
                </ListItem>
              );
            })}
            {items.length === 0 && (
              <ListItem>
                <Empty>{dictionary.noResults}</Empty>
              </ListItem>
            )}
          </List>
        )}
        {uploadFile && (
          <VisuallyHidden>
            <input
              type="file"
              ref={this.inputRef}
              onChange={this.handleFilePicked}
              accept="*"
            />
          </VisuallyHidden>
        )}
      </Wrapper>,
      document.body // FIXME? https://github.com/tajo/react-portal/blob/master/src/Portal.js
    );
  }
}

const LinkInputWrapper = styled.div`
  margin: 8px;
`;

const LinkInput = styled(Input)`
  height: 36px;
  width: 100%;
  color: ${(props) => props.theme.blockToolbarText};
`;

const List = styled.ol`
  list-style: none;
  text-align: left;
  height: 100%;
  padding: 8px 0;
  margin: 0;
`;

const ListItem = styled.li`
  padding: 0;
  margin: 0;
`;

const Empty = styled.div`
  display: flex;
  align-items: center;
  color: ${(props) => props.theme.textSecondary};
  font-weight: 500;
  font-size: 14px;
  height: 36px;
  padding: 0 16px;
`;

// transient props ($): styled-components does not pass them to the DOM
export const Wrapper = styled.div<{
  $active: boolean;
  $isAbove: boolean;
}>`
  color: ${(props) => props.theme.text};
  font-family: ${(props) => props.theme.fontFamily};
  position: absolute;
  z-index: ${(props) => props.theme.zIndex + 100};
  background-color: ${(props) => props.theme.blockToolbarBackground};
  border-radius: 4px;
  box-shadow:
    rgba(0, 0, 0, 0.05) 0px 0px 0px 1px,
    rgba(0, 0, 0, 0.08) 0px 4px 8px,
    rgba(0, 0, 0, 0.08) 0px 2px 4px;
  opacity: 0;
  transform: scale(0.95);
  transition:
    opacity 150ms cubic-bezier(0.175, 0.885, 0.32, 1.275),
    transform 150ms cubic-bezier(0.175, 0.885, 0.32, 1.275);
  transition-delay: 150ms;
  line-height: 0;
  box-sizing: border-box;
  pointer-events: none;
  white-space: nowrap;
  width: 300px;
  max-height: 324px;
  overflow: hidden;
  overflow-y: auto;

  * {
    box-sizing: border-box;
  }

  hr {
    border: 0;
    height: 0;
    border-top: 1px solid ${(props) => props.theme.blockToolbarDivider};
  }

  ${({ $active, $isAbove }) =>
    $active &&
    `
    transform: translateY(${$isAbove ? "6px" : "-6px"}) scale(1);
    pointer-events: all;
    opacity: 1;
  `};

  @media print {
    display: none;
  }
`;

export default CommandMenu;
