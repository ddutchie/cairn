/**
 * Vitest setup for the "component" project (jsdom + Testing Library).
 *
 * - Registers @testing-library/jest-dom matchers (toBeInTheDocument, toBeDisabled,
 *   toHaveAttribute, etc.).
 * - Auto-cleans the rendered DOM after every test to isolate cases.
 */

import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import { Path2D as Path2DImpl } from "@napi-rs/canvas";

// jsdom has no ResizeObserver, but components (e.g. the callout widget, which
// re-measures on height changes) reference it. A no-op stub lets them mount;
// tests that need to assert re-measurement can spy on requestMeasure instead.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// jsdom 31 draws 2D canvases with @napi-rs/canvas but doesn't expose Path2D,
// which the graph canvases build their batches with; use the canvas's own.
if (typeof globalThis.Path2D === "undefined") {
  globalThis.Path2D = Path2DImpl as unknown as typeof Path2D;
}

// jsdom does not implement matchMedia. Theme-aware components (e.g. AccentPicker
// tracking prefers-color-scheme) call it during render. Default to a non-match
// (i.e. dark, the app default) with the full MediaQueryList surface stubbed.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
});
