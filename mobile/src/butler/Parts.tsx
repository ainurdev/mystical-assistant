/* What else a Butler keeps: updates, follow-ups, recommendations, the Retro and its limits. Each
   is read when it is opened, and again when the connection comes back. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, View } from "react-native";
import { dropWords, dueLine, historyOf, isOpen, isRequest, itemWord, furtherWord, limitLine, mayStart, morning, nameOf, newsOf, originOf, pictureWords, placeOf, REQUEST_THEN, requestWord, reviewOf, sendWords, slotLine, startedWord, submittedWords, unenforcedLine, UNSUPPORTED, whyNotSend, type FollowUp, type PartName, type Rec, type RetroItem, type RetroScope, type RetroView, type Update, type UpdateMode } from "../../../shared/butler/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook } from "../sidebar";
import { Box, Buttons, Choice, dayOf, Field, Hint, modeWord, Prose, Sure, Trouble, useDead, usePanel, when } from "./bits";

/** Reads a part, and shows it, its trouble, or that it is on its way. */
function Part({ of, children }: { of: PartName; children: ReactNode }) {
  const { c } = useLook(), { desk, now } = usePanel(), part = now[of], online = now.link === "online";
  useEffect(() => { if (online) void desk.load(of); }, [desk, of, online]);
  return (
    <View style={{ gap: 4, paddingTop: 8 }}>
      {part.problem && <Trouble problem={part.problem} onRetry={online ? () => void desk.load(of) : undefined} />}
      {part.value ? children : !part.problem && (online ? <ActivityIndicator color={c.txm} accessibilityLabel="Reading" style={{ padding: 24 }} /> : <Hint icon="wifi-off">Not read yet.</Hint>)}
    </View>
  );
}

// ── Updates ──────────────────────────────────────────────────────────────────

const MODES: [UpdateMode, string][] = [["", "All"], ["unread", "Unread"], ["highlights", "Unread findings"], ["reports", "Reports and findings"]];
/** Each says only what its own choice looked for: other updates can still be unread. */
const EMPTY: Record<UpdateMode, string> = { "": "No task has said anything yet.", unread: "No unread updates.", highlights: "No unread findings.", reports: "No reports or findings." };

export function UpdatesView() {
  const { c } = useLook(), { desk, now } = usePanel(), { mode, query, value, loading } = now.updates, dead = useDead();
  const [words, setWords] = useState(query);
  const items = value?.items ?? [], unread = items.filter((u) => !u.read).slice(0, 24);
  /** An empty list says nothing about now when it couldn't be read again, or when the board, which is read more often, has news for it. */
  const old = now.link !== "online" || !!now.updates.problem || (!query && (mode === "highlights" ? !!now.board?.updates?.highlight : mode === "unread" && !!now.board?.updates?.unread));
  return (
    <Part of="updates">
      <Group radio label="Which updates">{MODES.map(([m, label], i) => <PickRow key={m} first={!i} label={label} on={mode === m} onPress={() => void desk.findUpdates(m, words)} />)}</Group>
      <View style={{ gap: 8, paddingVertical: 10 }}>
        <Field value={words} onChange={setWords} label="Search the updates" hint="Search the updates" />
        {(words.trim() !== query.trim()) && <Buttons><Button label={words.trim() ? "Search" : "Show all"} grow disabled={now.link !== "online"} onPress={() => void desk.findUpdates(mode, words.trim())} /></Buttons>}
      </View>
      {unread.length > 0 && now.access.act && <View style={{ paddingBottom: 10 }}><Buttons><Button label={`Mark these ${unread.length} read`} grow disabled={dead} onPress={() => void desk.markRead(unread)} /></Buttons></View>}
      {!items.length && !loading && <Hint>{old ? "Nothing was here when this was last read." : query ? "Nothing matches." : EMPTY[mode]}</Hint>}
      {items.map((u) => <UpdateBox key={u.id} u={u} />)}
      {value?.before !== undefined && <Buttons><Button label={loading ? "Reading…" : "Older updates"} grow disabled={loading || now.link !== "online"} onPress={() => void desk.olderUpdates()} /></Buttons>}
      {loading && !value && <Txt color={c.txm}>Reading…</Txt>}
    </Part>
  );
}

