/* One board over the whole screen, a step at a time: the page, a comment, the comments, and the
   review before anything goes to a chat. Android back goes one step back.

   Only the button of the review sends. What it does is decided by the book (shared/designBoards/
   book.ts), which reads everything again first. Drafts live as long as this screen. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Modal, ScrollView, View } from "react-native";
import { useHold } from "../chatLinks/holds";
import {
  aboutOf, changedLine, checkedLine, desktopSteps, draw, LIKENESS, line, MARKED, MARKED_MEANS, MAX_WORDS, modeName, modeWarning, NOTES, outcomeLine, pathOf, sayBoardProblem, sendLabel, wayLine,
  type BoardDesk, type BoardProblem, type Boards, type BoardView, type Comment, type El, type PictureHead, type Review,
} from "../../../shared/designBoards/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { Drawing, partName } from "./Drawing";
import { CritiqueStep } from "./Critique";
import { Fact, Field, Note, Page, Segments, Steps, TAP } from "./parts";

/** What only the desktop can show. The app decides what to do with it, and may do nothing: this part opens nothing. */
export interface DesktopHandOff { kind: "board" | "address" | "browser"; nodeId: string; chatId: string; board: string; page: string | null }
export interface BoardPlace {
  /** The app's own record of the desktop. `state: "removed"` closes what is open. */
  machine: { id: string; name: string; state?: string };
  /** One for the app. */
  book: Boards;
  /** Reads a picture's first bytes: `headOf` of shared/gallery. Without it, pictures are empty boxes. */
  head?: PictureHead;
  onDesktop?: (h: DesktopHandOff) => void;
  /** Shows what the chat's shared browser has open now. A card knows nothing about now, so only the chat goes along. */
  onBrowser?: (chatId: string) => void;
  onOpenChat?: (chatId: string) => void;
}
export interface OpenBoard { chatId: string; /** The chat's title, for the steps at the desktop. */ chat: string; /** Said there in place of its title. */ spot?: string; board: string; title: string }

type Step = { k: "view" } | { k: "pages" } | { k: "versions" } | { k: "write" } | { k: "comments" } | { k: "send" } | { k: "critique" };
interface Draft { id: string; page: string; version: number | null; hash: string | null; at: El | null; text: string; was?: Comment }
type Wide = "phone" | "tablet" | "desktop";
type Tone = "made" | "light" | "dark";
const WIDE: Record<Wide, number> = { phone: 0, tablet: 768, desktop: 1280 }, EVERY = 5000;

export function BoardScreen({ open, place, onClose }: { open: OpenBoard; place: BoardPlace; onClose: () => void }) {
  const { still } = useLook(), { book, machine } = place, [desk, setDesk] = useState<BoardDesk | null>(null);
  useEffect(() => { const d = book.open(machine.id, open.chatId, open.board); setDesk(d); void d.refresh(); return () => { d.close(); }; }, [book, machine.id, open.chatId, open.board]);
  const [back, setBack] = useState<{ go: () => void } | null>(null);
  useHold(true);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={() => (back ? back.go() : onClose())} statusBarTranslucent navigationBarTranslucent>
      {desk ? <Board desk={desk} open={open} place={place} onClose={onClose} onBack={setBack} /> : <Page title={open.title} back="Close" icon="x" onBack={onClose}><View /></Page>}
    </Modal>
  );
}

