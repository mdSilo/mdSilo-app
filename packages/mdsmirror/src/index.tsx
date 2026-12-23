import * as React from "react";
import { EditorState, Selection, Plugin } from "prosemirror-state";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { MarkdownParser } from "prosemirror-markdown";
import { Decoration, EditorView, NodeViewConstructor } from "prosemirror-view";
import {
  Schema,
  NodeSpec,
  MarkSpec,
  Slice,
  Node as PmNode,
} from "prosemirror-model";
import { inputRules, InputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { baseKeymap } from "prosemirror-commands";
import { ThemeProvider } from "styled-components";
import { lightTheme, darkTheme } from "./styles/theme";
import { baseDictionary } from "./dictionary";
import Flex from "./components/Flex";
import { SearchResult } from "./components/LinkEditor";
import { EmbedDescriptor } from "./components/types";
import { PluginSimple, ToastType } from "./types";
import SelectionToolbar from "./components/SelectionToolbar";
import { SlashMenu } from "./components/SlashMenu";
import LinkToolbar from "./components/LinkToolbar";
import ComponentView from "./components/ComponentView";
import Extension from "./core/Extension";
import ExtensionManager from "./core/ExtensionManager";
import Node from "./nodes/Node";
import Mark from "./marks/Mark";
import { getHeadings } from "./core/queries/getHeadings";
import { getTasks } from "./core/queries/getTasks";
import { getJSONContent, JSONContent } from "./core/queries/getJSONContent";
import { MarkdownSerializer } from "./core/mdSerializer";
import { Attach } from "./core/commands/attachFiles";

// styles
import { StyledEditor } from "./styles/editor";

// nodes
import Doc from "./nodes/Doc";
import Text from "./nodes/Text";
import Blockquote from "./nodes/Blockquote";
import BulletList from "./nodes/BulletList";
import CodeBlock from "./nodes/CodeBlock";
import CodeFence from "./nodes/CodeFence";
import CheckboxList from "./nodes/CheckboxList";
import CheckboxItem from "./nodes/CheckboxItem";
import HardBreak from "./nodes/HardBreak";
import Heading from "./nodes/Heading";
import HorizontalRule from "./nodes/HorizontalRule";
import ListItem from "./nodes/ListItem";
import OrderedList from "./nodes/OrderedList";
import Paragraph from "./nodes/Paragraph";
import Table from "./nodes/Table";
import TableCell from "./nodes/TableCell";
import TableHeadCell from "./nodes/TableHeadCell";
import TableRow from "./nodes/TableRow";
import MathInline from "./nodes/Math";
import MathDisplay from "./nodes/MathDisplay";
// react nodes
import ReactNode from "./components/reactnodes/ReactNode";
import Attachment from "./components/reactnodes/Attachment";
import Itemcard from "./components/reactnodes/Itemcard";
import Embed from "./components/reactnodes/Embed";
import Image from "./components/reactnodes/Image";
import Notice from "./components/reactnodes/Notice";

// marks
import Bold from "./marks/Bold";
import Code from "./marks/Code";
import Highlight from "./marks/Highlight";
import Italic from "./marks/Italic";
import Sub from "./marks/Sub";
import Sup from "./marks/Sup";
import Link from "./marks/Link";
import WikiLink from "./marks/WikiLink";
import Strikethrough from "./marks/Strikethrough";
import Escape from "./marks/Escape";
import Comment from "./nodes/Comment";
import CommentInline from "./marks/CommentInline";
import TemplatePlaceholder from "./marks/Placeholder";
import Underline from "./marks/Underline";
import Hashtag from "./marks/Hashtag";

// plugins
import SlashMenuTrigger from "./components/SlashMenuTrigger";
import SearchDocTrigger from "./components/SearchDocTrigger";
import SearchItemTrigger from "./components/SearchItemTrigger";
import Folding from "./plugins/Folding";
import History from "./plugins/History";
import Keys from "./plugins/Keys";
import MaxLength from "./plugins/MaxLength";
import DragText from "./plugins/DragText";
import MouseDown from "./plugins/MouseDown";
import Placeholder from "./plugins/Placeholder";
import BlockMarks, {
  setBlockMarks,
  textBlocksOf,
  type BlockMark,
} from "./plugins/BlockMarks";
import SmartText from "./plugins/SmartText";
import QuickAction from "./plugins/QuickAction";
import TrailingNode from "./plugins/TrailingNode";
import PasteHandler from "./plugins/PasteHandler";
import { DIAGRAM_DARK, type CodeRenderer } from "./plugins/Diagram";
import type { SelectionAction } from "./components/SelectionToolbar";
import { resolveImageSrc } from "./lib/resolveImageSrc";
import { firstStrongDir } from "./lib/textDirection";

// re-export
export {
  schema,
  parser,
  serializer,
  renderToHtml,
  domToMarkdown,
  markCode,
  markMath,
  mathRules,
} from "./server";
export { default as Extension } from "./core/Extension";
export { embeds } from "./components/embeds/Embeds";
export { SearchResult } from "./components/LinkEditor";
export { Attach } from "./core/commands/attachFiles";
export { JSONContent, getJSONContent } from "./core/queries/getJSONContent";
export { Heading, getHeadings } from "./core/queries/getHeadings";
export { HashTag, getHashtags } from "./core/queries/getHashtags";
export { Task, getTasks } from "./core/queries/getTasks";
export { renderSmiles } from "./lib/smiles";
export { textBlocksOf, type BlockMark } from "./plugins/BlockMarks";
export type { CodeRenderer } from "./plugins/Diagram";
export type {
  SelectionAction,
  SelectionActionResult,
  SelectionInfo,
} from "./components/SelectionToolbar";

export const theme = lightTheme;

// ProseMirror renders the content: only the theme and the props below change
// the editor element, not the transactions which re-render MsEditor
const EditorElement = React.memo(StyledEditor);

export type Props = {
  /** An optional identifier */
  id?: string;
  /** editor content */
  value?: string;
  /** init editor content */
  defaultValue?: string;
  /** Placeholder when the editor is empty */
  placeholder?: string;
  /** Extensions to load */
  extensions?: Extension[];
  /** filter out some extensions */
  disables?: string[];
  /** must enable some extensions */
  forced?: string[];
  /** if focused on mount? */
  autoFocus?: boolean;
  /** if not allow editing */
  readOnly?: boolean;
  /** if not allow editing except checkbox */
  readOnlyWriteCheckboxes?: boolean;
  /** if show line number in codeblock**/
  showLineNumber?: boolean;
  /** if show preview on click link **/
  showPreview?: boolean;
  /** for translate */
  dictionary?: Partial<typeof baseDictionary>;
  /** The text direction of the content */
  dir?: "rtl" | "ltr";
  /** template options  */
  template?: boolean;
  /** content length limitation */
  maxLength?: number;
  /** Heading id to scroll */
  scrollTo?: string;
  // theme, style
  /** dark moed? */
  dark?: boolean;
  /** customize theme */
  theme?: Partial<typeof theme>;
  /**additional class */
  className?: string;
  /** customize style */
  style?: React.CSSProperties;
  /** embed types to render in the document */
  embeds?: EmbedDescriptor[];
  embedsDisabled?: boolean;
  // for relative image path, `./` paths are relative to rootPath
  rootPath?: string;
  // dir of the current document, other relative paths are relative to it
  docPath?: string;
  protocol?: string; // asset: or https://asset.localhost
  // local file path to url to load it, e.g. Tauri's convertFileSrc,
  // used for relative(to rootPath or docPath) and absolute local image paths
  resolveSrc?: (filePath: string) => string;
  // handle event
  handleDOMEvents?: {
    [name: string]: (view: EditorView, event: Event) => boolean;
  };
  /** Callback on editor blurred */
  onBlur?: () => void;
  /** Callback on editor focused */
  onFocus?: () => void;
  /** Callback on save key combo */
  onSave?: ({ done }: { done: boolean }) => void;
  /** Callback on cancel key combo */
  onCancel?: () => void;
  /** Callback on editor content changed */
  onChange?: (text: string, json: JSONContent) => void;
  /** Callback on create new doc to be linked, return url */
  onCreateLink?: (title: string) => Promise<string>;
  /** Callback on show preview on click link, return the content to preview */
  onShowPreview?: (anchor: string) => string;
  /** Callback on upload file(image...) to serve, return file url */
  uploadFile?: (file: File) => Promise<string>;
  /** Callback on file upload begins */
  onFileUploadStart?: () => void;
  /** Callback on file upload ends */
  onFileUploadStop?: () => void;
  /** Callback on attach local file(image...), return file infos */
  attachFile?: (accept: string) => Promise<Attach[]>;
  // handle event form menu/toolbar...
  /** Calback on search to-be-linked notes per keyword(text) within editor, `[[]]` */
  onSearchLink?: (term: string) => Promise<SearchResult[]>;
  /** Calback on search to-be-linked items (e.g. books) per keyword(text), `{{}}` */
  onSearchItem?: (term: string) => Promise<SearchResult[]>;
  /** Calback on search keyword(#hashtag#) within editor */
  onSearchHashTag?: (term: string) => Promise<SearchResult[]>;
  /** Calback on hover on any link */
  onHoverLink?: (event: MouseEvent) => boolean;
  /** Calback on click on hashtag */
  onClickHashtag?: (tag: string, event: MouseEvent) => void;
  /** Calback on search keyword(text) within editor */
  onSearchSelectText?: (txt: string) => void;
  /** Callback to make an issue of the text selected, return its link */
  onCreateIssue?: (
    text: string
  ) => Promise<{ title: string; href: string } | undefined>;
  /** Callback to look the text selected up, e.g. in dictionaries: at its range in the page, clear of the toolbar (its box) */
  onLookUpText?: (text: string, range?: Range, toolbar?: DOMRect) => void;
  /** Whether the text selected can be looked up: a word or a few; any if not given */
  canLookUpText?: (text: string) => boolean;
  /** Calback on open link */
  onOpenLink?: (href: string) => void;
  /** Callback on click attachment */
  onClickAttachment?: (href: string) => void;
  /** Callback on save diagram svg */
  onSaveDiagram?: (svg: string, ty: string) => void;
  /** Make a new drawing (slash menu "Drawing"): the picture of it to insert */
  onCreateDrawing?: () => Promise<{ src: string; alt?: string } | undefined>;
  /** Whether an image (its src) can be edited, e.g. the picture of a drawing */
  isEditableImage?: (src: string) => boolean;
  /** Edit an image (its src): its toolbar button, or a double click */
  onEditImage?: (src: string) => void;
  /** Buttons on the text selected, e.g. of the plugins of the app */
  selectionActions?: SelectionAction[];
  /** the actions of an AI on the text selected, under a button of their own */
  aiActions?: SelectionAction[];
  /**
   * Draw the code blocks of other languages, ```plantuml, as SVG or HTML,
   * sanitized: read on creation, so give the editor a new key to change them
   */
  codeRenderers?: Record<string, CodeRenderer>;
  /** Callback on copy heading hash or hashtag hash */
  onCopyHash?: (text: string) => void;
  /** Callback on toast message triggered (eg "importing...") */
  onShowToast?: (message: string, code: ToastType) => void;
};

/** What the nodes drawn by React are drawn with, besides the theme */
const DRAWN_WITH = [
  "readOnly",
  "embeds",
  "embedsDisabled",
  "rootPath",
  "docPath",
  "protocol",
  "resolveSrc",
  "isEditableImage",
  "onEditImage",
] as const satisfies readonly (keyof Props)[];

type State = {
  isRTL: boolean;
  isEditorFocused: boolean;
  selectionMenuOpen: boolean;
  slashMenuOpen: boolean;
  slashOrBlock: boolean; // true: slashmenu, false: side blockmenu
  slashMenuSearch: string;
  linkMenuOpen: boolean;
  searchTriggerOpen: boolean;
  isItemSearch: boolean;
  isHashTagSearch: boolean;
};

type Step = {
  slice?: Slice;
};

class MsEditor extends React.PureComponent<Props, State> {
  static defaultProps = {
    defaultValue: "",
    dir: "auto",
    placeholder: "Start Writing…",
    embeds: [],
    extensions: [],
  };

  state = {
    isRTL: false,
    isEditorFocused: false,
    selectionMenuOpen: false,
    slashMenuOpen: false,
    slashMenuSearch: "",
    slashOrBlock: true, // true: slashmenu, false: side blockmenu
    linkMenuOpen: false,
    searchTriggerOpen: false,
    isItemSearch: false,
    isHashTagSearch: false,
  };

  isInited = false;
  isBlurred: boolean;
  lastEmittedValue?: string;
  // the direction of the first strong character of the doc, see calculateDir
  contentDir?: "rtl" | "ltr";
  dictionaryCache?: {
    provided?: Partial<typeof baseDictionary>;
    value: typeof baseDictionary;
  };
  themeCache?: {
    dark?: boolean;
    custom?: Partial<typeof theme>;
    value: typeof theme;
  };
  extensionManager: ExtensionManager;
  // element?: HTMLElement | null;
  elementRef = React.createRef<HTMLDivElement>();
  view: EditorView;
  schema: Schema;
  serializer: MarkdownSerializer;
  /** The nodes drawn by React, in roots of their own: see `componentDidUpdate` */
  componentViews = new Set<ComponentView>();
  // the theme they are drawn with
  private shownTheme?: typeof theme;
  parser: MarkdownParser;
  pasteParser: MarkdownParser;
  plugins: Plugin[];
  keymaps: Plugin[];
  inputRules: InputRule[];
  nodeViews: { [name: string]: NodeViewConstructor };
  nodes: { [name: string]: NodeSpec };
  marks: { [name: string]: MarkSpec };
  commands: Record<string, any>;
  rulePlugins: PluginSimple[];

  componentDidMount() {
    this.init();
    this.shownTheme = this.theme();

    if (this.props.scrollTo) {
      this.scrollToAnchor(this.props.scrollTo);
    }

    this.contentDir = firstStrongDir(this.view.state.doc);
    this.calculateDir();

    if (this.props.readOnly) return;

    if (this.props.autoFocus) {
      this.focusAtEnd();
    }
  }

  componentWillUnmount() {
    if (this.view && !this.view.isDestroyed) {
      this.view.destroy();
    }
    this.isInited = false;
  }

  componentDidUpdate(prevProps: Props) {
    // Allow changes to the 'value' prop to update the editor from outside
    if (
      this.props.value !== undefined &&
      prevProps.value !== this.props.value &&
      this.props.value !== this.lastEmittedValue
    ) {
      const doc = this.createDocument(this.props.value);
      // the same document, e.g. the note loaded again: keep the state, so the
      // selection and the history; the editor may have added a trailing line
      const same =
        doc.eq(this.view.state.doc) ||
        this.serializer.serialize(doc).trimEnd() === this.text().trimEnd();
      if (!same) {
        const newState = this.createState(this.props.value, doc);
        this.view.updateState(newState);
        this.contentDir = firstStrongDir(newState.doc);
        this.calculateDir();
      }
      // no longer what is shown: it may be given back
      this.lastEmittedValue = undefined;
    }

    // pass readOnly changes through to underlying editor instance
    if (prevProps.readOnly !== this.props.readOnly) {
      this.view.update({
        ...this.view.props,
        editable: () => !this.props.readOnly,
      });
    }

    // the nodes drawn by React get no context from here, nor are they updated
    // by ProseMirror: they are the same nodes. The callbacks they call are read
    // from the props then
    const shownTheme = this.shownTheme;
    this.shownTheme = this.theme();
    if (
      shownTheme !== this.shownTheme ||
      DRAWN_WITH.some((name) => prevProps[name] !== this.props[name])
    ) {
      this.componentViews.forEach((view) => view.renderElement());
    }

    if (this.props.scrollTo && this.props.scrollTo !== prevProps.scrollTo) {
      this.scrollToAnchor(this.props.scrollTo);
    }

    // Focus at the end of the document if switching from readOnly and autoFocus
    // is set to true
    if (prevProps.readOnly && !this.props.readOnly && this.props.autoFocus) {
      this.focusAtEnd();
    }

    if (prevProps.dir !== this.props.dir) {
      this.calculateDir();
    }

    // the diagrams, drawn in the colors of the theme, drawn again
    if (Boolean(prevProps.dark) !== Boolean(this.props.dark)) {
      this.view.dispatch(
        this.view.state.tr.setMeta(DIAGRAM_DARK, Boolean(this.props.dark))
      );
    }

    if (
      !this.isBlurred &&
      !this.state.isEditorFocused &&
      !this.state.slashMenuOpen &&
      !this.state.linkMenuOpen &&
      !this.state.selectionMenuOpen
    ) {
      this.isBlurred = true;
      if (this.props.onBlur) {
        this.props.onBlur();
      }
    }

    if (
      this.isBlurred &&
      (this.state.isEditorFocused ||
        this.state.slashMenuOpen ||
        this.state.linkMenuOpen ||
        this.state.selectionMenuOpen)
    ) {
      this.isBlurred = false;
      if (this.props.onFocus) {
        this.props.onFocus();
      }
    }
  }

  init() {
    // StrictMode mounts twice: keep what was created first. Creating the
    // schema, extensions... again would not match the existing view, e.g.
    // the toolbar commands would add marks of another schema.
    if (this.isInited) {
      return;
    }
    this.extensionManager = this.createExtensions();
    this.nodes = this.createNodes();
    this.marks = this.createMarks();
    this.schema = this.createSchema();
    this.plugins = this.createPlugins();
    this.rulePlugins = this.createRulePlugins();
    this.keymaps = this.createKeymaps();
    this.serializer = this.createSerializer();
    this.parser = this.createParser();
    this.pasteParser = this.createPasteParser();
    this.inputRules = this.createInputRules();
    this.nodeViews = this.createNodeViews();
    this.view = this.createView();
    // the commands are bound to the view: create them after it
    this.commands = this.createCommands();
    this.isInited = true;
  }

  createExtensions() {
    const dictionary = this.dictionary(this.props.dictionary);
    const extensions: (Extension | Node | Mark)[] = [
      new Doc(),
      new HardBreak(),
      new Paragraph(),
      new Blockquote(),
      // fenced code in markdown, and typed ```, are parsed into code_block
      // nodes: they need the renderers too, to draw and offer their languages
      new CodeBlock({
        dark: this.props.dark,
        showLineNumber: this.props.showLineNumber,
        onSaveDiagram: this.props.onSaveDiagram,
        codeRenderers: this.props.codeRenderers,
      }),
      new CodeFence({
        dark: this.props.dark,
        showLineNumber: this.props.showLineNumber,
        onSaveDiagram: this.props.onSaveDiagram,
        codeRenderers: this.props.codeRenderers,
      }),
      new Comment(),
      new Text(),
      new CheckboxList(),
      new CheckboxItem(),
      new BulletList(),
      new OrderedList(),
      new ListItem(),
      new Notice({ dictionary }),
      new Heading({
        dictionary,
        onShowToast: this.props.onShowToast,
      }),
      new HorizontalRule(),
      new Attachment({
        onClickAttachment: this.props.onClickAttachment,
      }),
      new Itemcard(),
      new Embed({ embeds: this.props.embeds }),
      new Image({ dictionary }),
      new TableCell(),
      new TableHeadCell(),
      new TableRow(),
      new Table(),
      new MathInline(),
      new MathDisplay(),
      new Bold(),
      new Code(),
      new CommentInline(),
      new Highlight(),
      new Italic(),
      new Sub(),
      new Sup(),
      new TemplatePlaceholder(),
      new Underline(),
      new Link({
        onKeyboardShortcut: this.handleOpenLinkMenu,
        onHoverLink: this.props.onHoverLink,
      }),
      new WikiLink({
        onCreateLink: this.props.onCreateLink,
      }),
      new Hashtag({
        onClickHashtag: this.props.onClickHashtag,
      }),
      new Strikethrough(),
      // the last mark: its backslash goes right before the escaped char
      new Escape(),
      new History(),
      new Folding(),
      new SmartText(),
      new QuickAction(),
      new TrailingNode(),
      new PasteHandler(),
      new Keys({
        onBlur: this.handleEditorBlur,
        onFocus: this.handleEditorFocus,
        onSave: this.handleSave,
        onSaveAndExit: this.handleSaveAndExit,
        onCancel: this.props.onCancel,
      }),
      new SlashMenuTrigger({
        dictionary,
        onOpen: this.handleOpenSlashMenu,
        onClose: this.handleCloseSlashMenu,
      }),
      new SearchDocTrigger({
        onOpen: () => {
          this.handleOpenLinkMenu();
          this.setState({ searchTriggerOpen: true });
        },
      }),
      new SearchItemTrigger({
        onOpen: () => {
          this.handleOpenLinkMenu();
          this.setState({ searchTriggerOpen: true, isItemSearch: true });
        },
      }),
      new Placeholder({
        placeholder: this.props.placeholder || "",
      }),
      new BlockMarks(),
      new MaxLength({
        maxLength: this.props.maxLength,
      }),
      // after the others: they may take the mousedown for themselves
      new MouseDown(),
      new DragText(),
    ];

    const enabledExtensions = extensions.filter((extension) => {
      // Optionaly disable extensions
      const exts0 = this.props.disables;
      const exts1 = this.props.forced;
      const extName = extension.name;
      return (
        !(exts0 && exts0.includes(extName)) &&
        (!exts1 || exts1.includes(extName))
      );
    });

    return new ExtensionManager(
      [...enabledExtensions, ...(this.props.extensions || [])],
      this
    );
  }

  createPlugins() {
    return this.extensionManager.plugins;
  }

  createRulePlugins() {
    return this.extensionManager.rulePlugins;
  }

  createKeymaps() {
    return this.extensionManager.keymaps({
      schema: this.schema,
    });
  }

  createInputRules() {
    return this.extensionManager.inputRules({
      schema: this.schema,
    });
  }

  createNodeViews() {
    return this.extensionManager.extensions
      .filter((extension: ReactNode) => extension.component)
      .reduce((nodeViews, extension: ReactNode) => {
        const nodeView = (
          node: PmNode,
          view: EditorView,
          getPos: () => number,
          decorations: Decoration[]
        ) => {
          return new ComponentView(extension.component, {
            editor: this,
            extension,
            node,
            view,
            getPos,
            decorations,
          });
        };

        return {
          ...nodeViews,
          [extension.name]: nodeView,
        };
      }, {});
  }

  createCommands() {
    return this.extensionManager.commands({
      schema: this.schema,
      view: this.view,
    });
  }

  createNodes() {
    return this.extensionManager.nodes;
  }

  createMarks() {
    return this.extensionManager.marks;
  }

  createSchema() {
    return new Schema({
      nodes: this.nodes,
      marks: this.marks,
    });
  }

  createSerializer() {
    return this.extensionManager.serializer();
  }

  createParser() {
    return this.extensionManager.parser({
      schema: this.schema,
      plugins: this.rulePlugins,
    });
  }

  createPasteParser() {
    return this.extensionManager.parser({
      schema: this.schema,
      rules: { linkify: true },
      plugins: this.rulePlugins,
    });
  }

  createState(
    value?: string,
    doc = this.createDocument(value || this.props.defaultValue || "")
  ) {
    return EditorState.create({
      schema: this.schema,
      doc,
      plugins: [
        ...this.plugins,
        ...this.keymaps,
        dropCursor({ color: this.theme().cursor }),
        gapCursor(),
        inputRules({
          rules: this.inputRules,
        }),
        keymap(baseKeymap),
      ],
    });
  }

  createDocument(content: string) {
    return this.parser.parse(content);
  }

  /** Markdown of the app (e.g. of a plugin) as blocks, read as a paste is */
  parseMarkdown = (markdown: string) => this.pasteParser.parse(markdown);

  createView() {
    if (!this.elementRef.current) {
      throw new Error("createView called before ref available");
    }

    const isEditingCheckbox = (tr) => {
      return tr.steps.some(
        (step: Step) =>
          step.slice?.content?.firstChild?.type.name ===
          this.schema.nodes.checkbox_item.name
      );
    };

    const self = this; // eslint-disable-line
    const view = new EditorView(this.elementRef.current, {
      state: this.createState(this.props.value),
      editable: () => !this.props.readOnly,
      nodeViews: this.nodeViews,
      handleDOMEvents: this.props.handleDOMEvents,
      dispatchTransaction: function (transaction) {
        // callback is bound to have the view instance as its this binding
        const { state, transactions } =
          this.state.applyTransaction(transaction);

        this.updateState(state);

        // If any of the transactions being dispatched resulted in the doc
        // changing then call our own change handler to let the outside world
        // know
        const docChanged = transactions.some((tr) => tr.docChanged);
        // a heading folded or unfolded only: the markdown is the same
        const edited = transactions.some(
          (tr) => tr.docChanged && !tr.getMeta("viewOnly")
        );
        if (
          edited &&
          (!self.props.readOnly ||
            (self.props.readOnlyWriteCheckboxes &&
              transactions.some(isEditingCheckbox)))
        ) {
          self.handleChange();
        }

        // getComputedStyle forces a style recalc: only call it when the
        // direction of dir="auto" can have changed
        if (docChanged) {
          const contentDir = firstStrongDir(state.doc);
          if (contentDir !== self.contentDir) {
            self.contentDir = contentDir;
            self.calculateDir();
          }
        }

        // Because Prosemirror and React are not linked we must tell React that
        // a render is needed whenever the Prosemirror state changes.
        self.forceUpdate();
      },
    });

    // Tell third-party libraries and screen-readers that this is an input
    view.dom.setAttribute("role", "textbox");
    view.dom.setAttribute("aria-label", "Markdown editor");

    return view;
  }

  scrollToAnchor(hash: string) {
    if (!hash) return;

    try {
      // in this editor: another one may show the same headings
      const element = this.elementRef.current?.querySelector(hash);
      if (element) element.scrollIntoView({ behavior: "smooth" });
    } catch (err) {
      // querySelector will throw an error if the hash begins with a number
      // or contains a period. This is protected against now by safeSlugify
      // however previous links may be in the wild.
      console.warn(`Attempted to scroll to invalid hash: ${hash}`, err);
    }
  }

  calculateDir = () => {
    if (!this.elementRef.current) return;

    const isRTL =
      this.props.dir === "rtl" ||
      getComputedStyle(this.elementRef.current).direction === "rtl";

    if (this.state.isRTL !== isRTL) {
      this.setState({ isRTL });
    }
  };

  // get plain text: Markdown
  text = (): string => {
    return this.serializer.serialize(this.view.state.doc);
  };

  // get json: JSON
  json = (): JSONContent => {
    return getJSONContent(this.view.state.doc);
  };

  handleChange = () => {
    const { onChange } = this.props;
    if (!onChange) return;
    const text = this.text();
    this.lastEmittedValue = text;
    // Skip full ProseMirror JSON serialization when caller only accepts `(text)`
    if (onChange.length === 1) {
      (onChange as (v: string) => void)(text);
      return;
    }
    onChange(text, this.json());
  };

  handleSave = () => {
    const { onSave } = this.props;
    if (onSave) {
      onSave({ done: false });
    }
  };

  handleSaveAndExit = () => {
    const { onSave } = this.props;
    if (onSave) {
      onSave({ done: true });
    }
  };

  handleEditorBlur = () => {
    this.setState({ isEditorFocused: false });
  };

  handleEditorFocus = () => {
    this.setState({ isEditorFocused: true });
  };

  handleOpenSelectionMenu = () => {
    this.setState({ slashMenuOpen: false, selectionMenuOpen: true });
  };

  handleCloseSelectionMenu = () => {
    this.setState({ selectionMenuOpen: false });
  };

  handleOpenLinkMenu = () => {
    this.setState({ slashMenuOpen: false, linkMenuOpen: true });
  };

  handleCloseLinkMenu = () => {
    this.setState({ linkMenuOpen: false });
  };

  handleOpenSlashMenu = (search: string, ifNewLine = true, isSlash = true) => {
    // insert new line below automatically, to workaround
    // the RangeError/override bug on attach local img/file and mix block bug.
    // workaround override bug, need at least 2 more line
    // for sake of style, insert another line before attach
    // only insert new line on input '/', not on search
    if (!search && ifNewLine) {
      // const transaction0 = this.view.state.tr.split(
      //   this.view.state.selection.from
      // );
      // this.view.dispatch(transaction0);
      const transaction1 = this.view.state.tr.split(
        this.view.state.selection.to
      );
      this.view.dispatch(transaction1);
      this.view.focus();
    }
    this.setState({
      slashMenuOpen: true,
      slashMenuSearch: search,
      slashOrBlock: isSlash,
    });
  };

  handleCloseSlashMenu = () => {
    if (!this.state.slashMenuOpen) return;
    this.setState({ slashMenuOpen: false });
  };

  // for relative and absolute local image src
  handleSrc = (src: string) => {
    const { rootPath, docPath, protocol, resolveSrc } = this.props;
    return resolveImageSrc(src, { rootPath, docPath, protocol, resolveSrc });
  };

  // 'public' methods
  focusAtStart = () => {
    const selection = Selection.atStart(this.view.state.doc);
    const transaction = this.view.state.tr.setSelection(selection);
    this.view.dispatch(transaction);
    this.view.focus();
  };

  focusAtEnd = () => {
    const selection = Selection.atEnd(this.view.state.doc);
    const transaction = this.view.state.tr.setSelection(selection);
    this.view.dispatch(transaction);
    this.view.focus();
  };

  /**
   * A click in the empty space below the text: the cursor goes to its end.
   * Not if it ends in a folded part, where the cursor would not be seen.
   */
  focusFromBelow = (clientY: number): boolean => {
    const { view } = this;
    if (!view.editable || clientY <= view.dom.getBoundingClientRect().bottom) {
      return false;
    }
    if (view.dom.lastElementChild?.classList.contains("folded-content")) {
      return false;
    }
    this.focusAtEnd();
    return true;
  };

  /** The blocks of text (paragraphs, headings, items...): their text */
  textBlocks = () =>
    textBlocksOf(this.view.state.doc).map(({ index, node }) => ({
      index,
      text: node.textContent,
      type: node.type.name,
    }));

  /** The block of text the cursor is in, or the one after it; -1 if none */
  blockAtCursor = () => {
    const { from } = this.view.state.selection;
    const blocks = textBlocksOf(this.view.state.doc);
    const found = blocks.find(
      ({ pos, node }) => from >= pos && from <= pos + node.nodeSize
    );
    return found?.index ?? blocks.find(({ pos }) => pos >= from)?.index ?? -1;
  };

  /** The cursor at the start of the block, shown in the middle of the editor */
  goToBlock = (index: number) => {
    const block = textBlocksOf(this.view.state.doc)[index];
    if (!block) return false;
    const { state } = this.view;
    this.view.dispatch(
      state.tr.setSelection(Selection.near(state.doc.resolve(block.pos + 1)))
    );
    const dom = this.view.nodeDOM(block.pos);
    if (dom instanceof HTMLElement)
      dom.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  };

  /**
   * Insert markdown as blocks: after the top block at a point of the window
   * (a drop), or else at the cursor; an empty paragraph there is replaced.
   * The cursor goes after it, shown. False if read only, or not parsed.
   */
  insertMarkdown = (markdown: string, at?: { left: number; top: number }) => {
    const { view } = this;
    if (!view.editable) return false;
    const { state } = view;
    const pos =
      (at ? view.posAtCoords(at)?.pos : undefined) ?? state.selection.to;
    let content;
    try {
      content = this.parseMarkdown(markdown).content;
    } catch {
      return false;
    }
    const $pos = state.doc.resolve(pos);
    const top = $pos.depth ? $pos.node(1) : undefined;
    const tr = state.tr;
    let end: number;
    if (top?.isTextblock && top.content.size === 0) {
      const from = $pos.before(1);
      tr.replaceWith(from, $pos.after(1), content);
      end = from + content.size;
    } else {
      const from = $pos.depth ? $pos.after(1) : pos;
      tr.insert(from, content);
      end = from + content.size;
    }
    // to write on below it: in an empty paragraph after it
    const next = tr.doc.resolve(end).nodeAfter;
    const paragraph = state.schema.nodes.paragraph;
    if (!(next?.type === paragraph && next.content.size === 0)) {
      tr.insert(end, paragraph.create());
    }
    tr.setSelection(Selection.near(tr.doc.resolve(end + 1))).scrollIntoView();
    view.dispatch(tr);
    view.focus();
    return true;
  };

  /** Marks blocks of text: these, in place of those before */
  setBlockMarks = (marks: BlockMark[]) => {
    this.view.dispatch(setBlockMarks(this.view.state, marks));
  };

  getHeadings = () => {
    return getHeadings(this.view.state.doc);
  };

  getTasks = () => {
    return getTasks(this.view.state.doc);
  };

  // the same object while the props do not change: a new one would re-render
  // every styled component under the ThemeProvider
  theme = () => {
    const { dark, theme: custom } = this.props;
    const cache = this.themeCache;
    if (!cache || cache.dark !== dark || cache.custom !== custom) {
      const givenTheme: typeof theme = dark ? darkTheme : lightTheme;
      this.themeCache = {
        dark,
        custom,
        value: { ...givenTheme, ...custom },
      };
    }
    return (this.themeCache as NonNullable<typeof cache>).value;
  };

  // the last one only: memoizing every dictionary object passed in would
  // keep them all
  dictionary = (provided?: Partial<typeof baseDictionary>) => {
    if (!this.dictionaryCache || this.dictionaryCache.provided !== provided) {
      this.dictionaryCache = {
        provided,
        value: { ...baseDictionary, ...provided },
      };
    }
    return this.dictionaryCache.value;
  };

  render() {
    const { dir, readOnly, readOnlyWriteCheckboxes, style, className } =
      this.props;
    const { isRTL } = this.state;
    const dictionary = this.dictionary(this.props.dictionary);

    return (
      <Flex
        style={style}
        className={className}
        $align="flex-start"
        $justify="center"
      >
        <ThemeProvider theme={this.theme()}>
          <React.Fragment>
            <EditorElement
              dir={dir}
              $rtl={isRTL}
              $readOnly={readOnly}
              $readOnlyWriteCheckboxes={readOnlyWriteCheckboxes}
              ref={this.elementRef}
            />
            {!readOnly && this.view && (
              <React.Fragment>
                <SelectionToolbar
                  view={this.view}
                  dictionary={dictionary}
                  commands={this.commands}
                  rtl={isRTL}
                  isTemplate={this.props.template === true}
                  onOpen={this.handleOpenSelectionMenu}
                  onClose={this.handleCloseSelectionMenu}
                  onSearchLink={this.props.onSearchLink}
                  onCreateLink={this.props.onCreateLink}
                  onSearchSelectText={this.props.onSearchSelectText}
                  onCreateIssue={this.props.onCreateIssue}
                  onLookUpText={this.props.onLookUpText}
                  canLookUpText={this.props.canLookUpText}
                  selectionActions={this.props.selectionActions}
                  aiActions={this.props.aiActions}
                  serializer={this.serializer}
                  parseMarkdown={this.parseMarkdown}
                  onOpenLink={this.props.onOpenLink}
                  onShowToast={this.props.onShowToast}
                  isEditableImage={this.props.isEditableImage}
                  onEditImage={this.props.onEditImage}
                />
                <LinkToolbar
                  view={this.view}
                  dictionary={dictionary}
                  isActive={this.state.linkMenuOpen}
                  onClose={this.handleCloseLinkMenu}
                  onCreateLink={this.props.onCreateLink}
                  onSearchLink={this.props.onSearchLink}
                  onSearchItem={
                    this.state.isItemSearch
                      ? this.props.onSearchItem
                      : undefined
                  }
                  onSearchHashTag={
                    this.state.isHashTagSearch
                      ? this.props.onSearchHashTag
                      : undefined
                  }
                  onOpenLink={this.props.onOpenLink}
                  showPreview={this.props.showPreview}
                  onShowPreview={this.props.onShowPreview}
                  onShowToast={this.props.onShowToast}
                  searchTriggerOpen={this.state.searchTriggerOpen}
                  resetSearchTrigger={() =>
                    this.setState({
                      searchTriggerOpen: false,
                      isItemSearch: false,
                      isHashTagSearch: false,
                    })
                  }
                  isItemSearch={this.state.isItemSearch}
                  isHashTagSearch={this.state.isHashTagSearch}
                />
                <SlashMenu
                  view={this.view}
                  commands={this.commands}
                  dictionary={dictionary}
                  rtl={isRTL}
                  isActive={this.state.slashMenuOpen}
                  search={this.state.slashMenuSearch}
                  isSlash={this.state.slashOrBlock}
                  onClose={this.handleCloseSlashMenu}
                  onLinkToolbarOpen={this.handleOpenLinkMenu}
                  onShowToast={this.props.onShowToast}
                  attachFile={this.props.attachFile}
                  handleSrc={this.handleSrc}
                  uploadFile={this.props.uploadFile}
                  onFileUploadStart={this.props.onFileUploadStart}
                  onFileUploadStop={this.props.onFileUploadStop}
                  onCreateDrawing={this.props.onCreateDrawing}
                  embeds={this.props.embeds || []}
                />
              </React.Fragment>
            )}
          </React.Fragment>
        </ThemeProvider>
      </Flex>
    );
  }
}

export default MsEditor;
