/* A project's design system as its desktop finds it: the written rules, tokens, colours, components
   and what was linked. Everything on it came out of a project's files, so it is drawn as text and
   plain squares: no name or address here can be pressed.

   The one change is taking a link off the list. It is reviewed first, sent once, and then this page
   shows what the desktop says now. The rest is done on the desktop, and the page says why. */
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import {
  AT_DESKTOP, DESKTOP_PAGE, effects, KIND, linkToAgents, mayReview, none, NOT_THIS, onlyThere, PROMPTS, sayProblem, scope, toAgents,
  type DesignSystemsClient, type Found, type LinkRow, type Place, type Sheet, type SystemProblem, type SystemResult, type Unlinked, type UnlinkReview,
} from "../../../shared/designSystems/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Confirm, Field, Note, Page, Path, useAct } from "../projects/parts";
import { Button, Group, Label, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";

export interface DesignSystemProps {
  client: DesignSystemsClient; machine: Machine; project: Project; level: Level;
  /** The chat this is seen from, and its folder as the app last read it. */
  chat: string; folder: string | null;
}

/** For the Project tab: the way in, or why there is none. */
export function DesignSystem(p: DesignSystemProps) {
  const { machine, project, level, chat, folder, client } = p;
  if (client.nodeId !== machine.id) return null;
  return (
    <View style={{ paddingTop: 4, alignItems: "flex-start" }}>
      <Label>Design system</Label>
      {mayReview(level)
        // Another chat, folder or desktop begins anew: nothing of the last one can stand under its name, and a late answer finds nobody.
        ? <Way key={[machine.id, project.id, chat, folder].join("\n")} {...p} />
        : <Note>{`This phone's access on ${machine.name} is "${level}". Seeing a project's design system needs "admin", which is given on ${machine.name}.`}</Note>}
    </View>
  );
}

function Way({ client, machine, project, chat, folder }: DesignSystemProps) {
  const desktop = machine.name, online = machine.state === "online", place: Place = { chatId: chat, project: project.id, folder };
  const [open, setOpen] = useState(false), [got, setGot] = useState<SystemResult<Sheet> | null>(null), [review, setReview] = useState<UnlinkReview | null>(null);
  const [said, setSaid] = useState<{ tone: "quiet" | "bad" | "care"; text: string } | null>(null), { busy, run } = useAct();

  const read = () => { setSaid(null); setReview(null); setGot(null); run(() => client.read(place), setGot); };
  const failed = (p: SystemProblem) => {
    setSaid({ tone: p.kind === "uncertain" || p.kind === "changed" ? "care" : "bad", text: sayProblem(p, desktop) });
    // What was on screen may no longer be so: nothing goes on from it.
    setGot(p.kind === "changed" && p.now ? { ok: true, value: p.now } : null);
  };
  const unlink = (r: UnlinkReview) => run<SystemResult<Unlinked>>(() => client.unlink(r, { confirmed: true }), (end) => {
    setReview(null);
    if (!end.ok) return failed(end.problem);
    const { seen, sheet } = end.value;
    setSaid(seen ? { tone: "quiet", text: `${r.link.name} is off the list on ${desktop}.` }
      : { tone: "care", text: `${desktop} said it removed ${r.link.name}, but ${sheet ? "still lists it. Somebody may have linked it again" : "its list couldn't be read to check"}.` });
    setGot(sheet ? { ok: true, value: sheet } : null);
  });
  // Android's Back and the close button leave the review first. While it is being sent they wait for the answer.
  const back = () => { if (!review) setOpen(false); else if (!busy) setReview(null); };

  return (
    <>
      <Button label="Look at the design system" disabled={!online} onPress={() => { setOpen(true); if (!busy) read(); }} />
      {!online && <Note>{`${desktop} isn't connected.`}</Note>}
      <Page open={open} title="Design system" on={`${project.name}, on ${desktop}`} onClose={back}>
        {!online && <Note say tone="care">{`${desktop} isn't connected now. What is below may be out of date.`}</Note>}
        {said && <Note say tone={said.tone}>{said.text}</Note>}
        {review && <Ask review={review} desktop={desktop} busy={busy} online={online} onNo={() => setReview(null)} onYes={() => unlink(review)} />}
        {got?.ok ? (
          // Kept under the review, so "Keep it" comes back to the same place.
          <View style={review ? { display: "none" } : undefined}>
            <Review sheet={got.value} desktop={desktop} busy={busy || !online} onAgain={read}
              onUnlink={(l) => { setSaid(null); const r = client.review(got.value, l.id); if (r) setReview(r); else read(); }} />
          </View>
        ) : (
          <View style={{ gap: 8, paddingTop: 12, alignItems: "flex-start" }}>
            {busy && !review && <Note say>{`${desktop} is looking through the project…`}</Note>}
            {got && !said && <Note say tone="bad">{sayProblem(got.problem, desktop)}</Note>}
            {!busy && <Button label="Look at it now" disabled={!online} onPress={read} />}
          </View>
        )}
      </Page>
    </>
  );
}

/** The whole page while it is up, so a yes is only given to what is on screen. */
function Ask({ review: { sheet, link }, desktop, busy, online, onNo, onYes }: { review: UnlinkReview; desktop: string; busy: boolean; online: boolean; onNo: () => void; onYes: () => void }) {
  const { c } = useLook();
  return (
    <Confirm title={`Unlink ${link.name} on ${desktop}?`} yes={`Unlink on ${desktop}`} no="Keep it" busy={busy || !online} onNo={onNo} onYes={onYes}>
      <Fact label="Linked from"><Source link={link} /></Fact>
      <Fact label="Project"><Txt color={c.txh}>{sheet.place.project}</Txt></Fact>
      <Fact label="This chat's folder"><Path>{sheet.place.folder}</Path></Fact>
      {effects(desktop).map((x) => <Note key={x} tone="care">{x}</Note>)}
    </Confirm>
  );
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  const { c } = useLook();
  return <View style={{ gap: 2 }}><Txt size={13} color={c.txd}>{label}</Txt>{children}</View>;
}
function Source({ link }: { link: LinkRow }) {
  return <><Path>{link.source}</Path>{link.partly && <Note>Not shown whole: a sign-in, a query or odd characters are left out.</Note>}</>;
}

function Row({ first, title, tag, path, sub, children }: { first: boolean; title: string; tag?: string; path?: string; sub?: string; children?: ReactNode }) {
  const { c } = useLook();
  return (
    <View style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line, alignItems: "flex-start" }}>
      {!!tag && <Txt size={13} color={c.info}>{tag}</Txt>}
      <Txt w="500" color={c.txh}>{title}</Txt>
      {!!path && path !== title && <Path>{path}</Path>}
      {!!sub && <Txt size={13} lead={1.4} color={c.txm}>{sub}</Txt>}
      {children}
    </View>
  );
}

