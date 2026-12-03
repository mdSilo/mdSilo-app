import CodeFence from "./CodeFence";

export default class CodeBlock extends CodeFence {
  get name() {
    return "code_block";
  }

  get markdownToken() {
    return "code_block";
  }

  // Prism and Diagram plugins are registered once by CodeFence for both
  // `code_fence` and `code_block` to avoid duplicate PluginKey collisions.
  get plugins() {
    return [];
  }
}
