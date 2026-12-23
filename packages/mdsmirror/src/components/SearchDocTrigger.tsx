import { InputRule } from "prosemirror-inputrules";
import Extension from "../core/Extension";

const OPEN_REGEX = /^(.*)?\[\[$/;

export default class SearchDocTrigger extends Extension {
  get name() {
    return "search_doc";
  }

  inputRules() {
    return [
      new InputRule(OPEN_REGEX, (_state, match) => {
        if (match) {
          this.options.onOpen(match[1] || "");
        }
        return null;
      }),
    ];
  }
}
