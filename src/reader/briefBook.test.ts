import { beforeEach, expect, test, vi } from "vitest";

const { workers, tasks, getDocument } = vi.hoisted(() => {
  const workers: { destroyed: boolean; destroy(): void }[] = [];
  const tasks: { destroy: ReturnType<typeof vi.fn> }[] = [];
  return { workers, tasks, getDocument: vi.fn() };
});

vi.mock("@pdfjs/pdf.min.mjs", () => {
  class PDFWorker {
    destroyed = false;
    constructor() {
      workers.push(this);
    }
    destroy() {
      this.destroyed = true;
    }
  }
  (globalThis as Record<string, unknown>).pdfjsLib = {
    GlobalWorkerOptions: { workerSrc: "w" },
    PDFDataRangeTransport: class {},
    PDFWorker,
    getDocument,
  };
  return {};
});

import { openBookBrief } from "./document";

const file = () => new File(["%PDF-1.7 ..."], "a.pdf");
const opens = (promise: () => Promise<unknown>) =>
  getDocument.mockImplementation(() => {
    const task = { promise: promise(), destroy: vi.fn(async () => {}) };
    tasks.push(task);
    return task;
  });

beforeEach(() => {
  vi.useRealTimers();
  tasks.length = 0;
  getDocument.mockReset();
});

test("PDFs read in brief share a worker, stopped once unused", async () => {
  const getOutline = vi.fn();
  opens(async () => ({
    getMetadata: async () => ({ info: { Title: "T", Author: "A" } }),
    getOutline,
  }));
  const a = await openBookBrief(file(), 640);
  const b = await openBookBrief(file(), 640);
  expect(a.metadata.title).toBe("T");
  expect(workers).toHaveLength(1);
  expect(getDocument.mock.calls[1][0].worker).toBe(workers[0]);
  // not what the library does not show
  expect(getOutline).not.toHaveBeenCalled();

  vi.useFakeTimers();
  await a.destroy?.();
  expect(tasks[0].destroy).toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(workers[0].destroyed).toBe(false);
  await b.destroy?.();
  vi.advanceTimersByTime(60_000);
  expect(workers[0].destroyed).toBe(true);
});

test("a PDF failing to open is closed, its file too", async () => {
  opens(() => Promise.reject(new Error("password")));
  const close = vi.fn(async () => {});
  const bytes = new TextEncoder().encode("%PDF-1.7 ...");
  const read = async (start: number, len: number) =>
    bytes.slice(start, start + len);
  await expect(
    openBookBrief({ name: "a.pdf", size: bytes.length, read, close }, 640),
  ).rejects.toThrow("password");
  expect(tasks[0].destroy).toHaveBeenCalled();
  expect(close).toHaveBeenCalled();
});
