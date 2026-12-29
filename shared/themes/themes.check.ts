/* node --import ./shared/themes/extless.mjs --test 'shared/themes/*.check.ts' */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { contrast, mix, themeOf, THEMES } from "./index";

test("themes.gen.ts matches the dashboard's theme.ts", () => {
  execFileSync(process.execPath, [fileURLToPath(new URL("./generate.mjs", import.meta.url)), "--check"], { stdio: "pipe" });
});

test("mix agrees with the browser's color-mix(in oklab)", () => {
  assert.equal(mix("#ffffff", 1, "#000000"), "#ffffff");
  assert.equal(mix("#ffffff", 0.5, "#000000"), "#636363");
});

test("an unknown key falls back, and AURORA keeps its square corners", () => {
  assert.equal(themeOf("a-theme-from-the-future").key, "aqua");
  assert.deepEqual(themeOf("aqua").radius, { s: 0, m: 0, l: 0 });
  assert.deepEqual(themeOf("amroth").radius, { s: 8, m: 10, l: 14 });
});

test("the sidebar's text reads on every surface it is drawn on, in every theme", () => {
  const low: string[] = [];
  for (const { key } of THEMES) {
    const { c } = themeOf(key);
    const pairs: [string, string, string][] = [
      ["txd on canvas", c.txd, c.canvas], ["txd on well", c.txd, c.well], ["txd on sel", c.txd, c.sel],
      ["txm on panel2", c.txm, c.panel2], ["txd on panel2", c.txd, c.panel2],
      ["acc on canvas", c.acc, c.canvas], ["info on canvas", c.info, c.canvas], ["info-hi on sel", c["info-hi"], c.sel],
      ["canvas on ask", c.canvas, c.ask], ["acc-on on acc", c["acc-on"], c.acc],
    ];
    for (const [what, a, b] of pairs) if (contrast(a, b) < 4.5) low.push(`${key}: ${what} ${contrast(a, b).toFixed(2)}`);
  }
  assert.deepEqual(low, []);
});
