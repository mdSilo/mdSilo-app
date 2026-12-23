import styled from "styled-components";

// transient props ($): styled-components does not pass them to the DOM
export const StyledEditor = styled("div")<{
  $rtl: boolean;
  $readOnly?: boolean;
  $readOnlyWriteCheckboxes?: boolean;
}>`
  color: ${(props) => props.theme.text};
  background: ${(props) => props.theme.background};
  font-family: ${(props) => props.theme.fontFamily};
  font-size: ${(props) =>
    1.1 * (props.theme.fontScale ? props.theme.fontScale[0] : 1)}em;
  line-height: ${(props) =>
    1.6 * (props.theme.fontScale ? props.theme.fontScale[1] : 1)}em;
  font-weight: ${(props) =>
    400 * (props.theme.fontScale ? props.theme.fontScale[2] : 1)};
  width: 100%;

  .ProseMirror {
    position: relative;
    outline: none;
    word-wrap: break-word;
    white-space: pre-wrap;
    white-space: break-spaces;
    -webkit-font-variant-ligatures: none;
    font-variant-ligatures: none;
    font-feature-settings: "liga" 0; /* the above doesn't seem to work in Edge */
  }

  pre {
    white-space: pre-wrap;
  }

  li {
    position: relative;
  }

  .image {
    text-align: center;
    max-width: 100%;
    clear: both;

    img {
      pointer-events: ${(props) => (props.$readOnly ? "initial" : "none")};
      display: inline-block;
      max-width: 100%;
    }

    .ProseMirror-selectednode img {
      pointer-events: initial;
    }
  }

  .image.placeholder {
    position: relative;
    background: ${(props) => props.theme.background};
    margin-bottom: calc(28px + 1.2em);

    img {
      opacity: 0.5;
    }
  }

  .image-replacement-uploading {
    img {
      opacity: 0.5;
    }
  }

  .image-right-50 {
    float: right;
    width: 50%;
    margin-left: 2em;
    margin-bottom: 1em;
    clear: initial;
  }

  .image-left-50 {
    float: left;
    width: 50%;
    margin-right: 2em;
    margin-bottom: 1em;
    clear: initial;
  }

  .ProseMirror-hideselection *::selection {
    background: transparent;
  }
  .ProseMirror-hideselection *::-moz-selection {
    background: transparent;
  }
  .ProseMirror-hideselection {
    caret-color: transparent;
  }

  .ProseMirror-selectednode {
    outline: 2px solid
      ${(props) => (props.$readOnly ? "transparent" : props.theme.selected)};
  }

  /* Make sure li selections wrap around markers */

  li.ProseMirror-selectednode {
    outline: none;
  }

  li.ProseMirror-selectednode:after {
    content: "";
    position: absolute;
    left: ${(props) => (props.$rtl ? "-2px" : "-32px")};
    right: ${(props) => (props.$rtl ? "-32px" : "-2px")};
    top: -2px;
    bottom: -2px;
    border: 2px solid ${(props) => props.theme.selected};
    pointer-events: none;
  }

  .caption {
    border: 0;
    display: block;
    font-style: italic;
    font-weight: normal;
    font-size: 13px;
    color: ${(props) => props.theme.textSecondary};
    padding: 8px 0 4px;
    line-height: 16px;
    text-align: center;
    min-height: 1em;
    outline: none;
    background: none;
    resize: none;
    user-select: text;
    margin: 0 auto !important;
    width: 100%;
    max-width: 100vw;
  }

  .ProseMirror[contenteditable="false"] {
    .caption {
      pointer-events: none;
    }
    .caption:empty {
      visibility: hidden;
    }
  }

  h1 {
    font-size: xx-large;
  }
  h2 {
    font-size: x-large;
  }
  h3 {
    font-size: large;
  }
  h4 {
    font-size: medium;
  }

  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    margin: 1em 0 0.5em;
    font-weight: ${(props) =>
      500 * (props.theme.fontScale ? props.theme.fontScale[2] : 1)};
    cursor: text;

    &:not(.placeholder):before {
      display: ${(props) => (props.$readOnly ? "none" : "inline-block")};
      font-family: ${(props) => props.theme.fontFamilyMono};
      color: ${(props) => props.theme.textSecondary};
      font-size: 13px;
      line-height: 0;
      margin-${(props) => (props.$rtl ? "right" : "left")}: -24px;
      transition: opacity 150ms ease-in-out;
      opacity: 0;
      width: 24px;
    }

    &:hover,
    &:focus-within {
      .heading-actions {
        opacity: 1;
      }
    }
  }

  .heading-content {
    &:before {
      content: "";
      display: inline;
    }
  }

  .hashtag-name,
  .heading-name {
    color: ${(props) => props.theme.text};

    &:hover {
      text-decoration: none;
    }
  }

  a:first-child {
    h1,
    h2,
    h3,
    h4,
    h5,
    h6 {
      margin-top: 0;
    }
  }

  h1:not(.placeholder):before {
    content: "H1";
  }
  h2:not(.placeholder):before {
    content: "H2";
  }
  h3:not(.placeholder):before {
    content: "H3";
  }
  h4:not(.placeholder):before {
    content: "H4";
  }
  h5:not(.placeholder):before {
    content: "H5";
  }
  h6:not(.placeholder):before {
    content: "H6";
  }

  .ProseMirror-focused {
    h1,
    h2,
    h3,
    h4,
    h5,
    h6 {
      &:not(.placeholder):before {
        opacity: 1;
      }
    }
  }

  .heading-anchor,
  .heading-fold {
    display: inline-block;
    color: ${(props) => props.theme.text};
    opacity: .75;
    cursor: pointer;
    background: none;
    outline: none;
    border: 0;
    margin: 0;
    padding: 0;
    text-align: left;
    font-family: ${(props) => props.theme.fontFamilyMono};
    font-size: 14px;
    line-height: 0;
    width: 12px;
    height: 24px;

    &:focus,
    &:hover {
      opacity: 1;
    }
  }

  .heading-actions {
    opacity: 0;
    background: ${(props) => props.theme.background};
    margin-${(props) => (props.$rtl ? "right" : "left")}: -26px;
    flex-direction: ${(props) => (props.$rtl ? "row-reverse" : "row")};
    display: inline-flex;
    position: relative;
    top: -2px;
    width: 26px;
    height: 24px;

    &.collapsed {
      opacity: 1;
    }

    &.collapsed .heading-anchor {
      opacity: 0;
    }

    &.collapsed .heading-fold {
      opacity: 1;
    }
  }

  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    &:hover {
      .heading-anchor {
        opacity: 0.75 !important;
      }
      .heading-anchor:hover {
        opacity: 1 !important;
      }
    }
  }

  .heading-fold {
    display: inline-block;
    transform-origin: center;
    padding: 0;

    &.collapsed {
      transform: rotate(${(props) => (props.$rtl ? "90deg" : "-90deg")});
      transition-delay: 0.1s;
      opacity: 1;
    }
  }

  .hashtag-node {
    color: ${(props) => props.theme.hashtag};
  }

  .placeholder:before {
    display: block;
    opacity: 0;
    transition: opacity 150ms ease-in-out;
    content: ${(props) => (props.$readOnly ? "" : "attr(data-empty-text)")};
    pointer-events: none;
    height: 0;
    color: ${(props) => props.theme.placeholder};
  }

  /** Show the placeholder if focused or the first visible item nth(2) accounts for block insert trigger */
  .ProseMirror-focused .placeholder:before,
  .placeholder:nth-child(1):before,
  .placeholder:nth-child(2):before {
    opacity: 1;
  }

  .notice-block {
    display: flex;
    align-items: center;    
    border-radius: 4px;
    padding: 8px 16px;
    margin: 8px 0;
    background: ${(props) => props.theme.noticeInfoBackground};
    color: ${(props) => props.theme.noticeInfoText};

    a {
      color: ${(props) => props.theme.noticeInfoText};
    }

    a:not(.heading-name), a:not(.hashtag-name) {
      text-decoration: underline;
    }
  }

  .notice-block .content {
    flex-grow: 1;
    min-width: 0;
  }

  .notice-block .icon {
    width: 24px;
    height: 24px;
    align-self: flex-start;
    margin-${(props) => (props.$rtl ? "left" : "right")}: 4px;
    position: relative;
    top: 1px;
  }

  .notice-block .icon svg {
    margin: 1em 0;
  }

  .notice-block.tip {
    background: ${(props) => props.theme.noticeTipBackground};
    color: ${(props) => props.theme.noticeTipText};

    a {
      color: ${(props) => props.theme.noticeTipText};
    }
  }

  .notice-block.warning {
    background: ${(props) => props.theme.noticeWarningBackground};
    color: ${(props) => props.theme.noticeWarningText};

    a {
      color: ${(props) => props.theme.noticeWarningText};
    }
  }

  blockquote {
    border-inline-start: 3px solid ${(props) => props.theme.quote};
    margin: 5px;
    padding-inline-start: 5px;
    font-style: italic;
  }

  /* comments <!-- ... -->: shown muted, not in the rendered html */
  .comment-block,
  .comment-inline {
    color: ${(props) => props.theme.textSecondary};
    font-family: ${(props) => props.theme.fontFamilyMono};
    font-size: 90%;
    white-space: pre-wrap;
    opacity: 0.8;
  }

  .comment-block {
    margin: 0.5em 0;
    padding: 2px 8px;
    border-inline-start: 3px dashed ${(props) => props.theme.placeholder};
  }

  .comment-block::before,
  .comment-block::after,
  .comment-inline::before,
  .comment-inline::after {
    color: ${(props) => props.theme.placeholder};
    user-select: none;
  }

  .comment-block::before,
  .comment-inline::before {
    content: "<!--";
  }

  .comment-block::after,
  .comment-inline::after {
    content: "-->";
  }

  b,
  strong {
    font-weight: ${(props) =>
      600 * (props.theme.fontScale ? props.theme.fontScale[2] : 1)};
  }

  .template-placeholder {
    color: ${(props) => props.theme.placeholder};
    border-bottom: 1px dotted ${(props) => props.theme.placeholder};
    border-radius: 2px;
    cursor: text;

    &:hover {
      border-bottom: 1px dotted
        ${(props) =>
          props.$readOnly
            ? props.theme.placeholder
            : props.theme.textSecondary};
    }
  }

  p {
    margin: 1em 0;

    span:first-child + br:last-child {
      display: none;
    }
  }

  a {
    color: ${(props) => props.theme.link};
    cursor: pointer;
    text-decoration: none
  }
  a:hover {
    text-decoration: underline;
  }

  .hashtag-link {
    color: ${(props) => props.theme.hashtag};
    cursor: pointer;
  }
  .hashtag-link:before {
    content: "#";
    display: inline;
  }

  .link-anchor {
    font-size: 12px;
    padding: 0 2px;
  }

  ol {
    list-style-type: decimal !important;
  }
  
  ul {
    list-style-type: disc !important;
  }

  ul,
  ol {
    margin: ${(props) => (props.$rtl ? "0 -26px 0 0.1em" : "0 0.1em 0 -26px")};
    padding: ${(props) => (props.$rtl ? "0 44px 0 0" : "0 0 0 44px")};
  }

  ol ol {
    list-style: lower-alpha;
  }

  ol ol ol {
    list-style: lower-roman;
  }

  ul.checkbox_list {
    padding: 0;
    margin: ${(props) => (props.$rtl ? "0 -24px 0 0" : "0 0 0 -24px")};
  }

  ul li,
  ol li {
    position: relative;
    white-space: initial;

    p {
      white-space: pre-wrap;
    }

    > div {
      width: 100%;
    }
  }

  ul.checkbox_list > li {
    display: flex;
    list-style: none;
    padding-${(props) => (props.$rtl ? "right" : "left")}: 24px;
  }

  /* a task among plain items: its box is where the bullet of these is */
  ul:not(.checkbox_list) > li[data-type="checkbox_item"] {
    display: flex;
    list-style: none;
    margin-inline-start: -18px;
  }

  /* numbered: its box is after the number */
  ol > li[data-type="checkbox_item"] {
    > span {
      position: absolute;
      inset-inline-start: 0;
    }

    > span input {
      margin-inline-start: 0;
    }

    > div {
      box-sizing: border-box;
      padding-inline-start: 24px;
    }
  }

  li[data-type="checkbox_item"].checked > div > p {
    color: ${(props) => props.theme.textSecondary};
    text-decoration: underline;
  }

  ul li.ProseMirror-selectednode::after,
  ol li.ProseMirror-selectednode::after {
    display: none;
  }

  li[data-type="checkbox_item"] input {
    cursor: pointer;
    pointer-events: ${(props) =>
      props.$readOnly && !props.$readOnlyWriteCheckboxes ? "none" : "initial"};
    opacity: ${(props) =>
      props.$readOnly && !props.$readOnlyWriteCheckboxes ? 0.75 : 1};
    margin: 0 0.5em 0 0.5em;
    width: 14px;
    height: 14px;
  }

  li p:first-child {
    margin: 0;
    word-break: break-word;
  }

  hr {
    position: relative;
    height: 1em;
    border: 0;
  }

  hr:before {
    content: "";
    display: block;
    position: absolute;
    border-top: 1px solid ${(props) => props.theme.horizontalRule};
    top: 0.5em;
    left: 0;
    right: 0;
  }

  hr.page-break {
    page-break-after: always;
  }

  hr.page-break:before {
    border-top: 1px dashed ${(props) => props.theme.horizontalRule};
  }

  code {
    border-radius: 4px;
    border: 1px solid ${(props) => props.theme.codeBorder};
    background: ${(props) => props.theme.codeBackground};
    padding: 3px 4px;
    font-family: ${(props) => props.theme.fontFamilyMono};
    font-size: 80%;
  }

  mark {
    border-radius: 1px;
    color: ${(props) => props.theme.textHighlightForeground};
    background: ${(props) => props.theme.textHighlight};

    a {
      color: ${(props) => props.theme.textHighlightForeground};
    }
  }

  /* the buttons always shown at the right: they do not move on hover */
  .code-actions {
    display: flex;
    flex-direction: row-reverse;
    align-items: center;
    gap: 8px;
    position: absolute;
    z-index: 1;
    top: 12px;
    right: 12px;
  }

  .code-block,
  .notice-block {
    position: relative;

    select,
    button {
      background: ${(props) => props.theme.blockToolbarBackground};
      color: ${(props) => props.theme.blockToolbarItem};
      border-width: 1px;
      font-size: 13px;
      display: none;
      position: absolute;
      border-radius: 4px;
      padding: 2px;
      z-index: 1;
      top: 4px;
    }

    .code-actions select,
    .code-actions button {
      position: static;
    }

    &.notice-block {
      select,
      button {
        ${(props) => (props.$rtl ? "left" : "right")}: 4px;
      }
    }

    button {
      padding: 2px 4px;
    }

    &:hover {
      select {
        display: ${(props) => (props.$readOnly ? "none" : "inline")};
      }

      button {
        display: ${(props) => (props.$readOnly ? "inline" : "none")};
      }
    }

    select:focus,
    select:active {
      display: inline;
    }

    button.show-source-button {
      display: none;
    }
    button.show-diagram-button {
      display: inline;
    }
  
    &.code-hidden { 
      button,
      select,
      button.show-diagram-button {
        display: none;
      }
  
      button.show-source-button {
        display: inline;
      }
  
      pre {
        display: none;
      }
    }
  }

  .code-block.with-line-numbers {
    pre {
      padding-left: calc(var(--line-number-gutter-width, 0) * 1em + 1.5em);
    }
  
    &:after {
      content: attr(data-line-numbers);
      position: absolute;
      padding-left: 1em;
      left: 1px;
      top: calc(1px + 0.75em);
      width: calc(var(--line-number-gutter-width,0) * 1em + .25em);
      word-break: break-all;
      white-space: break-spaces;
      font-family: ${(props) => props.theme.fontFamilyMono};
      font-size: 13px;
      line-height: 1.4em;
      color: ${(props) => props.theme.textTertiary};
      background: ${(props) => props.theme.codeBackground};
      text-align: right;
      font-variant-numeric: tabular-nums;
      user-select: none;
    }
  }

  .abcjs-diagram-wrapper,
  .mermaid-diagram-wrapper,
  .echarts-diagram-wrapper,
  .smiles-diagram-wrapper,
  .rendered-diagram-wrapper {
    display: flex;
    align-items: center;
    justify-content: center;
    background: ${(props) => props.theme.codeBackground};
    border-radius: 6px;
    border: 1px solid ${(props) => props.theme.codeBorder};
    padding: 8px;
    user-select: none;
    cursor: default;
  
    * {
      font-family: ${(props) => props.theme.fontFamily};
    }
  
    &.diagram-hidden {
      display: none;
    }
  }

  /* drawn outside the editor: kept in its box, whatever its styles */
  .rendered-diagram-wrapper {
    contain: paint;
    overflow: auto;

    svg {
      max-width: 100%;
      height: auto;
    }
  }

  .smiles-diagram-wrapper {
    flex-wrap: wrap;
    gap: 8px;

    svg {
      max-width: 100%;
      height: auto !important;
    }
  }

  .abcjs-audio-wrapper {
    height: 35px;
    margin: 2px 2px 2px 2px;
  }

  pre {
    display: block;
    overflow-x: auto;
    padding: 0.75em 1em;
    line-height: 1.4em;
    position: relative;
    background: ${(props) => props.theme.codeBackground};
    border-radius: 4px;
    border: 1px solid ${(props) => props.theme.codeBorder};

    -webkit-font-smoothing: initial;
    font-family: ${(props) => props.theme.fontFamilyMono};
    font-size: 13px;
    direction: ltr;
    text-align: left;
    white-space: pre;
    word-spacing: normal;
    word-break: normal;
    -moz-tab-size: 4;
    -o-tab-size: 4;
    tab-size: 4;
    -webkit-hyphens: none;
    -moz-hyphens: none;
    -ms-hyphens: none;
    hyphens: none;
    color: ${(props) => props.theme.code};
    margin: 0;

    code {
      font-size: 13px;
      background: none;
      padding: 0;
      border: 0;
    }
  }

  .token.comment,
  .token.prolog,
  .token.doctype,
  .token.cdata {
    color: ${(props) => props.theme.codeComment};
  }

  .token.punctuation {
    color: ${(props) => props.theme.codePunctuation};
  }

  .token.namespace {
    opacity: 0.7;
  }

  .token.operator,
  .token.boolean,
  .token.number {
    color: ${(props) => props.theme.codeNumber};
  }

  .token.property {
    color: ${(props) => props.theme.codeProperty};
  }

  .token.tag {
    color: ${(props) => props.theme.codeTag};
  }

  .token.string {
    color: ${(props) => props.theme.codeString};
  }

  .token.selector {
    color: ${(props) => props.theme.codeSelector};
  }

  .token.attr-name {
    color: ${(props) => props.theme.codeAttr};
  }

  .token.entity,
  .token.url,
  .language-css .token.string,
  .style .token.string {
    color: ${(props) => props.theme.codeEntity};
  }

  .token.attr-value,
  .token.keyword,
  .token.control,
  .token.directive,
  .token.unit {
    color: ${(props) => props.theme.codeKeyword};
  }

  .token.function {
    color: ${(props) => props.theme.codeFunction};
  }

  .token.statement,
  .token.regex,
  .token.atrule {
    color: ${(props) => props.theme.codeStatement};
  }

  .token.placeholder,
  .token.variable {
    color: ${(props) => props.theme.codePlaceholder};
  }

  .token.deleted {
    text-decoration: line-through;
  }

  .token.inserted {
    border-bottom: 1px dotted ${(props) => props.theme.codeInserted};
    text-decoration: none;
  }

  .token.italic {
    font-style: italic;
  }

  .token.important,
  .token.bold {
    font-weight: bold;
  }

  .token.important {
    color: ${(props) => props.theme.codeImportant};
  }

  .token.entity {
    cursor: help;
  }

  .table-full-width {
    transform: translateX(calc(50% + 32px + var(--container-width) * -0.5 + var(--full-width-transform-offset)));

    .table-scrollable,
    table {
      width: calc(var(--container-width) - ${32 * 2}px);
    }

    &.table-shadow-right::after {
      left: calc(var(--container-width) - ${32 * 3}px);
    }
  }

  table {
    width: 100%;
    border-collapse: collapse;
    border-radius: 4px;
    margin-top: 1em;
    box-sizing: border-box;

    * {
      box-sizing: border-box;
    }

    tr {
      position: relative;
      border-bottom: 1px solid ${(props) => props.theme.divider};
    }

    td,
    th {
      position: relative;
      vertical-align: top;
      border: 1px solid ${(props) => props.theme.divider};
      position: relative;
      padding: 4px 8px;
      text-align: start;
      min-width: 100px;
      font-weight: normal;
    }

    th {
      background: ${(props) => props.theme.background};
      color: ${(props) => props.theme.textSecondary};
      font-weight: 500;
    }

    td .component-embed {
      padding: 4px 0;
    }

    .selectedCell {
      background: ${(props) =>
        props.$readOnly ? "inherit" : props.theme.tableSelectedBackground};

      /* fixes Firefox background color painting over border:
      * https://bugzilla.mozilla.org/show_bug.cgi?id=688556 */
      background-clip: padding-box;
    }

    .table-add-row,
    .table-add-column,
    .table-grip,
    .table-grip-column,
    .table-grip-row {
      @media print {
        display: none;
      }
    }

    .table-add-row,
    .table-add-column {
      display: block;
      position: absolute;
      background: ${(props) => props.theme.accent};
      cursor: var(--pointer);

      &:hover::after {
        width: 16px;
        height: 16px;
        z-index: 20;
        background-color: ${(props) => props.theme.accent};
        /* a plus: drawn, an image can not have a color of the theme */
        background-image:
          linear-gradient(
            ${(props) => props.theme.accentText} 0 0
          ),
          linear-gradient(
            ${(props) => props.theme.accentText} 0 0
          );
        background-size:
          10px 2px,
          2px 10px;
        background-position: center;
        background-repeat: no-repeat;
      }

      // extra clickable area
      &::before {
        content: "";
        display: block;
        cursor: var(--pointer);
        position: absolute;
        width: 24px;
        height: 24px;
      }
    }

    /* the handles: by the start and end of the line, so also right to left */
    .table-add-row {
      bottom: -1px;
      inset-inline-start: -16px;
      width: 0;
      height: 2px;

      &::after {
        content: "";
        position: absolute;
        bottom: -1px;
        inset-inline-start: -10px;
        width: 4px;
        height: 4px;
        display: ${(props) => (props.$readOnly ? "none" : "block")};
        border-radius: 100%;
        background-color: ${(props) => props.theme.divider};
      }

      &:hover {
        width: calc(var(--table-width) - ${32 * 1.5}px);
      }

      &:hover::after {
        bottom: -7.5px;
        inset-inline-start: -16px;
      }

      // extra clickable area
      &::before {
        bottom: -12px;
        inset-inline-start: -18px;
      }

      &.first {
        bottom: auto;
        top: -1px;

        &::before {
          bottom: auto;
          top: -12px;
        }
      }
    }

    .table-add-column {
      top: -16px;
      inset-inline-end: -1px;
      width: 2px;
      height: 0;

      &::after {
        content: "";
        position: absolute;
        top: -10px;
        inset-inline-end: -1px;
        width: 4px;
        height: 4px;
        display: ${(props) => (props.$readOnly ? "none" : "block")};
        border-radius: 100%;
        background-color: ${(props) => props.theme.divider};
      }

      &:hover {
        height: calc(var(--table-height) - 32px + 6px);
      }

      &:hover::after {
        top: -16px;
        inset-inline-end: -7px;
      }

      // extra clickable area
      &::before {
        top: -16px;
        inset-inline-end: -12px;
      }

      &.first {
        inset-inline-end: auto;
        inset-inline-start: -1px;

        &::before {
          inset-inline-end: auto;
          inset-inline-start: -12px;
        }
      }
    }

    .table-grip-column {
      /* usage of ::after for all of the table grips works around a bug in
      * prosemirror-tables that causes Safari to hang when selecting a cell
      * in an empty table:
      * https://github.com/ProseMirror/prosemirror/issues/947 */
      &::after {
        content: "";
        cursor: var(--pointer);
        position: absolute;
        top: -16px;
        inset-inline-start: 0;
        width: 100%;
        height: 12px;
        background: ${(props) => props.theme.divider};
        display: ${(props) => (props.$readOnly ? "none" : "block")};
      }

      &:hover::after {
        background: ${(props) => props.theme.text};
      }
      &.first::after {
        border-start-start-radius: 3px;
        border-end-start-radius: 3px;
      }
      &.last::after {
        border-start-end-radius: 3px;
        border-end-end-radius: 3px;
      }
      &.selected::after {
        background: ${(props) => props.theme.tableSelected};
      }
    }

    .table-grip-row {
      &::after {
        content: "";
        cursor: var(--pointer);
        position: absolute;
        inset-inline-start: -16px;
        top: 0;
        height: 100%;
        width: 12px;
        background: ${(props) => props.theme.divider};
        border-color: ${(props) => props.theme.background};
        display: ${(props) => (props.$readOnly ? "none" : "block")};
      }

      &:hover::after {
        background: ${(props) => props.theme.text};
      }
      &.first::after {
        border-start-start-radius: 3px;
        border-start-end-radius: 3px;
      }
      &.last::after {
        border-end-start-radius: 3px;
        border-end-end-radius: 3px;
      }
      &.selected::after {
        background: ${(props) => props.theme.tableSelected};
      }
    }

    .table-grip {
      &::after {
        content: "";
        cursor: var(--pointer);
        background: ${(props) => props.theme.divider};
        width: 13px;
        height: 13px;
        border-radius: 13px;
        border: 2px solid ${(props) => props.theme.background};
        position: absolute;
        top: -18px;
        inset-inline-start: -18px;
        display: ${(props) => (props.$readOnly ? "none" : "block")};
        z-index: 10;
      }

      &:hover::after {
        background: ${(props) => props.theme.text};
      }
      &.selected::after {
        background: ${(props) => props.theme.tableSelected};
      }
    }
  }

  /* the room around a table, for its handles, is over the blocks next to it:
     clicks go through it, but for the scrollbar of a wide table */
  .table-wrapper {
    position: relative;
    pointer-events: none;

    table,
    &.table-shadow-left > .table-scrollable,
    &.table-shadow-right > .table-scrollable {
      pointer-events: auto;
    }
  }

  /* and a box above a wide table stays over it */
  li[data-type="checkbox_item"] input {
    position: relative;
    z-index: 1;
  }

  .table-scrollable {
    position: relative;
    margin: -1em -32px -0.5em;
    scrollbar-width: thin;
    scrollbar-color: transparent transparent;
    overflow-y: hidden;
    overflow-x: auto;
    padding-top: 1em;
    padding-bottom: .5em;
    padding-left: 32px;
    padding-right: 32px;
    transition: border 250ms ease-in-out 0s;

    &:hover {
      scrollbar-color: ${(props) => props.theme.scrollbarThumb} ${(props) =>
        props.theme.scrollbarBackground};
    }

    & ::-webkit-scrollbar {
      height: 14px;
      background-color: transparent;
    }

    &:hover ::-webkit-scrollbar {
      background-color: ${(props) => props.theme.scrollbarBackground};
    }

    & ::-webkit-scrollbar-thumb {
      background-color: transparent;
      border: 3px solid transparent;
      border-radius: 7px;
    }

    &:hover ::-webkit-scrollbar-thumb {
      background-color: ${(props) => props.theme.scrollbarThumb};
      border-color: ${(props) => props.theme.scrollbarBackground};
    }
  }

  .table-shadow-left::before,
  .table-shadow-right::after {
    content: "";
    position: absolute;
    top: 1px;
    bottom: 0;
    left: -1em;
    width: 32px;
    z-index: 20;
    transition: box-shadow 250ms ease-in-out;
    border: 0px solid transparent;
    pointer-events: none;
  }

  .table-shadow-left::before {
    left: -32px;
    right: auto;
    box-shadow: 16px 0 16px -16px inset rgba(0, 0, 0, ${(props) =>
      props.theme.isDark ? 1 : 0.25});
    border-left: 32px solid ${(props) => props.theme.background};
  }

  .table-shadow-right::after {
    right: -32px;
    left: auto;
    box-shadow: -16px 0 16px -16px inset rgba(0, 0, 0, ${(props) =>
      props.theme.isDark ? 1 : 0.25});
    border-right: 32px solid ${(props) => props.theme.background};
  }

  .scrollable-wrapper {
    position: relative;
    margin: 0.5em 0px;
    scrollbar-width: thin;
    scrollbar-color: transparent transparent;

    &:hover {
      scrollbar-color: ${(props) => props.theme.scrollbarThumb} ${(props) =>
        props.theme.scrollbarBackground};
    }

    & ::-webkit-scrollbar {
      height: 14px;
      background-color: transparent;
    }

    &:hover ::-webkit-scrollbar {
      background-color: ${(props) => props.theme.scrollbarBackground};
    }

    & ::-webkit-scrollbar-thumb {
      background-color: transparent;
      border: 3px solid transparent;
      border-radius: 7px;
    }

    &:hover ::-webkit-scrollbar-thumb {
      background-color: ${(props) => props.theme.scrollbarThumb};
      border-color: ${(props) => props.theme.scrollbarBackground};
    }
  }

  .scrollable {
    overflow-y: hidden;
    overflow-x: auto;
    padding-${(props) => (props.$rtl ? "right" : "left")}: 1em;
    margin-${(props) => (props.$rtl ? "right" : "left")}: -1em;
    border-${(props) => (props.$rtl ? "right" : "left")}: 1px solid transparent;
    border-${(props) => (props.$rtl ? "left" : "right")}: 1px solid transparent;
    transition: border 250ms ease-in-out 0s;
  }

  .scrollable-shadow {
    position: absolute;
    top: 0;
    bottom: 0;
    ${(props) => (props.$rtl ? "right" : "left")}: -1em;
    width: 16px;
    transition: box-shadow 250ms ease-in-out;
    border: 0px solid transparent;
    border-${(props) => (props.$rtl ? "right" : "left")}-width: 1em;
    pointer-events: none;

    &.left {
      box-shadow: 16px 0 16px -16px inset rgba(0, 0, 0, ${(props) =>
        props.theme.isDark ? 1 : 0.25});
      border-left: 1em solid ${(props) => props.theme.background};
    }

    &.right {
      right: 0;
      left: auto;
      box-shadow: -16px 0 16px -16px inset rgba(0, 0, 0, ${(props) =>
        props.theme.isDark ? 1 : 0.25});
    }
  }

  .slash-menu-trigger {
    display: ${(props) => (props.$readOnly ? "none" : "inline")};
    color: ${(props) => props.theme.textSecondary};
    font-size: 24px;
    background: none;
    position: absolute;
    transition: color 150ms cubic-bezier(0.175, 0.885, 0.32, 1.275),
      transform 150ms cubic-bezier(0.175, 0.885, 0.32, 1.275),
      opacity 150ms ease-in-out;
    outline: none;
    border: 0;
    padding: 0;
    margin-top: 1px;
    margin-${(props) => (props.$rtl ? "right" : "left")}: -24px;

    &:hover,
    &:focus {
      cursor: pointer;
      transform: scale(1.2);
      color: ${(props) => props.theme.text};
    }
  }

  .ProseMirror-focused .slash-menu-trigger,
  .slash-menu-trigger:active,
  .slash-menu-trigger:focus {
    opacity: 1;
    pointer-events: initial;
  }

  .ProseMirror-gapcursor {
    display: none;
    pointer-events: none;
    position: absolute;
  }

  .ProseMirror-gapcursor:after {
    content: "";
    display: block;
    position: absolute;
    top: -2px;
    width: 20px;
    border-top: 1px solid ${(props) => props.theme.cursor};
    animation: ProseMirror-cursor-blink 1.1s steps(2, start) infinite;
  }

  .folded-content {
    display: none;
  }

  @keyframes ProseMirror-cursor-blink {
    to {
      visibility: hidden;
    }
  }

  .ProseMirror-focused .ProseMirror-gapcursor {
    display: block;
  }

  /* KaTeX 0.19.1 (katex/dist/katex.css, without the @font-face rules: see src/styles/index.css of the app) */
  .katex {
    font: normal 1.21em KaTeX_Main, math, Times New Roman, serif;
    line-height: 1.2;
    position: relative;
    text-indent: 0;
    text-rendering: auto;
  }
  .katex * {
    -ms-high-contrast-adjust: none !important;
  }
  .katex * {
    border-color: currentColor;
  }
  .katex .katex-version::after {
    content: "0.19.1";
  }
  .katex .katex-mathml {

    position: absolute;
    -webkit-clip-path: inset(50%);
            clip-path: inset(50%);
    padding: 0;
    border: 0;
    height: 1px;
    width: 1px;
    overflow: hidden;
  }
  .katex .katex-html {

  }
  .katex .katex-html > .katex-newline {
    display: block;
  }
  .katex .katex-base {
    position: relative;
    display: inline-block;
    white-space: nowrap;
    width: -webkit-min-content;
    width: -moz-min-content;
    width: min-content;
  }
  .katex .katex-strut {
    display: inline-block;
  }
  .katex .textbf {
    font-weight: bold;
  }
  .katex .textit {
    font-style: italic;
  }
  .katex .textrm {
    font-family: KaTeX_Main;
  }
  .katex .textsf {
    font-family: KaTeX_SansSerif;
  }
  .katex .texttt {
    font-family: KaTeX_Typewriter;
  }
  .katex .mathnormal {
    font-family: KaTeX_Math;
    font-style: italic;
  }
  .katex .mathit {
    font-family: KaTeX_Main;
    font-style: italic;
  }
  .katex .mathrm {
    font-style: normal;
  }
  .katex .mathbf {
    font-family: KaTeX_Main;
    font-weight: bold;
  }
  .katex .boldsymbol {
    font-family: KaTeX_Math;
    font-weight: bold;
    font-style: italic;
  }
  .katex .amsrm {
    font-family: KaTeX_AMS;
  }
  .katex .mathbb,
  .katex .textbb {
    font-family: KaTeX_AMS;
  }
  .katex .mathcal {
    font-family: KaTeX_Caligraphic;
  }
  .katex .mathfrak,
  .katex .textfrak {
    font-family: KaTeX_Fraktur;
  }
  .katex .mathboldfrak,
  .katex .textboldfrak {
    font-family: KaTeX_Fraktur;
    font-weight: bold;
  }
  .katex .mathtt {
    font-family: KaTeX_Typewriter;
  }
  .katex .mathscr,
  .katex .textscr {
    font-family: KaTeX_Script;
  }
  .katex .mathsf,
  .katex .textsf {
    font-family: KaTeX_SansSerif;
  }
  .katex .mathboldsf,
  .katex .textboldsf {
    font-family: KaTeX_SansSerif;
    font-weight: bold;
  }
  .katex .mathsfit,
  .katex .mathitsf,
  .katex .textitsf {
    font-family: KaTeX_SansSerif;
    font-style: italic;
  }
  .katex .mainrm {
    font-family: KaTeX_Main;
    font-style: normal;
  }
  .katex .vlist-t {
    display: inline-table;
    table-layout: fixed;
    border-collapse: collapse;
  }
  .katex .vlist-r {
    display: table-row;
  }
  .katex .vlist {
    display: table-cell;
    vertical-align: bottom;
    position: relative;
  }
  .katex .vlist > span {
    display: block;
    height: 0;
    position: relative;
  }
  .katex .vlist > span > span {
    display: inline-block;
  }
  .katex .vlist > span > .pstrut {
    overflow: hidden;
    width: 0;
  }
  .katex .vlist-t2 {
    margin-right: -2px;
  }
  .katex .vlist-s {
    display: table-cell;
    vertical-align: bottom;
    font-size: 1px;
    width: 2px;
    min-width: 2px;
  }
  .katex .katex-vbox {
    display: inline-flex;
    flex-direction: column;
    align-items: baseline;
  }
  .katex .katex-thinbox {
    display: inline-flex;
    flex-direction: row;
    width: 0;
    max-width: 0;
  }
  .katex .msupsub {
    text-align: left;
  }
  .katex .mfrac > span > span {
    text-align: center;
  }
  .katex .mfrac .frac-line {
    display: inline-block;
    width: 100%;
    border-bottom-style: solid;
  }
  .katex .mfrac .frac-line,
  .katex .katex-overline .overline-line,
  .katex .katex-underline .underline-line,
  .katex .katex-hline,
  .katex .katex-hdashline,
  .katex .katex-rule {
    min-height: 1px;
  }
  .katex .mspace {
    display: inline-block;
  }
  .katex .katex-smash {
    display: inline;
    line-height: 0;
  }
  .katex .llap,
  .katex .rlap,
  .katex .clap {
    width: 0;
    position: relative;
  }
  .katex .llap > .katex-inner,
  .katex .rlap > .katex-inner,
  .katex .clap > .katex-inner {
    position: absolute;
  }
  .katex .llap > .katex-fix,
  .katex .rlap > .katex-fix,
  .katex .clap > .katex-fix {
    display: inline-block;
  }
  .katex .llap > .katex-inner {
    right: 0;
  }
  .katex .rlap > .katex-inner,
  .katex .clap > .katex-inner {
    left: 0;
  }
  .katex .clap > .katex-inner > span {
    margin-left: -50%;
    margin-right: 50%;
  }
  .katex .katex-rule {
    display: inline-block;
    border: solid 0;
    position: relative;
  }
  .katex .katex-overline .overline-line,
  .katex .katex-underline .underline-line,
  .katex .katex-hline {
    display: inline-block;
    width: 100%;
    border-bottom-style: solid;
  }
  .katex .katex-hdashline {
    display: inline-block;
    width: 100%;
    border-bottom-style: dashed;
  }
  .katex .sqrt > .katex-root {

    margin-left: 0.2777777778em;

    margin-right: -0.5555555556em;
  }
  .katex .katex-sizing.reset-size1.size1,
  .katex .fontsize-ensurer.reset-size1.size1 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size1.size2,
  .katex .fontsize-ensurer.reset-size1.size2 {

    font-size: 1.2em;
  }
  .katex .katex-sizing.reset-size1.size3,
  .katex .fontsize-ensurer.reset-size1.size3 {

    font-size: 1.4em;
  }
  .katex .katex-sizing.reset-size1.size4,
  .katex .fontsize-ensurer.reset-size1.size4 {

    font-size: 1.6em;
  }
  .katex .katex-sizing.reset-size1.size5,
  .katex .fontsize-ensurer.reset-size1.size5 {

    font-size: 1.8em;
  }
  .katex .katex-sizing.reset-size1.size6,
  .katex .fontsize-ensurer.reset-size1.size6 {

    font-size: 2em;
  }
  .katex .katex-sizing.reset-size1.size7,
  .katex .fontsize-ensurer.reset-size1.size7 {

    font-size: 2.4em;
  }
  .katex .katex-sizing.reset-size1.size8,
  .katex .fontsize-ensurer.reset-size1.size8 {

    font-size: 2.88em;
  }
  .katex .katex-sizing.reset-size1.size9,
  .katex .fontsize-ensurer.reset-size1.size9 {

    font-size: 3.456em;
  }
  .katex .katex-sizing.reset-size1.size10,
  .katex .fontsize-ensurer.reset-size1.size10 {

    font-size: 4.148em;
  }
  .katex .katex-sizing.reset-size1.size11,
  .katex .fontsize-ensurer.reset-size1.size11 {

    font-size: 4.976em;
  }
  .katex .katex-sizing.reset-size2.size1,
  .katex .fontsize-ensurer.reset-size2.size1 {

    font-size: 0.8333333333em;
  }
  .katex .katex-sizing.reset-size2.size2,
  .katex .fontsize-ensurer.reset-size2.size2 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size2.size3,
  .katex .fontsize-ensurer.reset-size2.size3 {

    font-size: 1.1666666667em;
  }
  .katex .katex-sizing.reset-size2.size4,
  .katex .fontsize-ensurer.reset-size2.size4 {

    font-size: 1.3333333333em;
  }
  .katex .katex-sizing.reset-size2.size5,
  .katex .fontsize-ensurer.reset-size2.size5 {

    font-size: 1.5em;
  }
  .katex .katex-sizing.reset-size2.size6,
  .katex .fontsize-ensurer.reset-size2.size6 {

    font-size: 1.6666666667em;
  }
  .katex .katex-sizing.reset-size2.size7,
  .katex .fontsize-ensurer.reset-size2.size7 {

    font-size: 2em;
  }
  .katex .katex-sizing.reset-size2.size8,
  .katex .fontsize-ensurer.reset-size2.size8 {

    font-size: 2.4em;
  }
  .katex .katex-sizing.reset-size2.size9,
  .katex .fontsize-ensurer.reset-size2.size9 {

    font-size: 2.88em;
  }
  .katex .katex-sizing.reset-size2.size10,
  .katex .fontsize-ensurer.reset-size2.size10 {

    font-size: 3.4566666667em;
  }
  .katex .katex-sizing.reset-size2.size11,
  .katex .fontsize-ensurer.reset-size2.size11 {

    font-size: 4.1466666667em;
  }
  .katex .katex-sizing.reset-size3.size1,
  .katex .fontsize-ensurer.reset-size3.size1 {

    font-size: 0.7142857143em;
  }
  .katex .katex-sizing.reset-size3.size2,
  .katex .fontsize-ensurer.reset-size3.size2 {

    font-size: 0.8571428571em;
  }
  .katex .katex-sizing.reset-size3.size3,
  .katex .fontsize-ensurer.reset-size3.size3 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size3.size4,
  .katex .fontsize-ensurer.reset-size3.size4 {

    font-size: 1.1428571429em;
  }
  .katex .katex-sizing.reset-size3.size5,
  .katex .fontsize-ensurer.reset-size3.size5 {

    font-size: 1.2857142857em;
  }
  .katex .katex-sizing.reset-size3.size6,
  .katex .fontsize-ensurer.reset-size3.size6 {

    font-size: 1.4285714286em;
  }
  .katex .katex-sizing.reset-size3.size7,
  .katex .fontsize-ensurer.reset-size3.size7 {

    font-size: 1.7142857143em;
  }
  .katex .katex-sizing.reset-size3.size8,
  .katex .fontsize-ensurer.reset-size3.size8 {

    font-size: 2.0571428571em;
  }
  .katex .katex-sizing.reset-size3.size9,
  .katex .fontsize-ensurer.reset-size3.size9 {

    font-size: 2.4685714286em;
  }
  .katex .katex-sizing.reset-size3.size10,
  .katex .fontsize-ensurer.reset-size3.size10 {

    font-size: 2.9628571429em;
  }
  .katex .katex-sizing.reset-size3.size11,
  .katex .fontsize-ensurer.reset-size3.size11 {

    font-size: 3.5542857143em;
  }
  .katex .katex-sizing.reset-size4.size1,
  .katex .fontsize-ensurer.reset-size4.size1 {

    font-size: 0.625em;
  }
  .katex .katex-sizing.reset-size4.size2,
  .katex .fontsize-ensurer.reset-size4.size2 {

    font-size: 0.75em;
  }
  .katex .katex-sizing.reset-size4.size3,
  .katex .fontsize-ensurer.reset-size4.size3 {

    font-size: 0.875em;
  }
  .katex .katex-sizing.reset-size4.size4,
  .katex .fontsize-ensurer.reset-size4.size4 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size4.size5,
  .katex .fontsize-ensurer.reset-size4.size5 {

    font-size: 1.125em;
  }
  .katex .katex-sizing.reset-size4.size6,
  .katex .fontsize-ensurer.reset-size4.size6 {

    font-size: 1.25em;
  }
  .katex .katex-sizing.reset-size4.size7,
  .katex .fontsize-ensurer.reset-size4.size7 {

    font-size: 1.5em;
  }
  .katex .katex-sizing.reset-size4.size8,
  .katex .fontsize-ensurer.reset-size4.size8 {

    font-size: 1.8em;
  }
  .katex .katex-sizing.reset-size4.size9,
  .katex .fontsize-ensurer.reset-size4.size9 {

    font-size: 2.16em;
  }
  .katex .katex-sizing.reset-size4.size10,
  .katex .fontsize-ensurer.reset-size4.size10 {

    font-size: 2.5925em;
  }
  .katex .katex-sizing.reset-size4.size11,
  .katex .fontsize-ensurer.reset-size4.size11 {

    font-size: 3.11em;
  }
  .katex .katex-sizing.reset-size5.size1,
  .katex .fontsize-ensurer.reset-size5.size1 {

    font-size: 0.5555555556em;
  }
  .katex .katex-sizing.reset-size5.size2,
  .katex .fontsize-ensurer.reset-size5.size2 {

    font-size: 0.6666666667em;
  }
  .katex .katex-sizing.reset-size5.size3,
  .katex .fontsize-ensurer.reset-size5.size3 {

    font-size: 0.7777777778em;
  }
  .katex .katex-sizing.reset-size5.size4,
  .katex .fontsize-ensurer.reset-size5.size4 {

    font-size: 0.8888888889em;
  }
  .katex .katex-sizing.reset-size5.size5,
  .katex .fontsize-ensurer.reset-size5.size5 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size5.size6,
  .katex .fontsize-ensurer.reset-size5.size6 {

    font-size: 1.1111111111em;
  }
  .katex .katex-sizing.reset-size5.size7,
  .katex .fontsize-ensurer.reset-size5.size7 {

    font-size: 1.3333333333em;
  }
  .katex .katex-sizing.reset-size5.size8,
  .katex .fontsize-ensurer.reset-size5.size8 {

    font-size: 1.6em;
  }
  .katex .katex-sizing.reset-size5.size9,
  .katex .fontsize-ensurer.reset-size5.size9 {

    font-size: 1.92em;
  }
  .katex .katex-sizing.reset-size5.size10,
  .katex .fontsize-ensurer.reset-size5.size10 {

    font-size: 2.3044444444em;
  }
  .katex .katex-sizing.reset-size5.size11,
  .katex .fontsize-ensurer.reset-size5.size11 {

    font-size: 2.7644444444em;
  }
  .katex .katex-sizing.reset-size6.size1,
  .katex .fontsize-ensurer.reset-size6.size1 {

    font-size: 0.5em;
  }
  .katex .katex-sizing.reset-size6.size2,
  .katex .fontsize-ensurer.reset-size6.size2 {

    font-size: 0.6em;
  }
  .katex .katex-sizing.reset-size6.size3,
  .katex .fontsize-ensurer.reset-size6.size3 {

    font-size: 0.7em;
  }
  .katex .katex-sizing.reset-size6.size4,
  .katex .fontsize-ensurer.reset-size6.size4 {

    font-size: 0.8em;
  }
  .katex .katex-sizing.reset-size6.size5,
  .katex .fontsize-ensurer.reset-size6.size5 {

    font-size: 0.9em;
  }
  .katex .katex-sizing.reset-size6.size6,
  .katex .fontsize-ensurer.reset-size6.size6 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size6.size7,
  .katex .fontsize-ensurer.reset-size6.size7 {

    font-size: 1.2em;
  }
  .katex .katex-sizing.reset-size6.size8,
  .katex .fontsize-ensurer.reset-size6.size8 {

    font-size: 1.44em;
  }
  .katex .katex-sizing.reset-size6.size9,
  .katex .fontsize-ensurer.reset-size6.size9 {

    font-size: 1.728em;
  }
  .katex .katex-sizing.reset-size6.size10,
  .katex .fontsize-ensurer.reset-size6.size10 {

    font-size: 2.074em;
  }
  .katex .katex-sizing.reset-size6.size11,
  .katex .fontsize-ensurer.reset-size6.size11 {

    font-size: 2.488em;
  }
  .katex .katex-sizing.reset-size7.size1,
  .katex .fontsize-ensurer.reset-size7.size1 {

    font-size: 0.4166666667em;
  }
  .katex .katex-sizing.reset-size7.size2,
  .katex .fontsize-ensurer.reset-size7.size2 {

    font-size: 0.5em;
  }
  .katex .katex-sizing.reset-size7.size3,
  .katex .fontsize-ensurer.reset-size7.size3 {

    font-size: 0.5833333333em;
  }
  .katex .katex-sizing.reset-size7.size4,
  .katex .fontsize-ensurer.reset-size7.size4 {

    font-size: 0.6666666667em;
  }
  .katex .katex-sizing.reset-size7.size5,
  .katex .fontsize-ensurer.reset-size7.size5 {

    font-size: 0.75em;
  }
  .katex .katex-sizing.reset-size7.size6,
  .katex .fontsize-ensurer.reset-size7.size6 {

    font-size: 0.8333333333em;
  }
  .katex .katex-sizing.reset-size7.size7,
  .katex .fontsize-ensurer.reset-size7.size7 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size7.size8,
  .katex .fontsize-ensurer.reset-size7.size8 {

    font-size: 1.2em;
  }
  .katex .katex-sizing.reset-size7.size9,
  .katex .fontsize-ensurer.reset-size7.size9 {

    font-size: 1.44em;
  }
  .katex .katex-sizing.reset-size7.size10,
  .katex .fontsize-ensurer.reset-size7.size10 {

    font-size: 1.7283333333em;
  }
  .katex .katex-sizing.reset-size7.size11,
  .katex .fontsize-ensurer.reset-size7.size11 {

    font-size: 2.0733333333em;
  }
  .katex .katex-sizing.reset-size8.size1,
  .katex .fontsize-ensurer.reset-size8.size1 {

    font-size: 0.3472222222em;
  }
  .katex .katex-sizing.reset-size8.size2,
  .katex .fontsize-ensurer.reset-size8.size2 {

    font-size: 0.4166666667em;
  }
  .katex .katex-sizing.reset-size8.size3,
  .katex .fontsize-ensurer.reset-size8.size3 {

    font-size: 0.4861111111em;
  }
  .katex .katex-sizing.reset-size8.size4,
  .katex .fontsize-ensurer.reset-size8.size4 {

    font-size: 0.5555555556em;
  }
  .katex .katex-sizing.reset-size8.size5,
  .katex .fontsize-ensurer.reset-size8.size5 {

    font-size: 0.625em;
  }
  .katex .katex-sizing.reset-size8.size6,
  .katex .fontsize-ensurer.reset-size8.size6 {

    font-size: 0.6944444444em;
  }
  .katex .katex-sizing.reset-size8.size7,
  .katex .fontsize-ensurer.reset-size8.size7 {

    font-size: 0.8333333333em;
  }
  .katex .katex-sizing.reset-size8.size8,
  .katex .fontsize-ensurer.reset-size8.size8 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size8.size9,
  .katex .fontsize-ensurer.reset-size8.size9 {

    font-size: 1.2em;
  }
  .katex .katex-sizing.reset-size8.size10,
  .katex .fontsize-ensurer.reset-size8.size10 {

    font-size: 1.4402777778em;
  }
  .katex .katex-sizing.reset-size8.size11,
  .katex .fontsize-ensurer.reset-size8.size11 {

    font-size: 1.7277777778em;
  }
  .katex .katex-sizing.reset-size9.size1,
  .katex .fontsize-ensurer.reset-size9.size1 {

    font-size: 0.2893518519em;
  }
  .katex .katex-sizing.reset-size9.size2,
  .katex .fontsize-ensurer.reset-size9.size2 {

    font-size: 0.3472222222em;
  }
  .katex .katex-sizing.reset-size9.size3,
  .katex .fontsize-ensurer.reset-size9.size3 {

    font-size: 0.4050925926em;
  }
  .katex .katex-sizing.reset-size9.size4,
  .katex .fontsize-ensurer.reset-size9.size4 {

    font-size: 0.462962963em;
  }
  .katex .katex-sizing.reset-size9.size5,
  .katex .fontsize-ensurer.reset-size9.size5 {

    font-size: 0.5208333333em;
  }
  .katex .katex-sizing.reset-size9.size6,
  .katex .fontsize-ensurer.reset-size9.size6 {

    font-size: 0.5787037037em;
  }
  .katex .katex-sizing.reset-size9.size7,
  .katex .fontsize-ensurer.reset-size9.size7 {

    font-size: 0.6944444444em;
  }
  .katex .katex-sizing.reset-size9.size8,
  .katex .fontsize-ensurer.reset-size9.size8 {

    font-size: 0.8333333333em;
  }
  .katex .katex-sizing.reset-size9.size9,
  .katex .fontsize-ensurer.reset-size9.size9 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size9.size10,
  .katex .fontsize-ensurer.reset-size9.size10 {

    font-size: 1.2002314815em;
  }
  .katex .katex-sizing.reset-size9.size11,
  .katex .fontsize-ensurer.reset-size9.size11 {

    font-size: 1.4398148148em;
  }
  .katex .katex-sizing.reset-size10.size1,
  .katex .fontsize-ensurer.reset-size10.size1 {

    font-size: 0.2410800386em;
  }
  .katex .katex-sizing.reset-size10.size2,
  .katex .fontsize-ensurer.reset-size10.size2 {

    font-size: 0.2892960463em;
  }
  .katex .katex-sizing.reset-size10.size3,
  .katex .fontsize-ensurer.reset-size10.size3 {

    font-size: 0.337512054em;
  }
  .katex .katex-sizing.reset-size10.size4,
  .katex .fontsize-ensurer.reset-size10.size4 {

    font-size: 0.3857280617em;
  }
  .katex .katex-sizing.reset-size10.size5,
  .katex .fontsize-ensurer.reset-size10.size5 {

    font-size: 0.4339440694em;
  }
  .katex .katex-sizing.reset-size10.size6,
  .katex .fontsize-ensurer.reset-size10.size6 {

    font-size: 0.4821600771em;
  }
  .katex .katex-sizing.reset-size10.size7,
  .katex .fontsize-ensurer.reset-size10.size7 {

    font-size: 0.5785920926em;
  }
  .katex .katex-sizing.reset-size10.size8,
  .katex .fontsize-ensurer.reset-size10.size8 {

    font-size: 0.6943105111em;
  }
  .katex .katex-sizing.reset-size10.size9,
  .katex .fontsize-ensurer.reset-size10.size9 {

    font-size: 0.8331726133em;
  }
  .katex .katex-sizing.reset-size10.size10,
  .katex .fontsize-ensurer.reset-size10.size10 {

    font-size: 1em;
  }
  .katex .katex-sizing.reset-size10.size11,
  .katex .fontsize-ensurer.reset-size10.size11 {

    font-size: 1.1996142719em;
  }
  .katex .katex-sizing.reset-size11.size1,
  .katex .fontsize-ensurer.reset-size11.size1 {

    font-size: 0.2009646302em;
  }
  .katex .katex-sizing.reset-size11.size2,
  .katex .fontsize-ensurer.reset-size11.size2 {

    font-size: 0.2411575563em;
  }
  .katex .katex-sizing.reset-size11.size3,
  .katex .fontsize-ensurer.reset-size11.size3 {

    font-size: 0.2813504823em;
  }
  .katex .katex-sizing.reset-size11.size4,
  .katex .fontsize-ensurer.reset-size11.size4 {

    font-size: 0.3215434084em;
  }
  .katex .katex-sizing.reset-size11.size5,
  .katex .fontsize-ensurer.reset-size11.size5 {

    font-size: 0.3617363344em;
  }
  .katex .katex-sizing.reset-size11.size6,
  .katex .fontsize-ensurer.reset-size11.size6 {

    font-size: 0.4019292605em;
  }
  .katex .katex-sizing.reset-size11.size7,
  .katex .fontsize-ensurer.reset-size11.size7 {

    font-size: 0.4823151125em;
  }
  .katex .katex-sizing.reset-size11.size8,
  .katex .fontsize-ensurer.reset-size11.size8 {

    font-size: 0.578778135em;
  }
  .katex .katex-sizing.reset-size11.size9,
  .katex .fontsize-ensurer.reset-size11.size9 {

    font-size: 0.6945337621em;
  }
  .katex .katex-sizing.reset-size11.size10,
  .katex .fontsize-ensurer.reset-size11.size10 {

    font-size: 0.8336012862em;
  }
  .katex .katex-sizing.reset-size11.size11,
  .katex .fontsize-ensurer.reset-size11.size11 {

    font-size: 1em;
  }
  .katex .delimsizing.size1 {
    font-family: KaTeX_Size1;
  }
  .katex .delimsizing.size2 {
    font-family: KaTeX_Size2;
  }
  .katex .delimsizing.size3 {
    font-family: KaTeX_Size3;
  }
  .katex .delimsizing.size4 {
    font-family: KaTeX_Size4;
  }
  .katex .delimsizing.mult .delim-size1 > span {
    font-family: KaTeX_Size1;
  }
  .katex .delimsizing.mult .delim-size4 > span {
    font-family: KaTeX_Size4;
  }
  .katex .nulldelimiter {
    display: inline-block;
    width: 0.12em;
  }
  .katex .delimcenter {
    position: relative;
  }
  .katex .op-symbol {
    position: relative;
  }
  .katex .op-symbol.small-op {
    font-family: KaTeX_Size1;
  }
  .katex .op-symbol.large-op {
    font-family: KaTeX_Size2;
  }
  .katex .op-limits > .vlist-t {
    text-align: center;
  }
  .katex .katex-accent > .vlist-t {
    text-align: center;
  }
  .katex .katex-accent .accent-body {
    position: relative;
  }
  .katex .katex-accent .accent-body:not(.accent-full) {
    width: 0;
  }
  .katex .katex-overlay {
    display: block;
  }
  .katex .mtable .vertical-separator {
    display: inline-block;
    min-width: 1px;
  }
  .katex .mtable .arraycolsep {
    display: inline-block;
  }
  .katex .mtable .col-align-c > .vlist-t {
    text-align: center;
  }
  .katex .mtable .col-align-l > .vlist-t {
    text-align: left;
  }
  .katex .mtable .col-align-r > .vlist-t {
    text-align: right;
  }
  .katex .svg-align {
    text-align: left;
  }
  .katex svg {
    display: block;
    position: absolute;
    width: 100%;
    height: inherit;
    fill: currentColor;
    stroke: currentColor;
  }
  .katex svg path {
    stroke: none;
  }
  .katex svg {
    fill-rule: nonzero;
    fill-opacity: 1;
    stroke-width: 1;
    stroke-linecap: butt;
    stroke-linejoin: miter;
    stroke-miterlimit: 4;
    stroke-dasharray: none;
    stroke-dashoffset: 0;
    stroke-opacity: 1;
  }
  .katex img {
    border-style: none;
    min-width: 0;
    min-height: 0;
    max-width: none;
    max-height: none;
  }
  .katex .katex-stretchy {
    width: 100%;
    display: block;
    position: relative;
    overflow: hidden;
  }
  .katex .katex-stretchy::before, .katex .katex-stretchy::after {
    content: "";
  }
  .katex .hide-tail {
    width: 100%;
    position: relative;
    overflow: hidden;
  }
  .katex .halfarrow-left {
    position: absolute;
    left: 0;
    width: 50.2%;
    overflow: hidden;
  }
  .katex .halfarrow-right {
    position: absolute;
    right: 0;
    width: 50.2%;
    overflow: hidden;
  }
  .katex .brace-left {
    position: absolute;
    left: 0;
    width: 25.1%;
    overflow: hidden;
  }
  .katex .brace-center {
    position: absolute;
    left: 25%;
    width: 50%;
    overflow: hidden;
  }
  .katex .brace-right {
    position: absolute;
    right: 0;
    width: 25.1%;
    overflow: hidden;
  }
  .katex .x-arrow-pad {
    padding: 0 0.5em;
  }
  .katex .cd-arrow-pad {
    padding: 0 0.55556em 0 0.27778em;
  }
  .katex .x-arrow,
  .katex .mover,
  .katex .munder {
    text-align: center;
  }
  .katex .boxpad {
    padding: 0 0.3em;
  }
  .katex .fbox,
  .katex .fcolorbox {
    box-sizing: border-box;
    border: 0.04em solid;
  }
  .katex .cancel-pad {
    padding: 0 0.2em;
  }
  .katex .cancel-lap {
    margin-left: -0.2em;
    margin-right: -0.2em;
  }
  .katex .katex-sout {
    border-bottom-style: solid;
    border-bottom-width: 0.08em;
  }
  .katex .angl {
    box-sizing: border-box;
    border-top: 0.049em solid;
    border-right: 0.049em solid;
    margin-right: 0.03889em;
  }
  .katex .anglpad {
    padding: 0 0.03889em;
  }
  .katex .reflectbox {
    display: inline-block;
    transform: scaleX(-1);
  }
  .katex .eqn-num::before {
    counter-increment: katexEqnNo;
    content: "(" counter(katexEqnNo) ")";
  }
  .katex .mml-eqn-num::before {
    counter-increment: mmlEqnNo;
    content: "(" counter(mmlEqnNo) ")";
  }
  .katex .mtr-glue {
    width: 50%;
  }
  .katex .cd-vert-arrow {
    display: inline-block;
    position: relative;
  }
  .katex .cd-label-left {
    display: inline-block;
    position: absolute;
    right: calc(50% + 0.3em);
    text-align: left;
  }
  .katex .cd-label-right {
    display: inline-block;
    position: absolute;
    left: calc(50% + 0.3em);
    text-align: right;
  }

  .katex-display {
    display: block;
    margin: 1em 0;
    text-align: center;
  }
  .katex-display > .katex {
    display: block;
    text-align: center;
    white-space: nowrap;
  }
  .katex-display > .katex > .katex-html {
    display: block;
    position: relative;
  }
  .katex-display > .katex > .katex-html > .katex-tag {
    position: absolute;
    right: 0;
  }

  .katex-display.leqno > .katex > .katex-html > .katex-tag {
    left: 0;
    right: auto;
  }

  .katex-display.fleqn > .katex {
    text-align: left;
    padding-left: 2em;
  }

  body {
    counter-reset: katexEqnNo mmlEqnNo;
  }

  /* == Math Nodes ======================================== */

  .math-node {
    min-width: 1em;
    min-height: 1em;
    font-size: 0.95em;
    font-family: "Consolas", "Ubuntu Mono", monospace;
    cursor: auto;
  }

  .math-node.empty-math .math-render::before {
    content: "(empty)";
    color: red;
  }
  
  .math-node .math-render.parse-error::before {
    content: "(math error)";
    color: red;
    cursor: help;
  }

  .math-node.ProseMirror-selectednode { outline: none; }

  .math-node .math-src {
    display: none;
    color: ${(props) => props.theme.codeFunction};
    tab-size: 4;
  }

  .math-node.ProseMirror-selectednode .math-src { display: inherit; }
  .math-node.ProseMirror-selectednode .math-render:not(.math-preview) { display: none; }

  /* -- Inline Math --------------------------------------- */

  math-inline { display: inline; white-space: nowrap; }

  math-inline .math-render { 
    display: inline-block;
    font-size: 0.85em;
    cursor:pointer;
  }

  math-inline .math-src .ProseMirror {
    display: inline;
    /* Necessary to fix FireFox bug with contenteditable, https://bugzilla.mozilla.org/show_bug.cgi?id=1252108 */
    border-right: 1px solid transparent;
    border-left: 1px solid transparent;
  }

  math-inline .math-src::after, math-inline .math-src::before {
    content: "$";
    color: ${(props) => props.theme.placeholder};
  }

  /* -- Block Math ---------------------------------------- */

  math-display { display: block; }

  math-display .math-render { display: block; }

  math-display.ProseMirror-selectednode .math-src { background-color: ${(props) => props.theme.codeBackground}; }

  math-display .math-src .ProseMirror {
    width: 100%;
    display: block;
  }

  math-display .math-src::after, math-display .math-src::before {
    content: "$$";
    text-align: left;
    color: ${(props) => props.theme.placeholder};
  }

  math-display .katex-display { margin: 0; }

  /* -- Block Preview ------------------------------------- */

  math-display .math-render.math-preview {
    margin-bottom: 1em;
  }

  /* -- Selection Plugin ---------------------------------- */

  p::selection, p > *::selection { background-color: ${(props) => props.theme.textHighlight}; }
  .katex-html *::selection { background-color: transparent !important; }

  .math-node.math-select .math-render {
    background-color: ${(props) => props.theme.textHighlight};
  }
  math-inline.math-select .math-render {
    padding-top: 2px;
  }

  /* == end Math Nodes ======================================== */

  /* -- abcjs plugin  audio  ---------------------------------- */ 

  .abcjs-inline-audio {
    height: 26px;
    padding: 0 5px;
    border-radius: 3px;
    background-color: #424242;
    display: flex;
    align-items: center;
    box-sizing: border-box;
  }
  
  .abcjs-inline-audio.abcjs-disabled {
    opacity: 0.5;
  }
  
  .abcjs-inline-audio .abcjs-btn {
    display: block;
    width: 28px;
    height: 34px;
    margin-right: 2px;
    padding: 7px 4px;
  
    background: none !important;
    border: 1px solid transparent;
    box-sizing: border-box;
    line-height: 1;
  }
  
  .abcjs-btn g {
    fill: #f4f4f4;
    stroke: #f4f4f4;
  }
  
  .abcjs-inline-audio .abcjs-btn:hover g {
    fill: #cccccc;
    stroke: #cccccc;
  }
  
  .abcjs-inline-audio .abcjs-midi-selection.abcjs-pushed {
    border: 1px solid #cccccc;
    background-color: #666666;
    box-sizing: border-box;
  }
  
  .abcjs-inline-audio .abcjs-midi-loop.abcjs-pushed {
    border: 1px solid #cccccc;
    background-color: #666666;
    box-sizing: border-box;
  }
  
  .abcjs-inline-audio .abcjs-midi-reset.abcjs-pushed {
    border: 1px solid #cccccc;
    background-color: #666666;
    box-sizing: border-box;
  }
  .abcjs-pause-svg, .abcjs-loading-svg, .abcjs-pause-svg {
    display: none !important;
  }

  .abcjs-inline-audio .abcjs-midi-start .abcjs-pause-svg {
    display: none;
  }
  
  .abcjs-inline-audio .abcjs-midi-start .abcjs-loading-svg {
    display: none;
  }
  
  .abcjs-inline-audio .abcjs-midi-start.abcjs-pushed .abcjs-play-svg {
    display: none;
  }
  
  .abcjs-inline-audio .abcjs-midi-start.abcjs-loading .abcjs-play-svg {
    display: none;
  }
  
  .abcjs-inline-audio .abcjs-midi-start.abcjs-pushed .abcjs-pause-svg {
    display: block;
  }
  
  .abcjs-inline-audio .abcjs-midi-progress-background {
    background-color: #424242;
    height: 10px;
    border-radius: 5px;
    border: 2px solid #cccccc;
    margin: 0 8px 0 15px;
    position: relative;
    flex: 1;
    padding: 0;
    box-sizing: border-box;
  }
  
  .abcjs-inline-audio .abcjs-midi-progress-indicator {
    width: 20px;
    margin-left: -10px; /* half of the width */
    height: 14px;
    background-color: #f4f4f4;
    position: absolute;
    display: inline-block;
    border-radius: 6px;
    top: -4px;
    left: 0;
    box-sizing: border-box;
  }
  
  .abcjs-inline-audio .abcjs-midi-clock {
    margin-left: 4px;
    margin-top: 1px;
    margin-right: 2px;
    display: inline-block;
    font-family: sans-serif;
    font-size: 16px;
    box-sizing: border-box;
    color: #f4f4f4;
  }
  
  .abcjs-inline-audio .abcjs-tempo-wrapper {
    font-size: 10px;
    color: #f4f4f4;
    box-sizing: border-box;
    display: flex;
    align-items: center;
  }
  
  .abcjs-inline-audio .abcjs-midi-tempo {
    border-radius: 2px;
    border: none;
    margin: 0 2px 0 4px;
    width: 42px;
    padding-left: 2px;
    box-sizing: border-box;
  }
  
  .abcjs-inline-audio .abcjs-loading .abcjs-loading-svg {
    display: inherit;
  }
  
  .abcjs-inline-audio .abcjs-loading {
    outline: none;
    animation-name: abcjs-spin;
    animation-duration: 1s;
    animation-iteration-count: infinite;
    animation-timing-function: linear;
  
  }
  .abcjs-inline-audio .abcjs-loading-svg circle {
    stroke: #f4f4f4;
  }
  
  @keyframes abcjs-spin {
    from {transform:rotate(0deg);}
    to {transform:rotate(360deg);}
  }
  
  /* Adding the class "abcjs-large" will make the control easier on a touch device. */
  .abcjs-large .abcjs-inline-audio {
    height: 52px;
  }
  .abcjs-large .abcjs-btn {
    width: 56px;
    height: 52px;
    font-size: 28px;
    padding: 6px 8px;
  }
  .abcjs-large .abcjs-midi-progress-background {
    height: 20px;
    border: 4px solid #cccccc;
  }
  .abcjs-large .abcjs-midi-progress-indicator {
    height: 28px;
    top: -8px;
    width: 40px;
  }
  .abcjs-large .abcjs-midi-clock {
    font-size: 32px;
    margin-right: 10px;
    margin-left: 10px;
    margin-top: -1px;
  }
  .abcjs-large .abcjs-midi-tempo {
    font-size: 20px;
    width: 50px;
  }
  .abcjs-large .abcjs-tempo-wrapper {
    font-size: 20px;
  }
  
  .abcjs-css-warning {
    display: none;
  }

  @media print {
    .placeholder:before,
    .slash-menu-trigger,
    .heading-actions,
    h1:not(.placeholder):before,
    h2:not(.placeholder):before,
    h3:not(.placeholder):before,
    h4:not(.placeholder):before,
    h5:not(.placeholder):before,
    h6:not(.placeholder):before {
      display: none;
    }

    .page-break {
      opacity: 0;
    }

    em,
    blockquote {
      font-family: "SF Pro Text", ${(props) => props.theme.fontFamily};
    }
  }
`;
