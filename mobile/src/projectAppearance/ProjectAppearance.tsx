/* A project's name, icon and colour, changed on the desktop that has it.

   What is edited is what the desktop said when this page opened, for one desktop and one project
   key. Each save is one thing: read what will change and where, say yes, and it is sent once. The
   editor reads the project again before it sends and stops when anything moved, and then this page
   shows how it is now. */
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { badName, effects, mayChange, nameOn, sayEditProblem, sayNoPicture, SCOPE, type AppearanceEditor, type EditProblem, type EditResult, type Mark, type MarkWish, type Plate, type RepoPicture, type Review, type Saved, type Sheet } from "../../../shared/projectAppearance/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Confirm, Field, Note, Page, Path, useAct } from "../projects/parts";
import { Button, Group, Label, PickRow, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";
import { PROJECT_ICONS } from "./icons";
import { Glyph, inkOf, MarkTile, useBook, useOf, usePicture } from "./ProjectMark";

/** The dashboard's swatches, in its order: six inks of the theme, then six fixed ones. */
const COLORS: readonly (readonly [string, string])[] = [
  ["var(--acc)", "Theme accent"], ["var(--purple)", "Theme purple"], ["var(--ok)", "Theme green"], ["var(--info)", "Theme blue"], ["var(--warn)", "Theme amber"], ["var(--err)", "Theme red"],
  ["#ff7ad9", "Pink"], ["#ffab6b", "Orange"], ["#c8ef6a", "Lime"], ["#7fd8ff", "Sky blue"], ["#ff8ba7", "Rose"], ["#b8c9d4", "Grey blue"],
];
const PLATES: readonly (readonly [Plate | undefined, string, string?])[] = [
  [undefined, "Automatic", "Desktops add one where the logo would vanish. This phone draws none."], ["none", "None"], ["light", "Light"], ["dark", "Dark"],
];

export interface ProjectAppearanceProps {
  editor: AppearanceEditor; machine: Machine; project: Project; level: Level;
  /** After a change was, or may have been, made: read the lists again. */
  onChanged: () => void;
}

/** For the Project tab: the way in, or why there is none. */
export function ProjectAppearance(p: ProjectAppearanceProps) {
  return <Entry key={`${p.machine.id}\n${p.project.id}`} {...p} />;
}

function Entry({ editor, machine, project, level, onChanged }: ProjectAppearanceProps) {
  const book = useBook(), now = useOf(book, (b) => b.level(machine.id)) ?? level;
  const [open, setOpen] = useState(false), [visit, setVisit] = useState(0), { busy, run } = useAct();
  const [got, setGot] = useState<EditResult<Sheet> | null>(null), [review, setReview] = useState<Review | null>(null);
  const [said, setSaid] = useState<{ tone: "quiet" | "bad" | "care"; text: string } | null>(null);
  const desktop = machine.name, allowed = mayChange(now);

  const show = (r: EditResult<Sheet>) => { setGot(r); setReview(null); setVisit((n) => n + 1); };
  const read = () => { setSaid(null); run(() => editor.read(machine.id, project.id), show); };
  const failed = (p: EditProblem) => {
    setReview(null);
    setSaid({ tone: p.kind === "uncertain" || p.kind === "changed" ? "care" : "bad", text: sayEditProblem(p, desktop) });
    // What is on screen no longer says how it is there: nothing goes on from it.
    if (p.kind === "changed" && p.now) show({ ok: true, value: p.now }); else setGot(null);
    if (p.kind === "uncertain" || p.kind === "changed") onChanged();
  };
  const save = (r: Review) => run<EditResult<Saved>>(() => editor.confirm(r, { confirmed: true }), (end) => {
    if (!end.ok) return failed(end.problem);
    const { seen, sheet } = end.value;
    setSaid(seen ? { tone: "quiet", text: `Saved on ${desktop}.` } : { tone: "care", text: `${desktop} said it saved this, but ${sheet ? "its list shows something else. Here is what it shows" : "its list couldn't be read to check"}.` });
    show(sheet ? { ok: true, value: sheet } : { ok: false, problem: { kind: "desktop", message: "" } });
    onChanged();
  });
  // Android's Back and the close button leave the review first.
  const back = () => { if (review && !busy) setReview(null); else setOpen(false); };

  if (!allowed) return <Note>{`Its name, icon and colour are changed on ${desktop} itself, under Settings, Projects. This phone's access there is "${now}", and that takes "admin".`}</Note>;
  return (
    <View style={{ paddingTop: 12, alignItems: "flex-start" }}>
      <Button label="Name, icon and colour" disabled={machine.state !== "online"} onPress={() => { setOpen(true); if (!busy) { setGot(null); setReview(null); read(); } }} />
      <Page open={open} title="Name, icon and colour" on={`On ${desktop}`} onClose={back}>
        {said && <Note say tone={said.tone}>{said.text}</Note>}
        {review && <Ask review={review} desktop={desktop} busy={busy} onNo={() => setReview(null)} onYes={() => save(review)} />}
        {got?.ok ? (
          // Kept under the review, so "Go back" finds what was filled in.
          <View style={review ? { display: "none" } : undefined}>
            <Form key={visit} sheet={got.value} desktop={desktop} editor={editor} busy={busy} onReview={(r) => { setSaid(null); setReview(r); }} />
          </View>
        ) : (
          <View style={{ gap: 8, paddingTop: 12, alignItems: "flex-start" }}>
            {busy && <Note>{`Asking ${desktop}…`}</Note>}
            {got && !got.ok && !said && <Note say tone="bad">{sayEditProblem(got.problem, desktop)}</Note>}
            {!busy && <Button label="Look at it now" onPress={read} />}
          </View>
        )}
      </Page>
    </View>
  );
}

/** The whole page while it is up, so a yes is only given to what is on screen. */
function Ask({ review, desktop, busy, onNo, onYes }: { review: Review; desktop: string; busy: boolean; onNo: () => void; onYes: () => void }) {
  const name = review.change.what === "name", { c } = useLook();
  return (
    <Confirm title={name ? `Rename it on ${desktop}?` : `Change how it looks on ${desktop}?`} yes={`Save on ${desktop}`} no="Go back" busy={busy} onNo={onNo} onYes={onYes}>
      <Fact label="Project"><Path>{review.sheet.path}</Path></Fact>
      <Fact label="Now"><Txt color={c.txh}>{review.from}</Txt></Fact>
      <Fact label="After"><Txt w="600" color={c.txb}>{review.to}</Txt></Fact>
      {effects(review, desktop).map((x) => <Note key={x} tone="care">{x}</Note>)}
      <Note>{SCOPE(desktop)}</Note>
    </Confirm>
  );
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  const { c } = useLook();
  return <View style={{ gap: 2 }}><Txt size={13} color={c.txd}>{label}</Txt>{children}</View>;
}

function Form({ sheet, desktop, editor, busy, onReview }: { sheet: Sheet; desktop: string; editor: AppearanceEditor; busy: boolean; onReview: (r: Review) => void }) {
  const { c, theme } = useLook(), book = useBook(), cur = sheet.mark, shown = { id: sheet.key, name: nameOn(sheet) };
  const [name, setName] = useState(sheet.given ?? ""), [kind, setKind] = useState<Mark["kind"]>(cur?.kind ?? "letters");
  const [icon, setIcon] = useState(cur?.icon ?? ""), [color, setColor] = useState(cur?.color), [hex, setHex] = useState(cur?.color?.startsWith("#") ? cur.color : "");
  const [plate, setPlate] = useState(cur?.plate), [pick, setPick] = useState<RepoPicture | null>(null), [no, setNo] = useState<{ at: "name" | "mark"; text: string } | null>(null);
  const [files, setFiles] = useState<EditResult<RepoPicture[]> | null>(null), look = useAct();

  const logo = pick ?? (cur?.kind === "logo" ? { logo: cur.logo, path: cur.repo } : null);
  const draft: Mark = { kind, ...(color ? { color } : {}), ...(kind === "icon" && icon ? { icon } : {}), ...(kind === "logo" && logo ? { logo: logo.logo, plate } : {}) };
  const pic = usePicture(book, sheet.nodeId, kind === "logo" ? logo?.logo : undefined);
  const wish: MarkWish = kind === "icon" ? { kind, icon, color } : kind === "logo" ? { kind, repo: pick?.path, color, plate } : { kind, color };
  const review = (at: "name" | "mark", r: Review | string | null) => {
    if (r && typeof r === "object") { setNo(null); onReview(r); } else setNo({ at, text: r ?? "That is how it is now." });
  };
  const typed = hex.trim(), badHex = !!typed && !/^#[0-9a-f]{6}$/i.test(typed), nameNo = name.trim() ? badName(name) : null;
  const paint = (v: string | undefined) => { setColor(v); setHex(v?.startsWith("#") ? v : ""); };

  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingTop: 16 }}>
        <MarkTile machine={sheet.nodeId} project={shown} mark={draft} size={56} />
        <View style={{ flex: 1, gap: 3 }}>
          <Txt size={18} w="700" color={c.txb}>{name.trim() || sheet.folder}</Txt>
          <Path>{sheet.path}</Path>
        </View>
      </View>

      <Label>Name</Label>
      <Field label={`Shown in place of the folder's name, ${sheet.folder}`} value={name} hint={sheet.folder} onChange={(v) => { setName(v); setNo(null); }} disabled={busy} />
      {(nameNo || no?.at === "name") && <Note say tone="care">{nameNo ?? no!.text}</Note>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 10 }}>
        <Button label="Review the name" disabled={busy || !!nameNo || !name.trim() || !sheet.can.name} onPress={() => review("name", editor.review(sheet, { what: "name", name }))} />
        {sheet.given !== null && <Button label="Use the folder's name" disabled={busy} onPress={() => review("name", editor.review(sheet, { what: "name", name: null }))} />}
      </View>

      {!sheet.can.mark ? <Note>{`${desktop} runs an older Mystical that stores no icons or colours.`}</Note>
        : cur?.odd ? <Note tone="care">{`${desktop} stores something about this project's look that this app doesn't know. Change it there, so nothing of it is lost.`}</Note> : (
          <>
            <Label>Icon</Label>
            <Group radio label="Icon">
              <PickRow first label="Letters" sub="Two letters of its name" on={kind === "letters"} disabled={busy} onPress={() => setKind("letters")} />
              <PickRow label="An icon" sub={icon ? icon.replace(/-/g, " ") : undefined} on={kind === "icon"} disabled={busy} onPress={() => setKind("icon")} />
              <PickRow label="A picture" sub={logo ? logo.path ?? `Stored on ${desktop}` : "From the project's repository"} on={kind === "logo"} disabled={busy} onPress={() => setKind("logo")} />
            </Group>

            {kind === "icon" && (
              <View accessibilityRole="radiogroup" accessibilityLabel="Icons" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, paddingTop: 10 }}>
                {Object.keys(PROJECT_ICONS).map((n) => (
                  <Tap key={n} role="radio" label={n.replace(/-/g, " ")} state={{ checked: icon === n }} disabled={busy} onPress={() => setIcon(n)}
                    style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m, borderWidth: icon === n ? 2 : 1, borderColor: icon === n ? c.acc : c.line }}>
                    <Glyph name={n} size={22} color={icon === n ? c.acc : c.txm} />
                  </Tap>
                ))}
              </View>
            )}
            {kind === "icon" && !!icon && !Object.hasOwn(PROJECT_ICONS, icon) && <Note>{`This phone can't draw "${icon}", so it shows letters. Desktops show it.`}</Note>}

            {kind === "logo" && (
              <View style={{ gap: 8, paddingTop: 10, alignItems: "flex-start" }}>
                {logo && !logo.logo && <Note tone="care">The repository doesn't have this file any more.</Note>}
                {pic?.state === "none" && <Note>{sayNoPicture(pic.why, desktop)}</Note>}
                {pic?.state === "none" && pic.why === "offline" && <Button label="Load it again" onPress={() => book?.retry(sheet.nodeId)} />}
                {!files?.ok && <Button label={look.busy ? `Asking ${desktop}…` : "Choose from the repository"} disabled={busy || look.busy} onPress={() => look.run(() => editor.pictures(sheet), setFiles)} />}
                {files && !files.ok && <Note say tone="bad">{sayEditProblem(files.problem, desktop)}</Note>}
                {files?.ok && !files.value.length && <Note>The repository tracks no picture named for an icon, a logo or a brand.</Note>}
                {files?.ok && files.value.length > 0 && (
                  <View style={{ alignSelf: "stretch" }}>
                    <Group radio label="Pictures in the repository">
                      {files.value.map((f, i) => <PickRow key={f.path} first={!i} label={f.path} on={(pick?.path ?? cur?.repo) === f.path} disabled={busy} onPress={() => setPick(f)} />)}
                    </Group>
                  </View>
                )}
                <Note>{`To use a picture from anywhere else, add it on ${desktop} itself, under Settings, Projects.`}</Note>
                <Label>Behind the picture</Label>
                <View style={{ alignSelf: "stretch" }}>
                  <Group radio label="Behind the picture">
                    {PLATES.map(([v, l, sub], i) => <PickRow key={l} first={!i} label={l} sub={sub} on={plate === v} disabled={busy} onPress={() => setPlate(v)} />)}
                  </Group>
                </View>
              </View>
            )}

            <Label>Colour</Label>
            <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {([[undefined, "The usual colour for its folder"], ...COLORS] as const).map(([v, l]) => {
                const on = (color?.toLowerCase() ?? undefined) === v;
                return (
                  <Tap key={l} role="radio" label={l} state={{ checked: on }} disabled={busy} onPress={() => paint(v)}
                    style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: 24, borderWidth: 2, borderColor: on ? c.txb : "transparent" }}>
                    {v ? <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: inkOf(v, c) ?? c.panel }} />
                      : <MarkTile machine={sheet.nodeId} project={shown} mark={null} size={30} />}
                  </Tap>
                );
              })}
            </View>
            <Field code label="Or a colour of your own" hint="#rrggbb" value={hex} disabled={busy} onChange={(v) => { setHex(v); setNo(null); if (/^#[0-9a-f]{6}$/i.test(v.trim())) setColor(v.trim().toLowerCase()); }} />
            {(badHex || no?.at === "mark") && <Note say tone="care">{badHex ? "A colour is # and six digits or letters a to f." : no!.text}</Note>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>
              <Button primary label="Review icon and colour" disabled={busy || badHex || (kind === "icon" && !icon) || (kind === "logo" && !logo)} onPress={() => review("mark", editor.review(sheet, { what: "mark", mark: wish }))} />
              {!!cur && (cur.kind !== "letters" || !!cur.color) && <Button label="Back to letters and the usual colour" disabled={busy} onPress={() => review("mark", editor.review(sheet, { what: "mark", mark: { kind: "letters" } }))} />}
            </View>
          </>
        )}
    </View>
  );
}
