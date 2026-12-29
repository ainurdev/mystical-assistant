/**
 * What the app's source must have for links to be safe, read from its structure and not its text.
 *
 * `createApp` may return the app itself (#62), or something that draws it, as #105's `Root` does so
 * that the whole app can be taken away and drawn anew. The rules are the same for both: the one inbox
 * listens in `createApp`, outside whatever is replaced, and what stands over the app holds links back
 * from inside the app that has it. What can't be read is a problem too, never a pass.
 *
 * Pure: the check hands in TypeScript and the files. It reads, so it proves the wiring is there and
 * where; what the wiring does is for the other checks.
 */
import type TS from "../../mobile/node_modules/typescript/lib/typescript.js";

type Fn = TS.FunctionDeclaration | TS.FunctionExpression | TS.ArrowFunction | TS.MethodDeclaration;
const APP = "shell/App.tsx";
/** Its question stands over the page it is asked from, and that page is held. */
const ASKED_FROM_A_HELD_PAGE = "profiles/ProfilesPage.tsx";

/** `files`: the shipped source by its path under mobile/src. Empty when all is in place. */
export function linkProblems(ts: typeof TS, files: ReadonlyMap<string, string>): string[] {
  const out: string[] = [], bad = (what: string): void => { out.push(what); };
  const trees = new Map([...files].map(([f, code]) => [f, ts.createSourceFile(f, code, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)] as const));

  const find = <T extends TS.Node>(at: TS.Node, is: (n: TS.Node) => n is T): T[] => {
    const hits: T[] = [], go = (n: TS.Node): void => { if (is(n)) hits.push(n); ts.forEachChild(n, go); };
    go(at);
    return hits;
  };
  const isFn = (n: TS.Node | undefined): n is Fn => !!n && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n));
  const above = (n: TS.Node): TS.Node[] => { const up: TS.Node[] = []; for (let p = n.parent; p; p = p.parent) up.push(p); return up; };
  const fnOf = (n: TS.Node): Fn | undefined => above(n).find(isFn);
  const inside = (n: TS.Node, box: TS.Node): boolean => n === box || above(n).includes(box);
  const flat = (n: TS.Node): string => n.getText().replace(/\s+/g, "");
  const has = (at: TS.Node, name: string): boolean => find(at, ts.isIdentifier).some((x) => x.text === name);
  const body = (f: Fn): TS.Block | null => (f.body && ts.isBlock(f.body) ? f.body : null);
  /** A step of the function itself: not in an `if`, a loop, an effect or another function. */
  const isStep = (n: TS.Node, f: Fn): boolean => ts.isExpressionStatement(n.parent) && n.parent.parent === body(f);
  const returns = (f: Fn): TS.ReturnStatement[] => find(f, ts.isReturnStatement).filter((r) => fnOf(r) === f);
  const early = (n: TS.Node, f: Fn): boolean => returns(f).every((r) => n.pos < r.pos);
  const reached = (n: TS.Node, f: Fn): boolean => isStep(n, f) && early(n, f);
  /** What a file calls something it imports, so that `Modal as Window` is still a Modal. */
  const names = (tree: TS.SourceFile, name: string, from: RegExp): Set<string> => new Set(find(tree, ts.isImportSpecifier)
    .filter((s) => (s.propertyName ?? s.name).text === name && from.test((s.parent.parent.parent.moduleSpecifier as TS.StringLiteral).text)).map((s) => s.name.text));
  const calls = (at: TS.Node, called: Set<string>): TS.CallExpression[] => find(at, ts.isCallExpression).filter((c) => ts.isIdentifier(c.expression) && called.has(c.expression.text));
  const methods = (at: TS.Node, of: Set<string>, method: string): TS.CallExpression[] => find(at, ts.isCallExpression)
    .filter((c) => ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === method && ts.isIdentifier(c.expression.expression) && of.has(c.expression.expression.text));
  const isTag = (n: TS.Node): n is TS.JsxOpeningElement | TS.JsxSelfClosingElement => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);
  const drawn = (at: TS.Node, called: Set<string>) => find(at, isTag).filter((t) => called.has(t.tagName.getText()));
  const attr = (t: TS.JsxOpeningElement | TS.JsxSelfClosingElement, name: string): TS.JsxAttribute | undefined => t.attributes.properties.find((p): p is TS.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
  const value = (a: TS.JsxAttribute | undefined): TS.Expression | undefined => (a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : undefined);
  /** Drawn whenever `f` draws: under no condition, and in no function but a boundary's `draw`. */
  const always = (n: TS.Node, f: Fn): boolean => {
    for (const p of above(n)) {
      if (p === f) return true;
      if (ts.isConditionalExpression(p) || ts.isIfStatement(p) || ts.isBinaryExpression(p) || ts.isCallExpression(p) || ts.isIterationStatement(p, false) || ts.isSwitchStatement(p)) return false;
      if (isFn(p) && !(ts.isJsxExpression(p.parent) && ts.isJsxAttribute(p.parent.parent) && p.parent.parent.name.getText() === "draw")) return false;
    }
    return false;
  };
  const RN = /^react-native$/, OWN = /(^|\/)chatLinks(\/|$)/, RECOVERY = /(^|\/)screenRecovery(\/|$)/;
  const everywhere = <T>(get: (tree: TS.SourceFile, f: string) => T[]): T[] => [...trees].flatMap(([f, tree]) => get(tree, f));

  // ---- every file: what opens over the app ----
  for (const [f, tree] of trees) {
    for (const i of find(tree, ts.isImportDeclaration)) {
      const from = (i.moduleSpecifier as TS.StringLiteral).text;
      if (from === "expo-linking") bad(`${f} hears links by expo-linking`);
      if (RN.test(from) && i.importClause && (i.importClause.name || (i.importClause.namedBindings && ts.isNamespaceImport(i.importClause.namedBindings)))) bad(`${f} takes react-native whole, so its modals can't be read`);
    }
    const holdCalls = calls(tree, names(tree, "useHold", OWN)), modals = drawn(tree, names(tree, "Modal", RN)), owners = new Set(modals.map((m) => above(m).filter(isFn).at(-1)));
    for (const owner of owners) {
      const mine = modals.filter((m) => owner && inside(m, owner)), held = holdCalls.filter((c) => owner && fnOf(c) === owner && reached(c, owner));
      if (!owner || held.length !== mine.length) { bad(`${f} draws ${mine.length || "a"} Modal with ${held.length} useHold`); continue; }
      const guards = returns(owner).flatMap((r) => { const at = above(r).find(ts.isIfStatement); return at && ts.isPrefixUnaryExpression(at.expression) ? [flat(at.expression.operand)] : []; });
      const want = mine.map((m) => { const v = value(attr(m, "visible")); return v && ts.isIdentifier(v) ? v.text : guards[0] ?? "true"; });
      const got = held.map((c) => (c.arguments[0] ? flat(c.arguments[0]) : ""));
      if (want.sort().join() !== got.sort().join()) bad(`${f} holds for ${got.join()} while its Modal is there for ${want.join()}`);
    }
    const holders = names(tree, "linkHolds", OWN);
    if (f !== ASKED_FROM_A_HELD_PAGE) for (const ask of methods(tree, names(tree, "Alert", RN), "alert")) {
      const free = find(tree, ts.isVariableDeclaration).find((d) => d.initializer && methods(d.initializer, holders, "hold")[0] === d.initializer && d.pos < ask.pos && above(ask).includes(d.parent.parent.parent));
      if (!free) { bad(`${f} asks without holding`); continue; }
      // Whatever ends the question lets go: directly, or by a function that does.
      const ends = new Set([free.name.getText()]), box = free.parent.parent.parent;
      for (const d of find(box, ts.isVariableDeclaration)) if (d !== free && isFn(d.initializer) && calls(d.initializer, ends).length) ends.add(d.name.getText());
      const letsGo = (o: TS.ObjectLiteralExpression, key: string): boolean => o.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === key && [...ends].some((e) => has(p.initializer, e)));
      const buttons = find(ask, ts.isObjectLiteralExpression).filter((o) => o.properties.some((p) => p.name?.getText() === "text")), rest = ask.arguments[3];
      if (!buttons.length || !buttons.every((b) => letsGo(b, "onPress"))) bad(`${f} has an answer that never lets links go`);
      if (rest && ts.isObjectLiteralExpression(rest) && /cancelable:true/.test(flat(rest)) && !letsGo(rest, "onDismiss")) bad(`${f} never lets links go when its question is put away`);
    }
  }

  // ---- the one inbox, in createApp itself ----
  const app = trees.get(APP), create = app?.statements.find((s): s is TS.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "createApp"), room = create && body(create);
  if (!app || !create || !room) return [...out, `${APP} has no createApp`];
  const made = everywhere((tree) => calls(tree, names(tree, "createLinkInbox", OWN))), home = made[0]?.parent;
  if (made.length !== 1) return [...out, made.length ? `${made.length} link inboxes are made` : "no link inbox: contract/chatLinks/wiring.patch isn't applied here"];
  if (!home || !ts.isVariableDeclaration(home) || home.parent.parent.parent !== room) return [...out, "the inbox isn't made in createApp itself"];
  const inbox = new Set([home.name.getText()]), opts = made[0]!.arguments[0];
  if (!opts || !/[{,]holds:linkHolds[,}]/.test(flat(opts)) || !/[{,]place[:(]/.test(flat(opts))) bad("the inbox isn't given linkHolds and place");

  const heard = everywhere((tree) => methods(tree, inbox, "listen")), listen = heard[0];
  if (heard.length !== 1) bad(`${heard.length} listeners for links`);
  else if (!reached(listen!, create)) bad("the listener isn't in createApp itself, outside every screen");
  const linking = (method: string) => everywhere((tree) => methods(tree, names(tree, "Linking", RN), method));
  for (const method of ["getInitialURL", "addEventListener"]) {
    const uses = linking(method);
    if (uses.length !== 1 || !listen || !inside(uses[0]!, listen)) bad(`Linking.${method} is used ${uses.length} times, or outside the one listener`);
  }
  if (listen) {
    if (find(listen, ts.isPropertyAccessExpression).some((p) => p.name.text === "remove")) bad("the listener is taken away");
    if (methods(listen, names(app, "AppState", RN), "addEventListener").length !== 1 || !/"background"/.test(flat(listen))) bad("the inbox isn't told that the app was left");
  }

  const forgets = everywhere((tree) => methods(tree, inbox, "forget")), forget = forgets[0], clear = forget && fnOf(forget);
  const named = clear && ts.isVariableDeclaration(clear.parent) && clear.parent.parent.parent.parent === room ? clear.parent.name.getText() : null;
  if (forgets.length !== 1 || !clear || !named || !reached(forget!, clear) || !clear.parameters[0] || forget!.arguments[0]?.getText() !== clear.parameters[0].name.getText()) bad("an unpaired desktop isn't always forgotten, once, by the inbox");
  else if (!find(room, ts.isPropertyAssignment).some((p) => p.name.getText() === "onForgotten" && has(p.initializer, named))) bad("nothing calls what forgets a desktop");

  // ---- the app's root, and the app in it ----
  const last = returns(create).at(-1), given = last?.expression;
  const local = (name: string): Fn | undefined => {
    for (const s of room.statements) {
      if (ts.isFunctionDeclaration(s) && s.name?.text === name) return s;
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (d.name.getText() === name && isFn(d.initializer)) return d.initializer;
    }
    return undefined;
  };
  const root = isFn(given) ? given : given && ts.isIdentifier(given) ? local(given.text) : undefined;
  const navs = calls(app, new Set(["useSidebarNav"])), screen = navs[0] && fnOf(navs[0]), nav = navs[0]?.parent;
  if (returns(create).length !== 1 || last?.parent !== room || !root) return [...out, "what createApp returns can't be read"];
  if (navs.length !== 1 || !screen || !nav || !ts.isVariableDeclaration(nav) || above(nav).find(isFn) !== screen) return [...out, "the app's one navigation can't be found"];
  if (screen !== root) {
    const name = ts.isFunctionDeclaration(screen) ? screen.name?.text : ts.isVariableDeclaration(screen.parent) ? screen.parent.name.getText() : undefined;
    const uses = name ? drawn(app, new Set([name])) : [];
    if (!name || local(name) !== screen || uses.length !== 1 || !inside(uses[0]!, root) || !always(uses[0]!, root)) bad("the root doesn't draw the app once and always");
  }

  const holds = calls(app, names(app, "useHold", OWN)), sheets = `${nav.name.getText()}.state.sheets.length`;
  const forSheets = holds.filter((c) => [`${sheets}>0`, `!!${sheets}`].includes(c.arguments[0] ? flat(c.arguments[0]) : ""));
  if (forSheets.length !== 1 || !reached(forSheets[0]!, screen)) bad("the app doesn't hold links back once for its sheets, before it returns");
  if (holds.some((c) => !reached(c, screen))) bad(`${APP} has a useHold outside the app, or after it may have returned`);

  const pages = everywhere((tree) => drawn(tree, names(tree, "ChatLinkPage", OWN))), page = pages[0];
  if (pages.length !== 1) bad(`${pages.length} pages for links`);
  else if (!inside(page!, screen) || !always(page!, screen) || !inside(page!, returns(screen).at(-1)!) || !above(page!).some((p) => ts.isJsxAttribute(p) && p.name.getText() === "over")) bad("the page for links isn't always drawn over the app");
  else if (value(attr(page!, "inbox"))?.getText() !== [...inbox][0]) bad("the page for links has another inbox");

  // ---- with #105: what is taken away on a fault lets go of its holds, and its stand-in is no modal ----
  const down = drawn(app, names(app, "AppRecovery", RECOVERY)), guards = drawn(app, names(app, "ScreenRecovery", RECOVERY)), alive = calls(app, names(app, "useAppDrawn", OWN));
  if (alive.length !== 1 || !reached(alive[0]!, screen)) bad("links aren't held back while the app itself isn't drawn: useAppDrawn, once, in the app");
  const own = page && guards.find((g) => inside(page, g)), at = own && value(attr(own, "at")), told = own && value(attr(own, "onDown"));
  if (down.length && page && !own) bad("the page for links has no ScreenRecovery of its own");
  if (own && (!told || methods(told, inbox, "failed").length !== 1)) bad("a link whose page failed isn't let go: onDown and failed");
  const notes = new Set(find(screen, ts.isVariableDeclaration).filter((d) => d.initializer && [...inbox].some((x) => flat(d.initializer!).includes(`${x}.note`))).map((d) => d.name.getText()));
  if (own && (!at || ![...notes].some((n) => has(at, n)))) bad("the line about a link stays away after its page failed: its note belongs in `at`");
  for (const g of guards) {
    const open = value(attr(g, "open"));
    if (open && ts.isPropertyAccessExpression(open) && ts.isIdentifier(open.expression) && !holds.some((c) => reached(c, screen) && has(c, (open.expression as TS.Identifier).text) && has(c, open.name.text))) bad(`a failed page doesn't hold links back: ${flat(open)}`);
  }
  return out;
}
