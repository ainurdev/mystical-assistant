/**
 * The desktop's own arithmetic for a view, for the phone: sorting, totals, axes, the flow layout and
 * the line diff. `gen/` holds copies of the dashboard's files and nothing here changes what they do.
 * They only get a `!` where the app's stricter index check asks for one.
 *
 *     node shared/views/generate.mjs <folder with typescript in it>           compare
 *     node shared/views/generate.mjs <folder with typescript in it> --write   write
 *
 * The folder is any package with typescript installed, such as mobile/. Compare again whenever the
 * dashboard's files change: a stale copy adds up or sorts otherwise than the desktop.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [where = "mobile", flag] = process.argv.slice(2);
const ts = createRequire(join(resolve(where), "package.json"))("typescript");
const from = fileURLToPath(new URL("../../bridge/dashboard/web/src/lib/", import.meta.url)), to = fileURLToPath(new URL("./gen/", import.meta.url));
const FILES = ["dataview.ts", "codediff.ts", "worddiff.ts"];
const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true,
  noUncheckedIndexedAccess: true, allowImportingTsExtensions: true, noEmit: true, types: [], lib: ["lib.es2022.d.ts"] };
const maybe = (t) => (t.isUnion() ? t.types : [t]).some((x) => x.flags & ts.TypeFlags.Undefined);
/** Taken out of a list by its place, `const [a, b] = list`, where `list` could be shorter. */
const picked = (n, checker) => ts.isIdentifier(n) && !ts.isBindingElement(n.parent)
  && checker.getSymbolAtLocation(n)?.declarations?.some((d) => ts.isBindingElement(d) && ts.isArrayBindingPattern(d.parent) && !d.initializer
    && !checker.isTupleType(checker.getTypeAtLocation(d.parent)));

/** One pass of `!` over the files, by where TypeScript can't rule out that a looked-up value is missing. */
function pass(texts) {
  const host = ts.createCompilerHost(options), read = host.readFile.bind(host), open = host.getSourceFile.bind(host);
  host.readFile = (f) => texts.get(f) ?? read(f);
  host.getSourceFile = (f, ...more) => (texts.has(f) ? ts.createSourceFile(f, texts.get(f), options.target, true) : open(f, ...more));
  const program = ts.createProgram([...texts.keys()], options, host), checker = program.getTypeChecker();
  return new Map([...texts].map(([name, text]) => {
    const at = [];
    const visit = (n) => {
      const looked = ts.isElementAccessExpression(n) && !n.questionDotToken;
      if (looked || picked(n, checker)) {
        const p = n.parent, left = ts.isBinaryExpression(p) && p.left === n;
        const target = left && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        const handled = ts.isNonNullExpression(p) || (left && p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) || (ts.isPropertyAccessExpression(p) && p.questionDotToken);
        // Only what the index check itself added: a list of maybe-missing things keeps its own.
        const list = looked ? checker.getTypeAtLocation(n.expression) : null, item = list && (list.getNumberIndexType() ?? list.getStringIndexType());
        if (!target && !handled && maybe(checker.getTypeAtLocation(n)) && !(item && maybe(item))) at.push(n.getEnd());
      }
      ts.forEachChild(n, visit);
    };
    visit(program.getSourceFile(name));
    return [name, at.sort((a, b) => b - a).reduce((t, i) => `${t.slice(0, i)}!${t.slice(i)}`, text)];
  }));
}
let texts = new Map(FILES.map((f) => [from + f, readFileSync(from + f, "utf8")]));
for (let last = ""; last !== [...texts.values()].join(""); ) { last = [...texts.values()].join(""); texts = pass(texts); }

const stale = [];
for (const f of FILES) {
  const text = `// Written by shared/views/generate.mjs from bridge/dashboard/web/src/lib/${f}. Do not edit.\n${texts.get(from + f)}`;
  if (flag === "--write") writeFileSync(to + f, text);
  else { let had = ""; try { had = readFileSync(to + f, "utf8"); } catch { /* not there */ } if (had !== text) stale.push(f); }
}
if (stale.length) { console.error(`stale: ${stale.join(", ")}. Run generate.mjs with --write and look at what changed.`); process.exit(1); }
console.log(flag === "--write" ? `wrote ${FILES.length} files` : `ok: ${FILES.length} files are the dashboard's`);
