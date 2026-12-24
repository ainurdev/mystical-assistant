// Bundles the app the way a release does, for both systems, with the fixture flag set on
// purpose, and fails if any sample data is in it: src/dev/ here, or the mock desktops in
// contract/. The flag must not be enough on its own.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = mkdtempSync(join(tmpdir(), "mystical-bundle-"));
try {
  execFileSync("npx", ["expo", "export", "--platform", "all", "--no-bytecode", "--no-minify", "--clear", "--output-dir", out], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, CI: "1", EXPO_NO_TELEMETRY: "1", EXPO_PUBLIC_MYSTICAL_FIXTURE: "1" },
  });
  const bundles = readdirSync(out, { recursive: true }).map(String).filter((f) => /\.(js|hbc)$/.test(f));
  if (bundles.length !== 2) throw new Error(`expected an Android and an iOS bundle, got: ${bundles.join(", ") || "none"}`);
  for (const f of bundles) {
    const code = readFileSync(join(out, f), "utf8");
    if (!code.includes("No desktop paired")) throw new Error(`${f}: the production home isn't in the bundle, so this check proves nothing`);
    const leaked = ["sample-desk", "sample-laptop", "fixture-banner", "FixtureHome",
      "createDemoWorld", "Attic server", "Old tower", "mock-route-token"].filter((w) => code.includes(w));
    if (leaked.length) throw new Error(`${f} contains development data: ${leaked.join(", ")}`);
    console.log(`ok ${f}: no development data`);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
