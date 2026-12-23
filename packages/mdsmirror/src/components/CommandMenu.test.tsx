import * as React from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseDictionary } from "../dictionary";
import { parser } from "../server";
import CommandMenu, { Props } from "./CommandMenu";
import { EmbedDescriptor, MenuItem } from "./types";

// jsdom does not scroll
Element.prototype.scroll = vi.fn();

const embed = {
  title: "Video",
  icon: () => null,
  matcher: () => true,
  component: () => null,
} as unknown as EmbedDescriptor;

const setup = (matcher: () => boolean = () => true) => {
  const commands = { hr: vi.fn(), code: vi.fn(), embed: vi.fn() };
  const items: MenuItem[] = [
    { name: "hr", title: "Divider" },
    { name: "code", title: "Code" },
  ];
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({ doc: parser.parse("text") }),
  });
  const props = {
    rtl: false,
    commands,
    dictionary: baseDictionary,
    view,
    search: "",
    isSlash: true,
    onClose: vi.fn(),
    onClearSearch: vi.fn(),
    embeds: [{ ...embed, matcher }],
    items,
    renderMenuItem: (item: MenuItem, _: number, { selected }) => (
      <button data-selected={selected}>{item.title}</button>
    ),
  } as unknown as Props;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const { rerender } = render(<CommandMenu {...props} isActive={false} />);
  act(() => rerender(<CommandMenu {...props} isActive />));
  const list = () =>
    [...document.querySelectorAll("#slash-menu-container li")].map((li) =>
      li.querySelector("hr") ? "---" : li.textContent
    );
  const selected = () =>
    document.querySelector("[data-selected=true]")?.textContent;
  return { items, commands, list, selected };
};

describe("CommandMenu", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("the embeds are after a separator, the items given are not changed", () => {
    const { items, list } = setup();
    expect(list()).toEqual(["Divider", "Code", "---", "Video"]);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(list()).toEqual(["Divider", "Code", "---", "Video"]);
    expect(items).toHaveLength(2);
  });

  test("Enter takes the item shown as selected, past the separator too", () => {
    const { selected, commands } = setup();
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(selected()).toBe("Video");
    fireEvent.keyDown(window, { key: "Enter" });
    // asks for the link of the embed
    expect(
      document.querySelector("#slash-menu-container input[type=text]")
    ).not.toBeNull();
    expect(commands.hr).not.toHaveBeenCalled();
    expect(commands.code).not.toHaveBeenCalled();
  });

  test("the keys of an input method are not for the menu", () => {
    const { selected, commands } = setup();
    const first = selected();
    fireEvent.keyDown(window, { key: "ArrowDown", isComposing: true });
    expect(selected()).toBe(first);
    fireEvent.keyDown(window, { key: "Enter", isComposing: true });
    expect(commands.hr).not.toHaveBeenCalled();
  });

  test("a link the embed does not know is not inserted", () => {
    const { commands } = setup(() => false);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "Enter" });
    const input = document.querySelector(
      "#slash-menu-container input[type=text]"
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "https://other.site" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(commands.embed).not.toHaveBeenCalled();
  });
});