function Board({ desk, open, place, onClose, onBack }: { desk: BoardDesk; open: OpenBoard; place: BoardPlace; onClose: () => void; onBack: (b: { go: () => void }) => void }) {
  const { book, machine } = place, v = useSyncExternalStore(desk.subscribe, desk.get), name = machine.name;
  const [trail, setTrail] = useState<Step[]>([{ k: "view" }]), at = trail.at(-1)!;
  const [draft, setDraft] = useState<Draft | null>(null), [note, setNote] = useState(""), [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const [wide, setWide] = useState<Wide>("phone"), [tone, setTone] = useState<Tone>("made"), [picking, setPicking] = useState(false), [said, setSaid] = useState<BoardProblem | null>(null);
  const known = v.board !== null;
  // What was written here goes with the board it is about.
  const [had, setHad] = useState(false);
  if (known && !had) setHad(true);
  if (!known && had) { setHad(false); setTrail([{ k: "view" }]); setDraft(null); setNote(""); setChosen(null); setPicking(false); setSaid(null); }

  useEffect(() => {
    const timer = setInterval(() => { if (AppState.currentState === "active") void desk.refresh(true); }, EVERY);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") void desk.refresh(); else book.suspend(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [desk, book]);

  const to = (s: Step) => { setSaid(null); setTrail((t) => [...t, s]); }, home = () => { setSaid(null); setTrail([{ k: "view" }]); };
  const back = useCallback(() => {
    setSaid(null);
    if (v.busy === "send") return;                     // what is on its way can't be taken back by leaving
    if (at.k === "send") desk.closeReview();           // also one that is still being read
    if (at.k === "critique") desk.closeCritique();
    if (v.review || v.critic) return;
    if (picking) setPicking(false); else if (trail.length > 1) setTrail((t) => t.slice(0, -1)); else onClose();
  }, [v.busy, v.review, v.critic, desk, at.k, picking, trail.length, onClose]);
  useEffect(() => { onBack({ go: back }); }, [back, onBack]);

  const steps = (page?: string) => desktopSteps(name, open.chat, v.board?.title ?? open.title, page, open.spot);
  const problem = said && <Note say tone="bad">{sayBoardProblem(said, name)}</Note>;

  if (!v.board) {
    return (
      <Page title={open.title} sub={name} back="Close" icon="x" onBack={onClose} foot={v.problem ? <Button label="Look again" disabled={v.looking} onPress={() => void desk.refresh()} /> : undefined}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          {v.problem ? <><Note say tone="bad">{sayBoardProblem(v.problem, name)}</Note><Note>To see it at the desktop:</Note><Steps of={steps()} /></> : <Note say>{`Asking ${name}…`}</Note>}
        </ScrollView>
      </Page>
    );
  }
  const board = v.board;

  // ── A comment ──
  if (at.k === "write" && draft) {
    const save = async () => {
      const got = await desk.save({ id: draft.id, page: draft.page, hash: draft.hash, at: draft.at ? { selector: pathOf(draft.at), about: aboutOf(draft.at) } : null, text: draft.text, ...(draft.was ? { was: draft.was } : {}) });
      if (got.ok) { setDraft(null); back(); } else setSaid(got.problem);
    };
    const up = draft.at?.up && draft.at.tag !== "body" ? draft.at.up : null, late = !draft.was && draft.hash !== null && v.page === draft.page && v.now !== null && v.now.hash !== draft.hash;
    return (
      <Page title={draft.was ? "Change the comment" : "New comment"} sub={`${line(draft.page)}, ${board.title}`} back="Back, keep the draft" onBack={back} foot={<>
        <Button label="Discard" disabled={v.busy !== null} onPress={() => { setDraft(null); back(); }} />
        <Button label={v.busy === "comment" ? "Saving…" : "Save on the board"} primary disabled={v.busy !== null || !draft.text.trim()} onPress={() => void save()} /></>}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14 }}>
          {problem}
          <Fact name="About" value={draft.was ? draft.was.about || "The whole page" : draft.at ? partName(draft.at) : "The whole page"} />
          {up && <View style={{ alignItems: "flex-start" }}><Button label={up.tag === "body" ? "Take the whole page" : "Take the part around it"} onPress={() => setDraft({ ...draft, at: up.tag === "body" ? null : up })} /></View>}
          {late && <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="care">{`The page changed after you chose this. It is at version ${v.now?.version ?? "?"} now.`}</Note><Button label="It still fits" onPress={() => { setSaid(null); setDraft({ ...draft, version: v.now?.version ?? null, hash: v.now?.hash ?? null }); }} /></View>}
          <Field label="Your comment" value={draft.text} onChange={(text) => setDraft({ ...draft, text })} most={MAX_WORDS} focus />
          <Note>{`Everybody who can open this board on ${name} sees it. It goes to an agent only when somebody sends it.`}</Note>
        </ScrollView>
      </Page>
    );
  }

  if (at.k === "send") {
    if (v.review) return <ReviewStep desk={desk} v={v} review={v.review} desktop={name} problem={said} onProblem={setSaid} onBack={back} onSent={() => { setNote(""); setChosen(null); home(); }} />;
    const mine = v.comments.filter((c) => board.pages.some((p) => p.name === c.page)), on = chosen ?? new Set(mine.filter((c) => !c.marked).map((c) => c.id)), ids = mine.filter((c) => on.has(c.id)).map((c) => c.id);
    return (
      <Page title="Send feedback" sub={`To the chat “${open.chat}” on ${name}`} back="Back" onBack={back}
        foot={<Button label={v.busy === "review" ? "Reading…" : "Review the message"} primary disabled={v.busy !== null || (!ids.length && !note.trim())} onPress={() => void desk.review(ids, note).then((r) => setSaid(r.ok ? null : r.problem))} />}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
          {problem}
          <Note>Nothing is sent yet. You see the whole message first.</Note>
          {mine.map((c) => (
            <CommentRow key={c.id} c={c} role="checkbox" on={on.has(c.id)} onPress={() => { const next = new Set(on); if (!next.delete(c.id)) next.add(c.id); setChosen(next); }} />
          ))}
          {!mine.length && <Note>This board has no comments. You can still send a message about it.</Note>}
          <Field label="Something to add (optional)" value={note} onChange={setNote} most={MAX_WORDS} />
        </ScrollView>
      </Page>
    );
  }

  if (at.k === "critique") return <CritiqueStep desk={desk} v={v} desktop={name} problem={said} onProblem={setSaid} onBack={back} />;

  if (at.k === "comments") return <CommentsStep v={v} desk={desk} desktop={name} busy={v.busy !== null} problem={problem} onProblem={setSaid} onBack={back}
    onEdit={(was) => { setDraft({ id: was.id, page: was.page, version: null, hash: null, at: null, text: was.text, was }); to({ k: "write" }); }} />;

  if (at.k === "pages" || at.k === "versions") {
    const rows = at.k === "pages"
      ? board.pages.map((p) => ({ key: p.name, on: p.name === v.page, title: line(p.name), sub: [p.direction, p.url && "at an address, on the desktop only"].filter(Boolean).join(", "), go: () => { void desk.goTo(p.name); } }))
      : [...(v.now?.versions ?? [])].reverse().map((n) => ({ key: String(n), on: n === (v.old?.version ?? v.now?.version), title: `Version ${n}`, sub: n === v.now?.version ? "The page as it is now" : "", go: () => { void desk.look(n); } }));
    return (
      <Page title={at.k === "pages" ? "Pages" : "Versions"} sub={at.k === "pages" ? board.title : line(v.page)} back="Back" onBack={back}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 16 }}>
          {rows.map((r) => <Row key={r.key} role="radio" on={r.on} title={r.title} sub={r.sub} onPress={() => { r.go(); back(); }} />)}
          {at.k === "versions" && <View style={{ paddingTop: 12 }}><Note>The desktop keeps the last 30 versions of a page.</Note></View>}
        </ScrollView>
      </Page>
    );
  }

  // ── The page ──
  const here = v.comments.filter((c) => c.page === v.page), fresh = v.comments.filter((c) => !c.marked).length, canComment = !v.old && !!v.page;
  const startAt = (e: El | null) => { setPicking(false); setDraft({ id: book.newId(), page: v.page, version: v.now?.version ?? null, hash: v.now?.hash ?? null, at: e && e.tag !== "body" ? e : null, text: "" }); to({ k: "write" }); };
  return (
    <Page title={board.title} sub={picking ? "Tap the part your comment is about" : `${name}, ${v.old ? `an older version of ${line(v.page)}` : line(v.page)}`} back={picking ? "Stop choosing" : "Close"} icon="x" onBack={back} foot={picking ? <Button label="About the whole page" onPress={() => startAt(null)} /> : <>
      <Button label={`Comments (${v.comments.length})`} onPress={() => to({ k: "comments" })} />
      {v.old ? <Button label="Back to the newest" onPress={() => void desk.look(null)} /> : <Button label={draft ? "Go on with your comment" : "Comment"} disabled={!canComment} onPress={() => { if (draft) to({ k: "write" }); else if (v.now?.html) setPicking(true); else startAt(null); }} />}
      <Button label="Send feedback" primary={fresh > 0} onPress={() => to({ k: "send" })} /></>}>
      <Viewer v={v} place={place} wide={wide} onWide={setWide} tone={tone} onTone={setTone} onPick={picking ? startAt : null} here={here} steps={steps} open={open}
        onPages={() => to({ k: "pages" })} onVersions={() => to({ k: "versions" })} onCritique={() => to({ k: "critique" })} desk={desk} />
    </Page>
  );
}

