import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ignoreStrayDrops } from "./strayDrops";

describe("ignoreStrayDrops", () => {
  let stop: () => void;
  let el: HTMLElement;

  beforeEach(() => {
    stop = ignoreStrayDrops(window);
    el = document.body.appendChild(document.createElement("div"));
  });

  afterEach(() => {
    stop();
    document.body.innerHTML = "";
  });

  const fire = (type: string, types: string[], target: Element = el) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const dataTransfer = { types, dropEffect: "copy" };
    Object.assign(event, { dataTransfer });
    target.dispatchEvent(event);
    return { prevented: event.defaultPrevented, ...dataTransfer };
  };

  test("files dropped where nothing takes them are not opened", () => {
    expect(fire("dragover", ["Files"])).toMatchObject({
      prevented: true,
      dropEffect: "none",
    });
    expect(fire("drop", ["Files"]).prevented).toBe(true);
  });

  test("an element that takes files keeps its drop effect", () => {
    el.addEventListener("dragover", (e) => e.preventDefault());
    expect(fire("dragover", ["Files"]).dropEffect).toBe("copy");
  });

  test("text, and files on a file input, are left to the browser", () => {
    expect(fire("dragover", ["text/plain"]).prevented).toBe(false);
    expect(fire("drop", ["text/plain"]).prevented).toBe(false);
    const input = document.createElement("input");
    input.type = "file";
    el.appendChild(input);
    expect(fire("dragover", ["Files"], input).prevented).toBe(false);
    expect(fire("drop", ["Files"], input).prevented).toBe(false);
  });

  test("stops", () => {
    stop();
    expect(fire("drop", ["Files"]).prevented).toBe(false);
  });
});
