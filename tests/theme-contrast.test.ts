import { test } from "node:test";
import assert from "node:assert/strict";
import { Colors } from "../src/constants/theme.ts";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

for (const scheme of ["light", "dark"] as const) {
  const palette = Colors[scheme];
  test(`${scheme} text colours meet WCAG AA on every surface they sit on`, () => {
    for (const text of ["textPrimary", "textSecondary", "textMuted"] as const) {
      for (const surface of ["background", "surface", "surfaceElevated", "surfaceHighlight"] as const) {
        const ratio = contrast(palette[text], palette[surface]);
        assert.ok(ratio >= 4.5, `${text} on ${surface}: ${ratio.toFixed(2)}`);
      }
    }
  });
}

test("selected chips are readable: primary text on the primary tint", () => {
  for (const scheme of ["light", "dark"] as const) {
    const ratio = contrast(Colors[scheme].primary, Colors[scheme].primaryLight);
    assert.ok(ratio >= 4.5, `${scheme} primary on primaryLight: ${ratio.toFixed(2)}`);
  }
});