function Viewer({ v, desk, place, open, wide, onWide, tone, onTone, onPick, here, steps, onPages, onVersions, onCritique }: {
  v: BoardView; desk: BoardDesk; place: BoardPlace; open: OpenBoard; wide: Wide; onWide: (w: Wide) => void; tone: Tone; onTone: (t: Tone) => void; onPick: ((e: El) => void) | null; here: Comment[];
  steps: (page?: string) => string[]; onPages: () => void; onVersions: () => void; onCritique: () => void;
}) {
  const look = useLook(), { c, theme, height } = look, [room, setRoom] = useState(0), [more, setMore] = useState(false), name = place.machine.name, board = v.board!, now = v.now, { head } = place;
  const html = v.old ? v.old.html : now?.html ?? null, width = Math.max(WIDE[wide], room), dark = tone === "dark" || (tone === "made" && !theme.light);
  const drawing = useMemo(() => (html !== null && room ? draw(html, { width, height, dark }, { theme: tone === "made" ? null : tone, ...(head ? { head } : {}) }) : null), [html, room, width, height, dark, tone, head]);
  const selectors = useMemo(() => (v.old ? [] : here.map((x) => x.selector)), [v.old, here]);
  const all = now?.versions ?? [], shown = v.old?.version ?? now?.version ?? null, i = shown === null ? -1 : all.indexOf(shown), page = board.pages.find((p) => p.name === v.page), before = all[i - 1], after = all[i + 1], odd = v.outcome !== null && (v.outcome.k === "unsure" || v.outcome.k === "unread" || v.outcome.k === "astray" || (v.outcome.k === "taken" && v.outcome.ran !== null) || v.outcome.marks === "swept");
  const hand = (kind: DesktopHandOff["kind"]) => place.onDesktop && <View style={{ alignItems: "flex-start" }}><Button label="Hand over to the desktop" onPress={() => place.onDesktop!({ kind, nodeId: place.machine.id, chatId: open.chatId, board: board.id, page: v.page || null })} /></View>;
  const text = (body: ReactNode) => <View style={{ gap: 12, padding: 14 }}>{body}</View>;
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
      <View style={{ gap: 10, padding: 14 }}>
        {v.problem && <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayBoardProblem(v.problem, name)}</Note>{!v.fresh && <Note>What follows is the last this phone read.</Note>}<Button label="Look again" disabled={v.looking} onPress={() => void desk.refresh()} /></View>}
        {v.outcome && (
          <View style={{ gap: 8, padding: 12, borderWidth: 1, borderColor: odd ? c.warn : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
            <Note say tone={odd ? "care" : "quiet"}>{outcomeLine(v.outcome, name)}</Note>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {v.outcome.k === "unsure" && <Button label={v.busy ? "Looking…" : "Look in the chat again"} disabled={v.busy !== null} onPress={() => void desk.check()} />}
              {place.onOpenChat && <Button label="Open the chat" onPress={() => place.onOpenChat!(open.chatId)} />}
              <Button label={v.outcome.k === "unsure" || v.outcome.k === "unread" ? "I looked, stop warning" : "Hide this"} onPress={desk.dismiss} />
            </View>
          </View>
        )}
        {v.gonePage !== null && <Note say tone="care">{`“${line(v.gonePage)}” isn't on this board any more.${v.page ? " This is another page." : ""}`}</Note>}
        <Row title={page ? line(page.name) : "No page"} sub={[page?.direction, `${board.pages.length} ${board.pages.length === 1 ? "page" : "pages"}`].filter(Boolean).join(", ")} hint="Chooses a page" onPress={onPages} more />
        {shown !== null && (
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Button label="Older" disabled={before === undefined} onPress={() => { if (before !== undefined) void desk.look(before); }} />
            <Tap label={`Version ${shown}${v.old ? ", older" : ", the newest"}. ${all.length} kept`} hint="Shows all versions" onPress={onVersions} style={{ flexGrow: 1, minHeight: TAP, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderRadius: theme.radius.m }}>
              <Txt size={14.5} w="600" color={v.old ? c.warn : c.txb}>{`Version ${shown}${v.old ? " (older)" : ""}`}</Txt>
            </Tap>
            <Button label="Newer" disabled={after === undefined} onPress={() => { if (after !== undefined) void desk.look(after); }} />
          </View>
        )}
        {v.twins.names.length > 0 && <View style={{ gap: 8, alignItems: "flex-start" }}><Note tone="care">{`The desktop keeps this page's versions together with those of ${v.twins.names.map((n) => `“${line(n)}”`).join(" and ")}, because their names are alike.${v.twins.oneFile ? " They also show the same file." : ""} So a version here can be the other page's, and this page is looked at only when you ask.`}</Note><Button label="Look again" disabled={v.looking} onPress={() => void desk.refresh()} /></View>}
        {!v.old && !onPick && page && now && <Row title="Critique" sub="A model's list of problems. Nothing is asked before you confirm" hint="Opens it, and asks nothing" onPress={onCritique} more />}
        {html !== null && (
          <>
            <Segments label="Width" on={wide} of={[["phone", "Phone"], ["tablet", "Tablet"], ["desktop", "Desktop"]]} onPick={onWide} />
            <Segments label="Colours" on={tone} of={[["made", "As made"], ["light", "Light"], ["dark", "Dark"]]} onPick={onTone} />
            <Tap label="A simplified drawing" hint="Says how it differs from the real page" state={{ expanded: more }} onPress={() => setMore(!more)} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: TAP }}>
              <Txt size={14} color={c.txm} style={{ flex: 1 }}>{`A simplified drawing${drawing?.notes.length ? ". Some things are missing" : ""}`}</Txt><Icon name={more ? "chevron-down" : "chevron-right"} size={18} />
            </Tap>
            {more && <View style={{ gap: 6 }}><Note>{LIKENESS}</Note>{drawing?.notes.map((n) => <Note key={n}>{NOTES[n]}</Note>)}<Note>To see the real page:</Note><Steps of={steps(line(v.page))} />{hand("board")}</View>}
            {drawing?.notes.includes("empty") && !more && <Note tone="care">{NOTES.empty}</Note>}
          </>
        )}
      </View>
      <View onLayout={(e) => setRoom(Math.floor(e.nativeEvent.layout.width))}>
        {drawing && html !== null ? (
          <ScrollView horizontal={width > room} scrollEnabled={width > room} style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: onPick ? c.acc : c.line2 }}><Drawing drawing={drawing} width={width} onPick={onPick} selectors={selectors} /></ScrollView>
        ) : now?.url ? text(<>
          <Note>This page is a running app or a site. Only the desktop's own browser shows it, so the phone doesn't open it.</Note>
          <Fact name="Address on the desktop" value={line(now.url, 400)} /><Steps of={steps(line(v.page))} />{hand("address")}</>)
          : now?.missing ? text(<Note tone="care">{`${name} can't read this page's file. It is gone, or over 2 MB.`}</Note>)
            : text(<Note say>{board.pages.length ? "Reading the page…" : "This board has no pages."}</Note>)}
      </View>
    </ScrollView>
  );
}

