import { ellipsis, smartQuotes, InputRule } from "prosemirror-inputrules";
import Extension from "../core/Extension";

// not `-->`, which closes a comment `<!-- -->`
const rightArrow = new InputRule(/(?:^|[^-])(->)$/, "→");

export default class SmartText extends Extension {
  get name() {
    return "smart_text";
  }

  inputRules() {
    const rules = [rightArrow, ellipsis, ...smartQuotes];
    // code is as typed
    rules.forEach((rule) => (rule.inCodeMark = false));
    return rules;
  }
}
