// Run: node --experimental-strip-types src/lib/caps.check.ts  (from web/)
//
// Uppercase text goes through `.caps` (index.css), not a rule's own `text-transform: uppercase`:
// one class is what a theme turns off (pebble's sentence case) and what a screen reader's text
// stays readable under. Older rules still set it themselves; this holds them at their count, so
// a new one fails here, and moving an old one to `.caps` lowers the number below (never raise it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const CEILING = 82; // 2026-12-05

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const own = css.split("\n").filter((l) => /text-transform:\s*uppercase/.test(l) && !/^\.caps\s*\{/.test(l));
assert.ok(
  own.length <= CEILING,
  `index.css sets text-transform: uppercase in ${own.length} rules, ${own.length - CEILING} more than the ${CEILING} it had: ` +
    "put className=\"caps\" on the element instead",
);
if (own.length < CEILING) console.log(`# caps.check: ${own.length} now, under ${CEILING}: lower CEILING to ${own.length}`);