function UpdateBox({ u }: { u: Update }) {
  const { c } = useLook(), { desk, now, openChat, chatOf } = usePanel(), dead = useDead();
  const [whole, setWhole] = useState(false), [keep, setKeep] = useState(false), [title, setTitle] = useState(u.heading), [owes, setOwes] = useState<"you" | "agent">("agent");
  const long = u.body.length > 400;
  return (
    <Box>
      <View accessible style={{ gap: 3 }}>
        <Txt size={13} color={c.txm}>{`${u.read ? "" : "New. "}#${u.task} ${u.title}, ${when(u.at)}`}</Txt>
        {!!u.heading && <Txt w="700" color={c.txb} lead={1.35}>{u.heading}</Txt>}
      </View>
      <Prose text={long && !whole ? `${u.body.slice(0, 400)}…` : u.body} />
      <Buttons>
        {long && <Button label={whole ? "Show less" : "Read it all"} grow onPress={() => setWhole(!whole)} />}
        {openChat && chatOf(u.session) && <Button label={chatOf(u.session) === "copy" ? "Read the copy of its chat" : "Open in its chat"} grow onPress={() => openChat({ id: u.session, title: u.title, seq: u.task, target: { turn: u.turn, seq: u.seq, q: "" } })} />}
        {now.access.act && now.access.private && !keep && <Button label="Save as follow-up" grow disabled={dead} onPress={() => setKeep(true)} />}
      </Buttons>
      {keep && (
        <View style={{ gap: 8 }}>
          <Field value={title} onChange={setTitle} label="What is owed" hint="What is owed" />
          <View accessibilityRole="radiogroup" style={{ gap: 7 }}>
            <Choice label="The agent owes it" on={owes === "agent"} onPress={() => setOwes("agent")} />
            <Choice label="I owe it" on={owes === "you"} onPress={() => setOwes("you")} />
          </View>
          <Buttons>
            <Button label="Not now" grow onPress={() => setKeep(false)} />
            <Button label="Save it" primary grow disabled={dead || !title.trim()} onPress={() => void desk.saveFollowUp(u, title, owes).then((ok) => { if (ok) setKeep(false); })} />
          </Buttons>
        </View>
      )}
    </Box>
  );
}

// ── Follow-ups ───────────────────────────────────────────────────────────────

/** The desktop's RESOLVED_PAGE. */
const PAGE = 20;

export function FollowUpsView() {
  const { desk, now, name } = usePanel(), v = now.followups.value, resolved = v?.items.filter((f) => f.state === "resolved").length ?? 0;
  if (!now.access.private) return <Hint icon="lock">{`Follow-ups quote the Butler's chat. This phone's access on ${name} doesn't include them.`}</Hint>;
  const items = v?.items ?? [];
  const lists: [string, FollowUp[]][] = [["Owed by you", items.filter((f) => f.state === "open" && f.owes === "you")], ["Owed by agents", items.filter((f) => f.state === "open" && f.owes === "agent")],
    ["Later", items.filter((f) => f.state === "later")], ["Resolved", items.filter((f) => f.state === "resolved")]];
  return (
    <Part of="followups">
      {!items.length && <Hint>Nobody owes anything now.</Hint>}
      {lists.map(([word, rows]) => rows.length > 0 && <View key={word}><Label>{word}</Label>{rows.map((f) => <FollowBox key={`${f.id}/${f.state}/${f.at}`} f={f} />)}</View>)}
      {!!v && (v.skip > 0 || v.more !== undefined) && (
        <View style={{ gap: 6 }}>
          <Hint>{resolved ? `Resolved ${v.skip + 1} to ${v.skip + resolved} of ${v.resolved}.` : `${v.resolved} resolved.`}</Hint>
          <Buttons>
            {v.skip > 0 && <Button label="Newer resolved" grow disabled={now.followups.loading || !!now.busy || now.link !== "online"} onPress={() => void desk.pageFollowUps(Math.max(0, v.skip - PAGE))} />}
            {v.more !== undefined && <Button label="Older resolved" grow disabled={now.followups.loading || !!now.busy || now.link !== "online"} onPress={() => void desk.pageFollowUps(v.more!)} />}
          </Buttons>
        </View>
      )}
    </Part>
  );
}