function Row({ title, sub, hint, role = "button", on, onPress, more }: { title: string; sub: string; hint?: string; role?: "button" | "radio"; on?: boolean; onPress: () => void; more?: boolean }) {
  const { c, theme } = useLook();
  return (
    <Tap role={role} state={role === "radio" ? { checked: !!on } : undefined} label={[title, sub].filter(Boolean).join(", ")} hint={hint} onPress={onPress}
      style={[{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingVertical: 8 }, more ? { paddingHorizontal: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m } : { borderBottomWidth: 1, borderBottomColor: c.line }]}>
      <View style={{ flex: 1, gap: 2 }}><Txt size={15.5} w="600" color={c.txb}>{title}</Txt>{!!sub && <Txt size={13} color={c.txm}>{sub}</Txt>}</View>
      {on ? <Icon name="check" size={20} color={c.acc} /> : more ? <Icon name="chevron-right" size={18} /> : null}
    </Tap>
  );
}

const KIND = { comment: "Comment", draw: "Drawing", tweak: "Change of values" } as const;
const wordsFor = (x: Comment): string => x.text || (x.kind === "tweak" ? x.changes.map((ch) => `${ch.prop}: ${ch.from || "unset"} → ${ch.to}`).join("; ") : "No words");
function CommentRow({ c: x, role, on, onPress, children }: { c: Comment; role?: "checkbox"; on?: boolean; onPress?: () => void; children?: ReactNode }) {
  const { c, theme } = useLook(), sub = [KIND[x.kind], line(x.page), x.about, x.marked ? MARKED : ""].filter(Boolean).join(", ");
  const body = <View style={{ flex: 1, gap: 3 }}><Txt size={15.5} lead={1.4} color={c.txb}>{wordsFor(x)}</Txt><Txt size={13} color={c.txm}>{sub}</Txt></View>;
  const box = { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, padding: 12, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m } as const;
  if (!role) return <View style={{ gap: 6 }}><View accessible style={box}>{body}</View>{children}</View>;
  return (
    <Tap role={role} state={{ checked: !!on }} label={`${wordsFor(x)}. ${sub}`} onPress={onPress} style={box}>
      <View style={{ width: 22, height: 22, borderRadius: Math.min(5, theme.radius.s), borderWidth: 2, borderColor: on ? c.acc : c.txm, backgroundColor: on ? c.acc : "transparent", alignItems: "center", justifyContent: "center" }}>{on && <Icon name="check" size={15} color={c["acc-on"]} />}</View>{body}
    </Tap>
  );
}

