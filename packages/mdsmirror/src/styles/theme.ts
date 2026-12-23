// the palette of the themes below, not a part of them
const themeColors = {
  almostBlack: "#181A1B",
  lightBlack: "#2F3336",
  almostWhite: "#E6E6E6",
  white: "#FFF",
  white10: "rgba(255, 255, 255, 0.1)",
  slate: "#9BA6B2",
  black: "#000",
  black10: "rgba(0, 0, 0, 0.1)",
  primary: "#00BFD8",
  primary1: "#03A87C",
  greyLight: "#F4F7FA",
  grey: "#E8EBED",
  greyMid: "#C5CCD3",
  accent: "#0366d6",
};

export const baseTheme = {
  primary: themeColors.primary,
  accent: themeColors.accent,
  accentText: themeColors.white,
  fontFamily:
    "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen, Ubuntu,Cantarell,'Open Sans','Helvetica Neue',sans-serif",
  fontFamilyMono:
    "'SFMono-Regular',Consolas,'Liberation Mono', Menlo, Courier, monospace",
  fontScale: [1, 1, 1], // as scale for font-size(1.1em), line-height(1.6em), font-weight(400)
  zIndex: 100,
  link: themeColors.accent,
  hashtag: themeColors.primary1,
  placeholder: "#B1BECC",
  textSecondary: "#4E5C6E",
  textTertiary: themeColors.slate,
  textHighlight: "#b3e7ff",
  textHighlightForeground: themeColors.black,
  selected: themeColors.primary,

  codeComment: "#6a737d",
  codePunctuation: "#5e6687",
  codeNumber: "#d73a49",
  codeProperty: "#c08b30",
  codeTag: "#3d8fd1",
  codeString: "#032f62",
  codeSelector: "#6679cc",
  codeAttr: "#c76b29",
  codeEntity: "#22a2c9",
  codeKeyword: "#d73a49",
  codeFunction: "#6f42c1",
  codeStatement: "#22a2c9",
  codePlaceholder: "#3d8fd1",
  codeInserted: "#202746",
  codeImportant: "#c94922",
  secondaryBackground: themeColors.slate,
  blockToolbarBackground: themeColors.white,
  blockToolbarTrigger: themeColors.greyMid,
  blockToolbarItem: themeColors.almostBlack,
  blockToolbarText: themeColors.almostBlack,
  blockToolbarTextSelected: themeColors.black,
  blockToolbarSelectedBackground: themeColors.greyMid,
  blockToolbarHoverBackground: themeColors.greyLight,
  blockToolbarDivider: themeColors.greyMid,
  noticeInfoBackground: "#4285F4",
  noticeInfoText: themeColors.white,
  noticeTipBackground: "#9EC667",
  noticeTipText: themeColors.white,
  noticeWarningBackground: "#F3B300",
  noticeWarningText: themeColors.black,
};

export const lightTheme = {
  ...baseTheme,
  isDark: false,
  background: themeColors.white,
  text: themeColors.almostBlack,
  code: themeColors.lightBlack,
  cursor: themeColors.black,
  divider: themeColors.greyMid,

  toolbarBackground: themeColors.lightBlack,
  toolbarHoverBackground: themeColors.black,
  toolbarInput: themeColors.white10,
  toolbarItem: themeColors.white,

  tableSelected: themeColors.primary,
  tableSelectedBackground: "#E5F7FF",

  quote: themeColors.primary,
  codeBackground: themeColors.greyLight,
  codeBorder: themeColors.grey,
  horizontalRule: themeColors.greyMid,

  scrollbarBackground: themeColors.greyLight,
  scrollbarThumb: themeColors.greyMid,
};

export const darkTheme = {
  ...baseTheme,
  isDark: true,
  background: themeColors.black,
  text: themeColors.almostWhite,
  code: themeColors.almostWhite,
  cursor: themeColors.white,
  divider: "#4E5C6E",
  placeholder: "#52657A",

  toolbarBackground: themeColors.white,
  toolbarHoverBackground: themeColors.greyMid,
  toolbarInput: themeColors.black10,
  toolbarItem: themeColors.lightBlack,

  tableSelected: themeColors.primary,
  tableSelectedBackground: "#002333",

  quote: themeColors.primary,
  codeBackground: themeColors.black,
  codeBorder: themeColors.lightBlack,
  codeString: "#3d8fd1",
  horizontalRule: themeColors.lightBlack,

  scrollbarBackground: themeColors.black,
  scrollbarThumb: themeColors.lightBlack,
};

export default lightTheme;