function Review({ sheet, desktop, busy, onAgain, onUnlink }: { sheet: Sheet; desktop: string; busy: boolean; onAgain: () => void; onUnlink: (l: LinkRow) => void }) {
  const f = sheet.found, { c } = useLook();
  return (
    <View>
      <View style={{ paddingTop: 12 }}>
        <Note>{scope(desktop)}</Note>
        <Note>{PROMPTS}</Note>
        <View style={{ paddingTop: 6, alignItems: "flex-start" }}><Button label="Look again" disabled={busy} onPress={onAgain} /></View>
      </View>

      <Label>What it has</Label>
      {none(f) ? <Note>{`This project doesn't have a design system yet, so agents work from its CSS${f.totals.tokens ? "" : ", and there is little of it to go on"}.`}</Note> : (
        <Group label="What it has">
          {f.systems.map((s, i) => <Row key={`${s.kind}${s.path}${i}`} first={!i} tag={KIND[s.kind]} title={s.name} path={s.path} sub={toAgents(s, f)} />)}
          {f.links.map((l, i) => (
            <Row key={l.id} first={!i && !f.systems.length} tag="Linked, not in this project" title={l.name} sub={linkToAgents(l, desktop)}>
              <Source link={l} />
              {onlyThere(l, desktop) ? <Note>{onlyThere(l, desktop)!}</Note> : (
                <Tap label={`Unlink ${l.name}, from ${l.source}`} hint="Shows what changes first" disabled={busy} onPress={() => onUnlink(l)} style={{ minHeight: 48, justifyContent: "center", paddingRight: 16 }}>
                  <Txt w="600" color={busy ? c.txd : c.acc}>Unlink…</Txt>
                </Tap>
              )}
            </Row>
          ))}
        </Group>
      )}
      {!!f.left && <Note tone="care">{`${f.left} more ${f.left === 1 ? "isn't" : "aren't"} shown: too many, or not readable here. ${desktop} shows them.`}</Note>}

      <Language f={f} />
      <Files f={f} />

      <Label>Done on the desktop</Label>
      <Note>{`On ${desktop}, open ${DESKTOP_PAGE}.`}</Note>
      <Group label="Done on the desktop">{AT_DESKTOP.map(([what, why], i) => <Row key={what} first={!i} title={what} sub={why} />)}</Group>
      <View style={{ paddingTop: 10 }}><Note>{NOT_THIS}</Note></View>
    </View>
  );
}

