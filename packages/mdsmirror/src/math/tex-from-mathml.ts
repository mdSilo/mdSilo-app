/**
 * TeX of MathML. Browsers copy only what is shown of a page, so the TeX which
 * KaTeX puts in a hidden annotation is lost, and the MathML is all there is.
 */

// what KaTeX reads as it is, as `≠` or `ℝ`, needs no name, but is easier to
// edit with one
const NAMES: Record<string, string> = Object.fromEntries(
  (
    "α alpha β beta γ gamma δ delta ϵ epsilon ε varepsilon ζ zeta η eta " +
    "θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu ν nu ξ xi π pi ϖ varpi " +
    "ρ rho ϱ varrho σ sigma ς varsigma τ tau υ upsilon ϕ phi φ varphi χ chi " +
    "ψ psi ω omega Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma " +
    "Υ Upsilon Φ Phi Ψ Psi Ω Omega " +
    "∑ sum ∏ prod ∐ coprod ∫ int ∬ iint ∭ iiint ∮ oint ⋃ bigcup ⋂ bigcap " +
    "⨁ bigoplus ⨂ bigotimes ⋁ bigvee ⋀ bigwedge " +
    "± pm ∓ mp × times ÷ div ⋅ cdot ∗ ast ⋆ star ∘ circ ∙ bullet ⊕ oplus " +
    "⊖ ominus ⊗ otimes ⊙ odot ∩ cap ∪ cup ∧ wedge ∨ vee ∖ setminus " +
    "≤ le ≥ ge ≠ ne ≡ equiv ≈ approx ∼ sim ≃ simeq ≅ cong ∝ propto ≪ ll " +
    "≫ gg ≺ prec ≻ succ ∈ in ∉ notin ∋ ni ⊂ subset ⊃ supset ⊆ subseteq " +
    "⊇ supseteq ⊥ perp ∥ parallel ∣ mid ⊢ vdash ⊨ models " +
    "→ to ← leftarrow ↔ leftrightarrow ⇒ Rightarrow ⇐ Leftarrow " +
    "⇔ Leftrightarrow ⟶ longrightarrow ⟹ Longrightarrow ⟺ Longleftrightarrow " +
    "↦ mapsto ↑ uparrow ↓ downarrow ↪ hookrightarrow " +
    "∞ infty ∂ partial ∇ nabla ∀ forall ∃ exists ∄ nexists ∅ emptyset " +
    "¬ neg ∠ angle ℏ hbar ℓ ell ℜ Re ℑ Im ℵ aleph △ triangle " +
    "… ldots ⋯ cdots ⋮ vdots ⋱ ddots ⟨ langle ⟩ rangle ⌊ lfloor ⌋ rfloor " +
    "⌈ lceil ⌉ rceil ‖ Vert"
  )
    .split(" ")
    .reduce<string[][]>((pairs, word, i) => {
      if (i % 2) pairs[pairs.length - 1].push(`\\${word}`);
      else pairs.push([word]);
      return pairs;
    }, [])
);
Object.assign(NAMES, {
  "−": "-",
  "′": "'",
  "\\": "\\backslash",
  "~": "\\sim",
  "^": "\\wedge",
  "\u00a0": "\\ ",
});

const FUNCTIONS = new Set(
  (
    "arccos arcsin arctan arg cos cosh cot coth csc deg det dim exp gcd hom " +
    "inf ker lg lim ln log max min Pr sec sin sinh sup tan tanh"
  ).split(" ")
);

const VARIANTS: Record<string, string> = {
  normal: "mathrm",
  bold: "mathbf",
  "bold-italic": "boldsymbol",
  "double-struck": "mathbb",
  script: "mathcal",
  fraktur: "mathfrak",
  "sans-serif": "mathsf",
  monospace: "mathtt",
};

// put over, by `mover`, and under, by `munder`
const OVER: Record<string, string> = {
  "^": "hat",
  ˆ: "hat",
  "~": "tilde",
  "˜": "tilde",
  ˉ: "bar",
  "¯": "bar",
  "‾": "overline",
  "―": "overline",
  "⃗": "vec",
  "→": "vec",
  "˙": "dot",
  "¨": "ddot",
  ˇ: "check",
  "˘": "breve",
  "⏞": "overbrace",
};
const UNDER: Record<string, string> = {
  "‾": "underline",
  "―": "underline",
  _: "underline",
  "⏟": "underbrace",
};
// those as wide as what is under them
const WIDE: Record<string, string> = {
  hat: "widehat",
  tilde: "widetilde",
  vec: "overrightarrow",
  bar: "overline",
};

