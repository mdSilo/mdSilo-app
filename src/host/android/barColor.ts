import { invoke } from "@tauri-apps/api/core";

/** `#rrggbb` of a CSS color, e.g. `oklch(...)`: as the canvas draws it */
function hexOf(color: string): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  // not a color: the canvas would keep its black
  if (!ctx || !CSS.supports("color", color)) return;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
  if (!alpha) return; // transparent: no color to show, not black
  const rgb = [r, g, b];
  return `#${rgb.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** The status and navigation bars of Android in the colors of the theme. */
export function syncBarColor(): void {
  const color = getComputedStyle(document.documentElement)
    .getPropertyValue("--color-base-200")
    .trim();
  const hex = color && hexOf(color);
  if (!hex) return;
  void invoke("android_bar_color", { color: hex }).catch((e) =>
    console.error("Failed to color the bars:", e),
  );
}