function Language({ f }: { f: Found }) {
  const { c } = useLook(), g = f.guess;
  const facts = [["Should feel", f.feel.join(", ")], ["Avoid", f.avoid.join(", ")], ["Type", g.font ?? ""], ["Corners", g.radius ? `${g.radius} px` : ""],
    ["Accent", g.accent ?? ""], ["Background", g.ground ?? ""], ["Text", g.ink ?? ""]].filter(([, v]) => v);
  if (!facts.length && !f.colors.length) return null;
  return (
    <>
      <Label>Design language</Label>
      {facts.map(([k, v]) => <View key={k} style={{ paddingBottom: 8 }}><Fact label={k!}><Txt color={c.txh}>{v}</Txt></Fact></View>)}
      {(!!g.accent || !!g.ground || !!g.ink || !!g.font || !!g.radius) && <Note>Type, corners and these three colours are guessed from names in the CSS.</Note>}
      {!!f.colors.length && (
        <View accessibilityLabel="Colours in the CSS" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 6 }}>
          {f.colors.map((x, i) => (
            <View key={`${x.name}${i}`} accessible accessibilityLabel={`${x.name}, ${x.value}`} style={{ flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" }}>
              <View style={{ width: 24, height: 24, borderRadius: 4, borderWidth: 1, borderColor: c.line2, backgroundColor: x.value }} />
              <View style={{ flexShrink: 1 }}><Txt size={13} color={c.txh}>{x.name}</Txt><Txt mono size={12} color={c.txd}>{x.value}</Txt></View>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

/** Rows drawn of a long list at once: the filter finds the rest. */
const SHOWN = 60;
function Files({ f }: { f: Found }) {
  const [on, setOn] = useState<"css" | "components" | null>(null), [q, setQ] = useState("");
  const { css, components, tokens } = f.totals, want = q.trim().toLowerCase();
  const hits = f.components.filter((x) => !want || x.name.toLowerCase().includes(want));
  const flip = (k: "css" | "components") => { setOn(on === k ? null : k); setQ(""); };
  return (
    <>
      <Label>In the code</Label>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Toggle on={on === "css"} label={`${css} CSS ${css === 1 ? "file" : "files"}, ${tokens} ${tokens === 1 ? "variable" : "variables"}`} disabled={!css} onPress={() => flip("css")} />
        <Toggle on={on === "components"} label={`${components} ${components === 1 ? "component" : "components"}`} disabled={!components} onPress={() => flip("components")} />
      </View>
      {on === "css" && <Listed rows={f.css.map((x) => ({ title: x.path, sub: x.vars ? `${x.vars} ${x.vars === 1 ? "variable" : "variables"}` : `${x.lines} lines` }))} of={css} />}
      {on === "components" && (
        <>
          {f.components.length > 12 && <Field code label="Find a component" value={q} onChange={setQ} />}
          {hits.length ? <Listed rows={hits.slice(0, SHOWN).map((x) => ({ title: x.name, path: x.path }))} of={want ? hits.length : components} /> : <Note say>None of the listed ones has that in its name.</Note>}
          {!!want && components > f.components.length && <Note>{`Only the first ${f.components.length} of ${components} are searched here.`}</Note>}
        </>
      )}
    </>
  );
}
function Toggle({ on, label, disabled, onPress }: { on: boolean; label: string; disabled: boolean; onPress: () => void }) {
  const { c, theme } = useLook();
  return (
    <Tap label={label} state={{ expanded: on }} disabled={disabled} onPress={onPress}
      style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m }}>
      <Txt w="600" color={disabled ? c.txd : c.txb}>{label}</Txt>
    </Tap>
  );
}
function Listed({ rows, of }: { rows: { title: string; path?: string; sub?: string }[]; of: number }) {
  return (
    <View style={{ paddingTop: 10 }}>
      <Group>{rows.map((r, i) => <Row key={`${r.title}${i}`} first={!i} {...r} />)}</Group>
      {of > rows.length && <Note>{`${of - rows.length} more ${of - rows.length === 1 ? "isn't" : "aren't"} listed.`}</Note>}
    </View>
  );
}