const SPACES: [number, string][] = [
  [2, "\\qquad "],
  [1, "\\quad "],
  [0.25, "\\;"],
  [0.2, "\\:"],
  [0.1, "\\,"],
];

// KaTeX writes the narrow ones as text
const NARROW: Record<string, string> = {
  "\u200a": "",
  "\u2009": "\\,",
  "\u2005": "\\:",
  "\u2005\u200a": "\\;",
  "\u2009\u2063": "\\!",
};

const nameOf = (el: Element) => el.localName.toLowerCase();
const textOf = (el: Element) => (el.textContent ?? "").trim();
const isOne = (el: Element | undefined, name: string) =>
  !!el && nameOf(el) === name;

/** `\alpha` and `x` are not to be read as `\alphax`; `x^2 y`, to read it */
const join = (parts: string[]) =>
  parts.reduce(
    (tex, part) =>
      tex +
      (/(?:\\[a-zA-Z]+|[_^][a-zA-Z0-9])$/.test(tex) && /^[a-zA-Z]/.test(part)
        ? " "
        : "") +
      part,
    ""
  );

// what is not a letter in `\text`
const TEXT_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "^": "\\textasciicircum{}",
  "~": "\\textasciitilde{}",
};

const symbols = (text: string) =>
  join(
    [...text]
      // what is applied, multiplied... is not shown
      .filter((char) => !/[\u200b\u2060-\u2064]/.test(char))
      .map(
        (char) => NAMES[char] ?? (/[{}$%#&_]/.test(char) ? `\\${char}` : char)
      )
  );

const arg = (el: Element | undefined) => `{${el ? texOf(el) : ""}}`;
/** Of an index: `x^2`, `x^{10}` */
const index = (el: Element | undefined) => {
  const tex = el ? texOf(el) : "";
  return /^[a-zA-Z0-9]$/.test(tex) ? tex : `{${tex}}`;
};
/** What has an index: `{a+b}^2`, but `\sum^2` */
const base = (el: Element | undefined) => {
  const tex = el ? texOf(el) : "";
  return /^(?:[^\\{}^_']|\\[a-zA-Z]+|\\math[a-z]+\{[^{}]*\})$/.test(tex)
    ? tex
    : `{${tex}}`;
};

/** Primes are an index already: `f'`, `f'^2` */
const superscript = (el: Element | undefined) => {
  const [, primes, rest] = /^\{?('*)(.*?)\}?$/s.exec(index(el)) ?? [];
  if (!primes) return `^${index(el)}`;
  return primes + (rest && `^${rest.length > 1 ? `{${rest}}` : rest}`);
};

function identifier(el: Element): string {
  const text = textOf(el);
  if (text === "∣") return "|";
  if (text === "∥") return "\\|";
  const variant = VARIANTS[el.getAttribute("mathvariant") ?? ""];
  if (FUNCTIONS.has(text)) return `\\${text}`;
  const tex = symbols(text);
  if (text.length > 1 && el.nextElementSibling?.textContent === "\u2061") {
    return `\\operatorname{${tex}}`;
  }
  // one letter is in italics unless told otherwise, several are not
  if (!/^[a-zA-Z0-9]+$/.test(text)) {
    return variant && variant !== "mathrm" ? `\\${variant}{${tex}}` : tex;
  }
  if (variant) return `\\${variant}{${tex}}`;
  return text.length > 1 && !isOne(el, "mn") ? `\\mathrm{${tex}}` : tex;
}

function space(el: Element): string {
  const width = parseFloat(el.getAttribute("width") ?? "");
  return SPACES.find(([least]) => width >= least)?.[1] ?? "";
}

function table(el: Element): string {
  const rows = [...el.children].map((row) =>
    [...row.children].map(texOf).join(" & ")
  );
  const columns = Math.max(
    0,
    ...[...el.children].map((r) => r.children.length)
  );
  const align = (el.getAttribute("columnalign") ?? "").trim().split(/\s+/);
  const side = (i: number) => align[i] ?? align[align.length - 1];
  const sides = Array.from({ length: columns }, (_, i) =>
    /^(?:left|right)$/.test(side(i)) ? side(i)[0] : "c"
  ).join("");
  const body = rows.join(" \\\\ ");
  if (/^(?:rl)+r?$/.test(sides) && columns > 1) {
    return `\\begin{aligned}${body}\\end{aligned}`;
  }
  return /^c*$/.test(sides)
    ? `\\begin{matrix}${body}\\end{matrix}`
    : `\\begin{array}{${sides}}${body}\\end{array}`;
}

const isFence = (el: Element | undefined) =>
  isOne(el, "mo") && el?.getAttribute("fence") === "true";
const isBinomial = (el: Element | undefined) =>
  isOne(el, "mfrac") &&
  parseFloat(el?.getAttribute("linethickness") ?? "") === 0;

function row(el: Element): string {
  const items = [...el.children];
  const first = items[0];
  const last = items[items.length - 1];
  // one side may have none: `\left. x \right|`
  if (items.length > 1 && (isFence(first) || isFence(last))) {
    const [left, right] = [first, last].map((mo) =>
      isFence(mo) ? textOf(mo) : ""
    );
    const inner = items.filter(
      (item) => !(isFence(item) && (item === first || item === last))
    );
    if (inner.length === 1 && isBinomial(inner[0]) && left + right === "()") {
      return `\\binom${arg(inner[0].children[0])}${arg(inner[0].children[1])}`;
    }
    if (left === "{" && !right && inner.length === 1) {
      const cases = /^\\begin\{array\}\{ll?\}(.*)\\end\{array\}$/s.exec(
        texOf(inner[0])
      );
      if (cases) return `\\begin{cases}${cases[1]}\\end{cases}`;
    }
    const fence = (text: string) =>
      ({ "∣": "|", "∥": "\\|" })[text] ?? (symbols(text) || ".");
    return join([
      `\\left${fence(left)}`,
      ...inner.map(texOf),
      `\\right${fence(right)}`,
    ]);
  }
  return join(items.map(texOf));
}

function texOf(el: Element): string {
  const [a, b, c] = el.children;
  switch (nameOf(el)) {
    case "annotation":
    case "annotation-xml":
    case "mphantom":
      return "";
    case "semantics":
      return a ? texOf(a) : "";
    case "mi":
    case "mn":
      // KaTeX puts `\underset{a}{\overset{b}{=}}` in one
      return a && /^m(?!ark$)/.test(nameOf(a)) ? row(el) : identifier(el);
    case "mo":
      // `\overset{!}{=}`
      if (a) return row(el);
      return FUNCTIONS.has(textOf(el))
        ? `\\${textOf(el)}`
        : symbols(textOf(el));
    case "mtext":
    case "ms": {
      const text = (el.textContent ?? "").replace(/\u00a0/g, " ");
      if (text in NARROW) return NARROW[text];
      return text.trim()
        ? `\\text{${text.replace(
            /[{}$%#&_\\^~]/g,
            (char) => TEXT_ESCAPES[char] ?? `\\${char}`
          )}}`
        : text && "\\ ";
    }
    case "mspace":
      return space(el);
    case "mfrac":
      return isBinomial(el)
        ? `{${arg(a)}\\atop${arg(b)}}`
        : `\\frac${arg(a)}${arg(b)}`;
    case "msqrt":
      return `\\sqrt{${row(el)}}`;
    case "mroot":
      return `\\sqrt[${b ? texOf(b) : ""}]${arg(a)}`;
    case "msub":
      return `${base(a)}_${index(b)}`;
    case "msup":
      return base(a) + superscript(b);
    case "msubsup":
      return `${base(a)}_${index(b)}${superscript(c)}`;
    case "munder":
    case "mover": {
      const isOver = nameOf(el) === "mover";
      const mark = b && isOne(b, "mo") ? textOf(b) : "";
      const name = (isOver ? OVER : UNDER)[mark];
      if (name) {
        const isWide = b.getAttribute("stretchy") === "true";
        return `\\${(isWide && WIDE[name]) || name}${arg(a)}`;
      }
      const limit = (isOver ? "^" : "_") + index(b);
      const tex = a ? texOf(a) : "";
      // those with limits have them there, others only so
      if (
        /^\\(?:sum|prod|coprod|big[a-z]+|lim|max|min|sup|inf|det|gcd|Pr|(?:over|under)brace\{.*\})$/.test(
          tex
        )
      ) {
        return tex + limit;
      }
      return `\\${isOver ? "overset" : "underset"}${arg(b)}${arg(a)}`;
    }
    case "munderover":
      return `${base(a)}_${index(b)}^${index(c)}`;
    case "mtable":
      return table(el);
    default:
      return row(el);
  }
}

/** The TeX of a `math` element; empty if there is nothing in it */
export const texFromMathML = (math: Element): string =>
  texOf(math)
    // `\mathrm{a}\mathrm{b}`, as each letter has its own element
    .replace(/(\\math[a-z]+)\{[^{}]*\}(?:\1\{[^{}]*\})+/g, (all, name) => {
      const parts = [...all.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
      return `${name}{${join(parts)}}`;
    })
    .trim();
