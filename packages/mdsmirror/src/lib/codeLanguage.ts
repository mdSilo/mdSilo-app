// the names the editor has for them, see LANGUAGES; empty: no highlighting
const NAMES = new Map(
  Object.entries({
    "c#": "csharp",
    "c++": "cpp",
    cs: "csharp",
    golang: "go",
    html: "markup",
    js: "javascript",
    kt: "kotlin",
    none: "",
    objc: "objectivec",
    plain: "",
    plaintext: "",
    ps1: "powershell",
    py: "python",
    rb: "ruby",
    rs: "rust",
    sh: "bash",
    shell: "bash",
    text: "",
    ts: "typescript",
    txt: "",
    xml: "markup",
    yml: "yaml",
    zsh: "bash",
  })
);

/** The name the editor has for a language, e.g. `javascript` for `js` */
export const languageName = (name: string): string => {
  const lower = name.toLowerCase();
  return NAMES.get(lower) ?? lower;
};

// `language-js`, `lang-js`; of MDN `brush: js`; of GitHub
// `highlight-source-js`, `highlight-text-html-basic`
const IN_CLASS =
  /(?:^|\s)(?:lang(?:uage)?-|brush:\s*|highlight-(?:source|text)-(?=[a-z]))([\w+#.]+)/i;

function languageIn(el: Element): string | undefined {
  const name =
    el.getAttribute("data-language") ||
    el.getAttribute("data-lang") ||
    IN_CLASS.exec(el.getAttribute("class") ?? "")?.[1];
  // it is written in the line of the fence
  if (!name || !/^[\w+#.-]+$/.test(name)) return undefined;
  return languageName(name);
}

/**
 * The language of a code block of a web page, as told by its `pre`, the `code`
 * in it, or what is around this block only.
 */
export function languageOf(pre: Element): string | undefined {
  const code = pre.querySelector("code");
  let language = languageIn(pre) ?? (code ? languageIn(code) : undefined);
  let around = pre.parentElement;
  for (let i = 0; i < 2 && language === undefined && around; i++) {
    if (around.querySelectorAll("pre").length > 1) break;
    language = languageIn(around);
    around = around.parentElement;
  }
  return language;
}

/**
 * Keep the language of the code blocks of a page as `data-language`, which is
 * left when the page is sanitized or cleaned: classes are not.
 */
export function markCode(root: ParentNode): void {
  for (const pre of root.querySelectorAll("pre")) {
    const language = languageOf(pre);
    if (language) pre.setAttribute("data-language", language);
  }
}
