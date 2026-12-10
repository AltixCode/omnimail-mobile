import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";

// Android draws only the alpha channel of a small icon. A full-colour app icon
// comes out as a solid white square.
test("the Android notification icon is a 96px white silhouette on transparency", async () => {
  const root = new URL("../", import.meta.url);
  const config = JSON.parse(await readFile(new URL("app.json", root), "utf8"));
  const plugin = config.expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-notifications");
  const png = await readFile(new URL(plugin[1].icon, root));

  assert.equal(png.readUInt32BE(16), 96, "width");
  assert.equal(png.readUInt32BE(20), 96, "height");
  assert.deepEqual([png[24], png[25]], [8, 6], "8-bit RGBA");

  const chunks: Buffer[] = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    if (png.toString("ascii", at + 4, at + 8) === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = 96 * 4;
  let previous = Buffer.alloc(stride);
  let clear = 0;
  let solid = 0;
  for (let y = 0; y < 96; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? row[x - 4]! : 0;
      const b = previous[x]!;
      const c = x >= 4 ? previous[x - 4]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      row[x] = (row[x]! + [0, a, b, (a + b) >> 1, paeth][filter]!) & 255;
    }
    previous = row;
    for (let x = 0; x < stride; x += 4) {
      if (row[x + 3] === 0) clear++;
      else {
        solid++;
        assert.deepEqual([row[x], row[x + 1], row[x + 2]], [255, 255, 255], "visible pixels are white");
      }
    }
  }
  assert.ok(clear > 96 * 96 * 0.4, "mostly transparent");
  assert.ok(solid > 400, "has a shape");
});