function CommentsStep({ v, desk, desktop, busy, problem, onProblem, onBack, onEdit }: { v: BoardView; desk: BoardDesk; desktop: string; busy: boolean; problem: ReactNode; onProblem: (p: BoardProblem | null) => void; onBack: () => void; onEdit: (c: Comment) => void }) {
  const [sure, setSure] = useState<string | null>(null);
  const drop = async (c: Comment) => { const got = await desk.drop(c); setSure(null); onProblem(got.ok ? null : got.problem); };
  return (
    <Page title="Comments" sub={v.board!.title} back="Back" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
        {problem}
        {!v.comments.length && <Note>Nobody has commented on this board.</Note>}
        {v.comments.some((x) => x.marked) && <Note>{MARKED_MEANS}</Note>}
        {v.comments.map((x) => (
          <CommentRow key={x.id} c={x}>
            {sure === x.id && <Note say tone="care">{`This removes it from the board on ${desktop}, for everybody.`}</Note>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {sure === x.id ? <><Button label="Keep it" onPress={() => setSure(null)} /><Button label="Remove it" disabled={busy} onPress={() => void drop(x)} /></>
                : <><Button label={x.marked ? "Change and reopen" : "Change the words"} disabled={busy} onPress={() => onEdit(x)} /><Button label="Remove" disabled={busy} onPress={() => { onProblem(null); setSure(x.id); }} /></>}
            </View>
          </CommentRow>
        ))}
        <Note>Drawing on a page and changing its values is done at the desktop. Those show up here, and can be sent from here. A drawing can go into a turn that runs, or answer its question, but it can't start a new turn.</Note>
      </ScrollView>
    </Page>
  );
}

function ReviewStep({ desk, v, review: r, desktop, problem, onProblem, onBack, onSent }: { desk: BoardDesk; v: BoardView; review: Review; desktop: string; problem: BoardProblem | null; onProblem: (p: BoardProblem | null) => void; onBack: () => void; onSent: () => void }) {
  const { c, theme } = useLook(), changed = changedLine(r), warning = modeWarning(r), checked = checkedLine(r), sending = v.busy === "send";
  const send = async () => {
    onProblem(null);
    const got = await desk.confirm(r, { ...(r.held !== null ? { force: true } : {}), ...(r.again ? { again: true } : {}) });
    // A changed review is on screen by now and says itself what is different.
    if (got.ok) onSent(); else if (!desk.get().review?.changed.length && desk.get().review?.held == null) onProblem(got.problem);
  };
  return (
    <Page title="Review the message" sub={r.board.title} back="Back, send nothing" onBack={onBack} foot={<><Button label="Cancel" disabled={sending} onPress={onBack} /><Button label={sending ? "Sending…" : sendLabel(r)} primary disabled={v.busy !== null} onPress={() => void send()} /></>}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        {problem && <Note say tone="bad">{sayBoardProblem(problem, desktop)}</Note>}
        {changed && <Note say tone="care">{changed}</Note>}
        {r.held !== null && <Note say tone="care">{`${desktop} started nothing. It thinks this belongs in another chat: ${line(r.held, 300)}`}</Note>}
        {r.again && <Note say tone="care">A feedback message went to this chat before and its reply was lost. It may be there already. Look in the chat first.</Note>}
        <Fact name="Chat" value={line(r.target.title)} />
        <Fact name="Desktop and project" value={`${r.target.desktop}, ${r.target.project}`} />
        <Fact name="Folder and branch" value={[line(r.target.folder, 300) || "Folder not known", line(r.target.branch) || "branch not known"].join(", ")} />
        <Fact name="What happens" value={wayLine(r)} />
        <Fact name="Permission mode" value={modeName(r.target.mode)} />
        <Fact name="Agent and login" value={`${line(r.target.agent) || "Agent not known"}, ${r.target.account === null ? "login not known" : line(r.target.account) || "the desktop's default login"}`} />
        {warning && <Note tone="care">{warning}</Note>}
        {r.target.archived && <Note tone="care">This chat is archived.</Note>}
        {r.otherMaker && <Note tone="care">Another chat made this board. This goes to the chat above, not to that one.</Note>}
        {r.pages.map((p) => <Note key={p.name}>{p.version !== null ? `${line(p.name)}: version ${p.version}` : p.twins.length ? `${line(p.name)}: no version is named, because it shares them with ${p.twins.map((n) => `“${line(n)}”`).join(" and ")}` : `${line(p.name)}: has no version`}</Note>)}
        {r.pages.filter((p) => p.sameFile.length > 0).map((p) => <Note key={`${p.name}/file`} tone="care">{`${line(p.name)} is the same file as ${p.sameFile.map((n) => `“${line(n)}”`).join(" and ")}. A change to one changes them all.`}</Note>)}
        {r.comments.length > 0 && <Note>The desktop doesn't keep which version a comment was written on. Look whether each still fits.</Note>}
        {checked && <Note>{checked}</Note>}
        <View style={{ gap: 6 }}>
          <Txt size={13} color={c.txm}>The whole message</Txt>
          <View style={{ padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.well }}><Txt mono selectable size={13.5} lead={1.5} color={c.txh}>{r.text}</Txt></View>
        </View>
      </ScrollView>
    </Page>
  );
}
