import "@/lib/polyfills";
import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import ErrorBoundary from "@/ui/ErrorBoundary";
import { bookWindowParams, drawingWindowParams } from "@/state/windowKind";
import { initI18n } from "@/i18n";
import { ignoreStrayDrops } from "@/lib/strayDrops";

const App = lazy(() => import("@/App"));
// a window of one book, see shell/windows
const BookWindow = lazy(() => import("@/shell/BookWindow"));
const book = bookWindowParams();
// ... of one drawing, see draw/window
const DrawWindow = lazy(() => import("@/draw/DrawWindow"));
const drawing = drawingWindowParams();

const root = document.getElementById("root");

// the language last used, not to show English first
const render = (root: HTMLElement) =>
  createRoot(root).render(
    <React.StrictMode>
      <ErrorBoundary>
        <Suspense fallback={null}>
          {book ? (
            <BookWindow {...book} />
          ) : drawing ? (
            <DrawWindow {...drawing} />
          ) : (
            <App />
          )}
        </Suspense>
      </ErrorBoundary>
    </React.StrictMode>,
  );

ignoreStrayDrops(window);

if (root) {
  void initI18n().finally(() => render(root));
}
