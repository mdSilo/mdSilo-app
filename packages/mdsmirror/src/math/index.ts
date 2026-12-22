/*---------------------------------------------------------
 *  Author: Benjamin R. Bray
 *  License: MIT (see LICENSE in project root for details)
 *--------------------------------------------------------*/

export { mathPlugin } from "./math-plugin";
export { blockMathRules, inlineMathRules } from "./math-from-html";
export { mathCopyPlugin } from "./plugins/math-copy";
export { mathSelectPlugin } from "./plugins/math-select";
export { mathBackspaceCmd } from "./plugins/math-backspace";
export {
  makeBlockMathInputRule,
  makeInlineMathInputRule,
  REGEX_BLOCK_MATH_DOLLARS,
  REGEX_INLINE_MATH_DOLLARS,
} from "./plugins/math-inputrules";
export { insertMathCmd } from "./commands/insert-math-cmd";