function FollowBox({ f }: { f: FollowUp }) {
  const { c } = useLook(), { desk, now, openChat, chatOf } = usePanel(), dead = useDead();
  const [act, setAct] = useState<"" | "resolve" | "later">(""), [text, setText] = useState(""), [more, setMore] = useState(false);
  const history = historyOf(f, dayOf), detail = history.length > 0 || f.asks.length > 1;
  const from = [originOf(f), when(f.at)].filter(Boolean).join(", "), news = newsOf(f), last = f.asks.at(-1);
  return (
    <Box hot={f.state === "open" && f.owes === "you"}>
      <View accessible style={{ gap: 3 }}>
        <Txt w="700" color={c.txb} lead={1.35}>{f.title}</Txt>
        <Txt size={13} color={c.txm}>{from}</Txt>
      </View>
      {!!f.why && <Txt lead={1.4}>{f.why}</Txt>}
      {!!news && <Txt size={13.5} color={c.warn}>{news}</Txt>}
      {f.state === "later" && <Txt size={13.5} color={c.txm}>{f.until ? `Comes back ${dayOf(f.until)}` : "No date"}</Txt>}
      {!!f.result && <Txt size={13.5} color={c.txm}>{`How it ended${f.by === "agent" ? ", in the agent's words" : ""}: ${f.result}`}</Txt>}
      {f.in_retro && <Txt size={13.5} color={c.txm}>It is also on your open Retro.</Txt>}
      {more && detail && (
        <View style={{ gap: 6 }}>
          {f.asks.length > 1 && <><Txt size={13} color={c.txd}>{`Asked ${f.asks.length} times`}</Txt>
            {[...f.asks].reverse().map((a, i) => <Txt key={i} selectable size={13.5} lead={1.4} color={c.txm}>{`${dayOf(a.at)}${a.task ? `, #${a.task}` : ""}: ${a.quote}`}</Txt>)}</>}
          {history.length > 0 && <><Txt size={13} color={c.txd}>History</Txt>
            {history.map((h, i) => <Txt key={i} selectable size={13.5} lead={1.4} color={c.txm}>{h.text}</Txt>)}</>}
        </View>
      )}
      <Buttons>
        {detail && <Button label={more ? "Hide the history" : "Show the history"} grow onPress={() => setMore(!more)} />}
        {!!(openChat && last?.session && f.task && chatOf(last.session)) && <Button label={chatOf(last.session) === "copy" ? `Read the copy of #${f.task.seq}'s chat` : `Open #${f.task.seq}'s chat`} grow onPress={() => openChat({ id: last.session!, title: f.task!.title, seq: f.task!.seq, ...(last.turn ? { target: { turn: last.turn, seq: last.seq, q: "" } } : {}) })} />}
        {now.access.act && !act && f.state !== "resolved" && <Button label="Resolve" grow disabled={dead} onPress={() => setAct("resolve")} />}
        {now.access.act && !act && f.state !== "resolved" && <Button label="Later" grow disabled={dead} onPress={() => setAct("later")} />}
        {now.access.act && f.state !== "open" && <Button label="Open again" grow disabled={dead} onPress={() => void desk.reopenFollowUp(f)} />}
      </Buttons>
      {act === "resolve" && (
        <>
          <Field value={text} onChange={setText} label="How it ended" hint="How did it end?" />
          <Buttons><Button label="Not now" grow onPress={() => setAct("")} /><Button label="Resolve it" primary grow disabled={dead || !text.trim()} onPress={() => void desk.resolveFollowUp(f, text)} /></Buttons>
        </>
      )}
      {act === "later" && (
        <Buttons>
          <Button label="Tomorrow" grow disabled={dead} onPress={() => void desk.deferFollowUp(f, morning(1))} />
          <Button label="In a week" grow disabled={dead} onPress={() => void desk.deferFollowUp(f, morning(7))} />
          <Button label="No date" grow disabled={dead} onPress={() => void desk.deferFollowUp(f, null)} />
          <Button label="Keep it open" grow onPress={() => setAct("")} />
        </Buttons>
      )}
    </Box>
  );
}

// ── Recommendations ──────────────────────────────────────────────────────────

export function RecsView() {
  const { now } = usePanel(), rows = now.recs.value?.cards.flatMap((x) => x.rows) ?? [];
  const lists: [string, Rec[]][] = [["Open", rows.filter((r) => r.state === "open")], ["Started", rows.filter((r) => r.state === "started")], ["Dismissed", rows.filter((r) => r.state === "dismissed")]];
  return (
    <Part of="recs">
      {!rows.length && <Hint>The Butler hasn't recommended anything.</Hint>}
      {now.recs.value?.can_start === false && <Hint icon="lock">This chat isn't a Butler any more, so nothing can be started from it.</Hint>}
      {lists.map(([word, list]) => list.length > 0 && <View key={word}><Label>{word}</Label>{list.map((r) => <RecBox key={`${r.id}/${r.state}/${r.note_rev}`} r={r} />)}</View>)}
    </Part>
  );
}

function RecBox({ r }: { r: Rec }) {
  const { c } = useLook(), { desk, now, name } = usePanel(), dead = useDead();
  const [note, setNote] = useState(r.note), dirty = note.trim() !== r.note.trim(), open = r.state === "open";
  return (
    <Box>
      <Txt w="700" color={c.txb} lead={1.35}>{r.title}</Txt>
      {!!r.why && <Txt lead={1.4}>{r.why}</Txt>}
      {!!r.brief && <View><Txt size={13} color={c.txd}>What the agent gets</Txt><Prose text={r.brief} /></View>}
      {r.origin?.finding && <Txt size={13.5} lead={1.4} color={c.txm}>{`From ${r.origin.task ? `#${r.origin.task.seq}` : "a finding"}: ${r.origin.finding.quote}`}</Txt>}
      {!!(r.node_name || r.after) && <Txt size={13} color={c.txm}>{[r.node_name && `Runs on ${r.node_name}`, r.after && `After ${r.after}`].filter(Boolean).join(". ")}</Txt>}
      {r.task && <Txt size={13.5} w="600" color={c.txm}>{startedWord(r.task)}</Txt>}
      {open && now.access.act && (
        <>
          <Field value={note} onChange={setNote} label={`Your note for: ${r.title}`} hint="Add a note for the agent" disabled={!!now.busy} />
          {dirty && <Buttons><Button label="Save the note" grow disabled={dead} onPress={() => void desk.noteRec(r, note)} /></Buttons>}
          <Buttons>
            <Button label="Dismiss" grow disabled={dead || dirty} onPress={() => void desk.dismissRec(r, true)} />
            {mayStart(now.access, r) && <Sure label={dirty ? "Save the note first" : "Start it"} primary disabled={dirty || now.recs.value?.can_start === false} yes="Start the task"
              ask={[`Start “${r.title}” as a new task on ${placeOf(now, r.node_name, name)}?`, modeWord(now.mode, placeOf(now, r.node_name, name))].filter(Boolean).join(" ")} onYes={() => void desk.startRecs([r])} />}
          </Buttons>
          {!mayStart(now.access, r) && <Hint icon="lock">{furtherWord(r.node_name, name)}</Hint>}
        </>
      )}
      {!open && !!r.note && <Txt size={13.5} color={c.txm}>{`Your note: ${r.note}`}</Txt>}
      {r.state === "dismissed" && now.access.act && <Buttons><Button label="Put it back" grow disabled={dead} onPress={() => void desk.dismissRec(r, false)} /></Buttons>}
    </Box>
  );
}

// ── Retro ────────────────────────────────────────────────────────────────────

const SCOPES: [RetroScope, string][] = [["since-last", "Since the last one"], ["24h", "The last 24 hours"], ["open", "Everything still open"]];

export function RetroPart() {
  const { c } = useLook(), { desk, now, name } = usePanel(), v = now.retro.value, r = v?.retro ?? null, off = now.board?.retro_off, due = now.board?.retro?.due ?? [];
  const [scope, setScope] = useState<RetroScope>("since-last");
  const live = isOpen(v), over = v ? submittedWords(v) : null;
  /** Items with something typed or picked that isn't kept yet: a send would leave it behind. */
  const [loose, setLoose] = useState<readonly string[]>([]);
  const onLoose = useCallback((id: string, on: boolean) => setLoose((all) => (all.includes(id) === on ? all : on ? [...all, id] : all.filter((x) => x !== id))), []);
  if (off) return <Hint icon="monitor">{off}</Hint>;
  return (
    <Part of="retro">
      {r && (
        <View style={{ gap: 6, paddingBottom: 8 }}>
          <Txt size={16} w="700" color={c.txb}>{`Retro ${r.seq}, ${{ building: "being made", ready: "ready for you", submitted: over?.word ?? "submitted", dismissed: "dropped" }[r.state] ?? r.state}`}</Txt>
          {over && <Txt lead={1.4} color={c.txm}>{over.text}</Txt>}
          {!!r.lede && <Prose text={r.lede} />}
          {!!r.note && <Txt size={13.5} color={c.txm}>{r.note}</Txt>}
          {!!v?.total && <Txt size={13} color={c.txm}>{`${v.handled ?? 0} of ${v.total} handled`}</Txt>}
          {r.state === "building" && r.can_stop && now.access.act && <Buttons><Sure key={r.id} label="Stop making it" ask="Stop here? What it found so far stays." yes="Stop it" onYes={() => void desk.stopRetro(r.id)} /></Buttons>}
        </View>
      )}
      {due.length > 0 && (
        <Box>
          <Txt w="700" color={c.txb} lead={1.35}>{due.length === 1 ? "You set this aside, and it is due" : "You set these aside, and they are due"}</Txt>
          {due.map((d) => <Txt key={d.id} lead={1.4}>{d.title}</Txt>)}
          <Txt size={13.5} color={c.txm}>{due.length === 1 ? "It comes back in your next Retro." : "They come back in your next Retro."}</Txt>
        </Box>
      )}
      {v?.items.map((i) => <RetroBox key={`${i.id}/${i.updated}`} v={v} i={i} live={live} onLoose={onLoose} />)}
      {live && (v && now.access.act && nameOf(v) ? <RetroEnd v={v} loose={loose.length} /> : <Hint icon="monitor">{UNSUPPORTED.submitRetro}</Hint>)}
      {!live && now.access.act && (
        <View style={{ gap: 8 }}>
          <Label>Look back on</Label>
          <Group radio label="Look back on">{SCOPES.map(([s, label], i) => <PickRow key={s} first={!i} label={label} on={scope === s} onPress={() => setScope(s)} />)}</Group>
          <Buttons><Sure key={scope} label="Start a Retro" primary ask={`Have the Butler look back now? It works on ${placeOf(now, "", name)} and uses that account's limits.`} yes="Start the Retro" onYes={() => void desk.startRetro(scope)} /></Buttons>
        </View>
      )}
      {!r && !now.access.act && <Hint>There is no Retro.</Hint>}
    </Part>
  );
}

/** The end of the Retro on screen. What sending does is said before the tap that does it, and either question goes when the Retro moves. */
function RetroEnd({ v, loose }: { v: RetroView; loose: number }) {
  const { desk, now, name } = usePanel(), key = nameOf(v)?.exact, no = whyNotSend(v);
  return (
    <View style={{ gap: 8, paddingTop: 4 }}>
      {!!no && <Hint icon="monitor">{no}</Hint>}
      {loose > 0 && <Hint icon="monitor">{`You changed ${loose === 1 ? "an answer" : `${loose} answers`} above without keeping ${loose === 1 ? "it" : "them"}. Keep or undo that first.`}</Hint>}
      <Buttons>
        <Sure key={`drop/${key}`} label="Drop this Retro" disabled={loose > 0} ask={dropWords(v)} yes="Drop it" onYes={() => void desk.dropRetro(v)} />
        {!no && <Sure key={`send/${key}/${reviewOf(v)}`} label="Send to the Butler" primary disabled={loose > 0} ask={sendWords(v, placeOf(now, "", name), now.mode)} yes="Send it" onYes={() => void desk.sendRetro(v)} />}
      </Buttons>
    </View>
  );
}

function RetroBox({ v, i, live, onLoose }: { v: RetroView; i: RetroItem; live: boolean; onLoose: (id: string, on: boolean) => void }) {
  const { c } = useLook(), { desk, now } = usePanel(), dead = useDead();
  const [picks, setPicks] = useState(i.picks ?? []), [none, setNone] = useState(!!i.none), [reply, setReply] = useState(i.reply ?? "");
  const card = isRequest(i), can = live && now.access.act && !card, many = i.kind === "multi";
  const presets = i.presets ?? [], tick = i.kind === "ack" || i.kind === "action", pictures = pictureWords(i, live), word = itemWord(i, v, dayOf);
  const dirty = JSON.stringify([picks, none, reply]) !== JSON.stringify([i.picks ?? [], !!i.none, i.reply ?? ""]), unkept = can && dirty;
  useEffect(() => { onLoose(i.id, unkept); return () => onLoose(i.id, false); }, [onLoose, i.id, unkept]);
  return (
    <Box hot={live && i.state === "open" && !card}>
      <Txt w="700" color={c.txb} lead={1.35}>{i.title}</Txt>
      {!!word && <Txt size={13} color={c.txm}>{word}</Txt>}
      {!!i.body && <Prose text={i.body} />}
      {!!i.why && <Txt size={13.5} lead={1.4} color={c.txm}>{i.why}</Txt>}
      {!!pictures && <Hint icon="monitor">{pictures}</Hint>}
      {card && <Hint icon="concierge-bell">{live ? requestWord(i, now.elsewhere || !now.access.answer) : REQUEST_THEN}</Hint>}
      {!tick && !card && presets.length > 0 && (
        <View accessibilityRole={many ? undefined : "radiogroup"} style={{ gap: 7 }}>
          {presets.map((p, k) => (
            <Choice key={k} label={p.recommended ? `${p.label} (recommended)` : p.label} sub={p.description} many={many} disabled={!can} on={!none && picks.includes(k)}
              onPress={() => { setNone(false); setPicks(many ? (picks.includes(k) ? picks.filter((x) => x !== k) : [...picks, k].sort((a, b) => a - b)) : [k]); }} />
          ))}
          <Choice label="None of these" many={many} disabled={!can} on={none} onPress={() => { setNone(!none); setPicks([]); }} />
        </View>
      )}
      {can && (
        <>
          <Field value={reply} onChange={setReply} label={`Your words on: ${i.title}`} hint="Say it in your own words" />
          <Buttons>
            <Button label="Set aside" grow disabled={dead || dirty} onPress={() => void desk.draftRetro(i, { later: "next" })} />
            {tick ? <Button label={i.state === "done" ? "Not done yet" : "Done"} primary grow disabled={dead} onPress={() => void desk.draftRetro(i, { state: i.state === "done" ? "open" : "done", picks: [], none: false, reply })} />
              : <Button label="Keep this answer" primary grow disabled={dead || !dirty || (!picks.length && !none && !reply.trim())} onPress={() => void desk.draftRetro(i, { state: "answered", picks, none, reply })} />}
          </Buttons>
        </>
      )}
      {!can && !!reply && <Txt size={13.5} color={c.txm}>{`Your words: ${reply}`}</Txt>}
    </Box>
  );
}

// ── Limits and overlaps ──────────────────────────────────────────────────────

export function LimitsView() {
  const { c } = useLook(), { desk, now, name } = usePanel(), locks = now.board?.locks, online = now.link === "online", o = now.overlap, may = now.access.private;
  useEffect(() => { if (online && may) void desk.load("overlap"); }, [desk, online, may]);
  // The desktop's clock and this phone's may differ by up to two minutes; the ages here are to the minute.
  const at = Date.now() / 1000;
  return (
    <View style={{ paddingTop: 4 }}>
      <Label>Limits</Label>
      {!locks?.locks.length && <Hint>{locks ? "No limits are set." : `${name} doesn't say which limits there are.`}</Hint>}
      {locks?.locks.map((l) => {
        const line = limitLine(l);
        return (
          <Box key={l.name}>
            <View accessible style={{ gap: 3 }}>
              <Txt w="700" color={c.txb}>{l.name}</Txt>
              <Txt size={13.5} color={c.txm}>{[line.use, line.more].filter(Boolean).join(", ")}</Txt>
              {!!line.warn && <Txt size={13.5} color={c.warn}>{line.warn}</Txt>}
              {!!l.note && <Txt size={13} color={c.txd}>{l.note}</Txt>}
            </View>
            {[...l.held, ...l.waiting, ...l.lost].map((s) => {
              const w = slotLine(s, at);
              return <View key={`${s.id}/${w.word}`} accessible style={{ gap: 1 }}><Txt color={c.txh}>{`${w.word}: ${w.who}`}</Txt><Txt size={13} color={w.warn ? c.warn : c.txm}>{w.more}</Txt></View>;
            })}
          </Box>
        );
      })}
      {locks?.unenforced.map((u) => <Hint key={u.node}>{unenforcedLine(u)}</Hint>)}
      <Hint>{UNSUPPORTED.limits}</Hint>
      <Label>Overlapping work</Label>
      {!may ? <Hint icon="lock">{`This phone's access on ${name} doesn't include which files a task changed.`}</Hint>
        : o.problem ? <Trouble problem={o.problem} onRetry={online ? () => void desk.load("overlap") : undefined} />
          : !o.value ? <Hint>{online ? "Reading…" : "Not read yet."}</Hint>
            : o.value.error ? <Hint>{o.value.error}</Hint>
              : !o.value.pairs.length ? <Hint>No two tasks change the same files.</Hint>
                : o.value.pairs.map((p, i) => (
                  <Box key={i}>
                    <Txt w="600" color={c.txb} lead={1.35}>{p.tasks.map((t) => `#${t.seq} ${t.title}`).join(" and ")}</Txt>
                    {p.same_checkout && <Txt size={13.5} color={c.warn}>They work in the same folder.</Txt>}
                    {p.notes.map((n) => <Txt key={n} size={13.5} color={c.txm}>{n}</Txt>)}
                    <Txt selectable mono size={12.5} lead={1.5} color={c.txm}>{p.files.map((f) => f.path).join("\n")}</Txt>
                  </Box>
                ))}
      {!!o.value?.unchecked.length && <Hint>{`Not checked: ${o.value.unchecked.map((u) => `#${u.seq} (${u.why})`).join(", ")}`}</Hint>}
    </View>
  );
}
