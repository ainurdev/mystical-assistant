// Bundles the app the way a release does, for both systems, with the mock flag set on purpose,
// and fails if anything of src/dev/ or contract/ is in it: the flag must not be enough on its
// own. It bundles a development build too and wants the same words found there, so a renamed
// sample can't turn this into a check that always passes.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MOCK = ["mock-voice-pass", "createDemoWorld", "createMockWorld", "MockDesktop", "Attic server", "Old tower", "mock-route-token", "Split the basket rules", "Codex hooks, warned and not", "The share stand-in fails", "Lower Studio to Work while the next question for a command is out", "Lose the reply to", "MockProjects", "MockCopyMove", "Label the greenhouse shelves", "MockChatManagement", "Sort the seed packets", "MockReports", "Reports, kept and not", "MockDocs", "Tidy the docs", "Sample shop", "MockProfiles", "wt/checkout", "Careful, second login", "INVENTED-TEAMMATE", "Glaze for the kiln door", "addCardDetails", "SHOP_TEST_KEY", "look at basket rule", "withEvents", "Records of every kind", "createButlerDemo", "withButlers", "attachButlers", "MockButler", "Harbor release", "the-desktop-itself", "withButlerActivity", "Butler with nothing to tell", "addBackground", "MockBackground", "invented-watch", "MockDeviceRuns", "createFilesDemo", "MockProjectFiles", "Studio, wt/checkout", "createGitDemo", "MockGit", "git/checked", "Check the basket on a real screen", "withEndings", "Turns that ended every way", "MockNamedFiles", "Files it named", "createTerminalsDemo", "addTerminals", "Pretend shell. It knows", "MockDevServers", "mock-dev-password", "Studio answers, but its chats don't", "MockComputer", "addComputers", "Pretend Sheets", "pretend-host", "What Studio says of its load", "Mocktown, Made-up Region", "MockAutomations", "createAutomationsDemo", "Test on every push", "MockNotices", "invented-never-shown", "addSettings", "MockSettings", "MockGitLevels", "Count the seed packets", "MockReleaseNotes", "invented-note-never-shown", "addUsage", "MockUsage", "MockAutoCompact", "Sort the button drawer", "addLimits", "MockLimits", "the mock hands no work to another login", "Press the early apples", "a-project-with-a-rather-long-name-that-has-to-wrap", "addTools", "MockTools", "addProviders", "MockProviders", "build key", "addButlerSetup", "MockSetup", "MockFlows", "The basket forgets its coupon", "MockLessons", "MockRivendellJobs", "Free delivery bar in the basket", "MockRivendell", "Bigger baskets", "A task of another project", "MockSuggestions", "sample-pack:review", "withPins", "Pins of every kind", "MockAside", "Passages to ask about", "MockTeam", "createTeamWorld", "Find every use of applyDiscount", "MockShares", "Kiln door, second firing", "MockAppearance", "MockDesignSystems", "Market kit", "MockBoards", "addBoards", "Checkout ideas", "Calm, but the total is hard to find.", "MockNextSteps", "Invented step of another folder", "MockGallery", "Reading list, sorted", "addViews", "MockViews", "Close the month", "MockProjectMaps", "mock-never-fetched", "MockBrowsers", "addBrowsers", "Pretend shop: your basket"];
/** Of the renderer harness and its probes. Nothing imports those, so they are in no development build either. */
const NEVER = ["createFabric", "ZQX-"];
const REAL = "Pair a desktop to start";

function bundles(platform, ...more) {
  const out = mkdtempSync(join(tmpdir(), "mystical-bundle-"));
  try {
    execFileSync("npx", ["expo", "export", "--platform", platform, "--no-bytecode", "--no-minify", "--output-dir", out, ...more], {
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, CI: "1", EXPO_NO_TELEMETRY: "1", EXPO_PUBLIC_MYSTICAL_MOCK: "1" },
    });
    return readdirSync(out, { recursive: true }).map(String).filter((f) => /\.(js|hbc)$/.test(f)).map((f) => [f, readFileSync(join(out, f), "utf8")]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const has = (code) => [...MOCK, ...NEVER].filter((w) => code.includes(w));
const wrong = [];

const release = bundles("all", "--clear");
if (release.length !== 2) wrong.push(`expected an Android and an iOS bundle, got ${release.length}`);
for (const [file, code] of release) {
  if (!code.includes(REAL)) wrong.push(`${file}: the real home isn't in it, so this proves nothing`);
  if (has(code).length) wrong.push(`${file} holds development code: ${has(code).join(", ")}`);
}
const [[, dev]] = bundles("android", "--dev");
const missing = MOCK.filter((w) => !dev.includes(w));
if (missing.length) wrong.push(`not in the development build either, so update MOCK: ${missing.join(", ")}`);

if (wrong.length) { console.error(wrong.join("\n")); process.exit(1); }
console.log(`ok: ${MOCK.length} marks of the mock, all in a development build, none in the Android or iOS release`);
