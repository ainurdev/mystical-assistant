/* The Files tab beside a chat: the files of the exact folder this chat works in.

   The folder is the one the desktop named for the chat. It is looked up among the project's
   checkouts, pinned with its branch, and every answer is held to it (shared/files/client.ts).
   When it isn't there any more, the list goes and the reason stands in its place. The panel never
   goes on in the main checkout by itself. */
import { useRef, useState, type ReactNode } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HITS_MAX, misfit, placeName, sayFilesProblem, type Edits, type FilesClient, type FilesProblem, type FileTarget, type Folder, type Hit, type OpenPlace, type Place } from "../../../shared/files/index.ts";
import { Icon, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";
import { editHere, FilePage } from "./FilePage";
import { Glyph, Note, Page, SearchField, Segments, Trouble, useHeard, useRead } from "./parts";

export interface FilesDetailProps {
  /** One for each desktop, kept. */
  client: FilesClient;
  /** One for the app, kept: unsaved words live in it. */
  edits: Edits;
  machine: Machine; project: Project;
  /** The folder of the chat this opened from, as the desktop said it (`cwd`). Null: not known. */
  folder: string | null;
  /** One exact file to show at once, such as the one the Git panel's `onOpenFile` names. It may be in another checkout than `folder`. */
  openFile?: FileTarget | null;
  /** That file was closed, with ✕ or Back. Set `openFile` to null, and go back to the tab it was asked in. */
  onFileClosed?: (target: FileTarget) => void;
}

export function FilesDetail(p: FilesDetailProps) {
  // Another desktop, project or folder is another panel: nothing of the last one is carried over.
  return <Panel key={JSON.stringify([p.machine.id, p.project.id, p.folder])} {...p} />;
}

/** By what it names, so that the same target in a new object neither reads again nor opens again. */
const keyOf = ({ place: p, path, line }: FileTarget): string => JSON.stringify([p.nodeId, p.project, p.path, p.branch, p.main, path, line ?? null]);

/** The file another tab asked for, or why it isn't shown. It never becomes another file. */
function Asked({ client, edits, machine, project, target, onClose }: Pick<FilesDetailProps, "client" | "edits" | "machine" | "project"> & { target: FileTarget; onClose: () => void }) {
  const { place, path } = target, wrong = misfit(target, machine.id, project.id) ?? misfit(target, client.nodeId, project.id);
  if (!wrong) return <FilePage client={client} edits={edits} desktop={machine.name} projectName={project.name} place={place} path={path} line={target.line} asked onClose={onClose} />;
  return (
    <Page title="This file isn't opened" where={`${machine.name} / ${project.name}`} onClose={onClose}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}><Txt mono size={12.5} selectable>{path}</Txt><Note say tone="bad">{sayFilesProblem(wrong, machine.name)}</Note></View>
    </Page>
  );
}

function Panel({ client, edits, machine, project, folder, openFile, onFileClosed }: FilesDetailProps) {
  const { c } = useLook(), inset = useSafeAreaInsets(), desktop = machine.name;
  const [gone, setGone] = useState<FilesProblem | null>(null), [file, setFile] = useState<{ place: Place; path: string; line?: number } | null>(null);
  const got = useRead<OpenPlace>(async () => (client.nodeId !== machine.id ? { ok: false, problem: { kind: "invalid", message: "These files are another desktop's." } }
    : folder === null ? { ok: false, problem: { kind: "invalid", message: `${desktop} hasn't said which folder this chat works in, so there is nothing to show.` } } : client.open(project.id, folder)));
  useHeard(edits);
  const wanted = openFile ? keyOf(openFile) : null, [closed, setClosed] = useState<string | null>(null);
  if (wanted === null && closed !== null) setClosed(null);       // the next one may be the same file again
  const here = gone ? null : got.value, problem = gone ?? got.problem;
  const unsaved = edits.unsaved(machine.id, project.id);
  const again = () => { setGone(null); got.reload(); };
  const pad = { width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16 } as const;
  const top = (
    <View style={{ paddingTop: 14, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt w="700" color={c.txb} accessibilityRole="header">{here ? `${here.place.main ? "Main checkout" : "Worktree"}, on ${here.place.branch ?? "no branch"}` : "Files"}</Txt>
          {folder !== null && <Txt mono size={12.5} lead={1.45} color={c.txm} selectable>{folder}</Txt>}
        </View>
        {here && <Tap label="Read the files again" disabled={got.loading} onPress={again} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}><Glyph name="again" size={20} color={got.loading ? c.txl : c.txm} /></Tap>}
      </View>
      {unsaved.length > 0 && (
        <View style={{ borderWidth: 1, borderColor: c.warn, borderRadius: 8, overflow: "hidden" }}>
          <Txt size={13} w="600" color={c.warn} accessibilityRole="header" style={{ paddingHorizontal: 12, paddingTop: 10 }}>Not saved yet</Txt>
          {unsaved.map((e) => (
            <Row key={e.key} name={e.path} sub={editHere(e, here?.place ?? null) ? "In this checkout" : `In another checkout: ${placeName(e.place)}`} icon="file" onPress={() => setFile({ place: e.place, path: e.path })} />
          ))}
        </View>
      )}
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      {here ? <Browser key={String(got.at)} client={client} open={here} desktop={desktop} head={top} pad={pad} bottom={inset.bottom + 24} onGone={setGone} onFile={(path, line) => setFile({ place: here.place, path, line })} />
        : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ ...pad, paddingBottom: inset.bottom + 24 }}>
            {top}
            {problem && !got.loading ? <Trouble problem={problem} desktop={desktop} onRetry={again} /> : <Note>{`Asking ${desktop}…`}</Note>}
          </ScrollView>
        )}
      {openFile && wanted !== closed ? <Asked key={wanted} client={client} edits={edits} machine={machine} project={project} target={openFile} onClose={() => { setClosed(wanted); onFileClosed?.(openFile); }} />
        : file && <FilePage key={JSON.stringify([file.place.path, file.place.branch, file.path])} client={client} edits={edits} desktop={desktop} projectName={project.name} {...file} onClose={() => setFile(null)} />}
    </View>
  );
}

function Row({ name, sub, icon, depth = 0, open, dim, onPress }: { name: string; sub?: string; icon: "file" | "folder"; depth?: number; open?: boolean; dim?: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={[name, sub, icon === "folder" && "folder", dim && "ignored by git"].filter(Boolean).join(", ")} state={open === undefined ? undefined : { expanded: open }} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 6, paddingRight: 8, paddingLeft: 8 + Math.min(depth, 6) * 14 }}>
      <View style={{ width: 16 }}>{open !== undefined && <Icon name={open ? "chevron-down" : "chevron-right"} size={16} />}</View>
      <Glyph name={icon} color={dim ? c.txl : c.txm} />
      <View style={{ flex: 1, gap: 1 }}><Txt mono size={14} color={dim ? c.txd : c.txh}>{name}</Txt>{!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}</View>
    </Tap>
  );
}

type Item = { k: "folder" | "file"; path: string; name: string; sub?: string; depth: number; open?: boolean } | { k: "hit"; hit: Hit } | { k: "note"; text: string; bad?: boolean };
const NAMES_MAX = 200;

function Browser({ client, open, desktop, head, pad, bottom, onGone, onFile }: { client: FilesClient; open: OpenPlace; desktop: string; head: ReactNode; pad: object; bottom: number; onGone: (p: FilesProblem) => void; onFile: (path: string, line?: number) => void }) {
  const { place } = open;
  const [levels, setLevels] = useState<Record<string, Folder | "reading" | "failed">>({ "": open.top }), [shown, setShown] = useState<readonly string[]>([]);
  const [by, setBy] = useState<"names" | "text">("names"), [words, setWords] = useState("");
  const [names, setNames] = useState<string[] | "reading" | null>(null), [found, setFound] = useState<{ words: string; hits: Hit[]; more: boolean } | "reading" | null>(null), [said, setSaid] = useState<string | null>(null);
  const turn = useRef(0);
  /** True when the place is gone, and the whole panel with it. */
  const lost = (p: FilesProblem) => { if (p.kind === "moved" || p.kind === "access" || p.kind === "refused" || p.kind === "wrong_machine") { onGone(p); return true; } return false; };

  const toggle = (path: string) => {
    if (shown.includes(path)) return setShown(shown.filter((x) => x !== path));
    setShown([...shown, path]);
    if (typeof levels[path] === "object" || levels[path] === "reading") return;
    setLevels((l) => ({ ...l, [path]: "reading" }));
    void client.folder(place, path).then((r) => { if (r.ok || !lost(r.problem)) setLevels((l) => ({ ...l, [path]: r.ok ? r.value : "failed" })); });
  };
  const type = (s: string) => {
    setWords(s); setSaid(null);
    if (by === "text") { turn.current++; setFound(null); return; }
    if (!s.trim() || names) return;
    setNames("reading");
    void client.names(place).then((r) => { if (r.ok) setNames(r.value); else if (!lost(r.problem)) { setNames(null); setSaid(`${desktop} couldn't list the files just now.`); } });
  };
  const look = () => {
    if (by !== "text" || !words.trim()) return;
    const mine = ++turn.current;
    setFound("reading"); setSaid(null);
    void client.search(place, words).then((r) => {
      if (mine !== turn.current) return;
      if (r.ok) return setFound({ words: words.trim(), ...r.value });
      setFound(null);
      if (!lost(r.problem)) setSaid(r.problem.kind === "invalid" ? r.problem.message : `${desktop} couldn't search just now.`);
    });
  };

  const items: Item[] = [], q = words.trim().toLowerCase(), note = (text: string, bad?: boolean) => items.push({ k: "note", text, bad });
  const ignored = (p: string) => open.ignored.some((x) => (x.endsWith("/") ? `${p}/`.startsWith(x) : p === x));
  const walk = (path: string, depth: number) => {
    const l = levels[path];
    if (l === undefined || l === "reading") return note("Reading…");
    if (l === "failed") return note(`${desktop} couldn't read this folder. Close it and open it again.`, true);
    if (!l.folders.length && !l.files.length) return note(path ? "Nothing in this folder" : "This checkout has no files");
    const under = (n: string) => (path ? `${path}/${n}` : n);
    for (const n of l.folders) { const p = under(n), on = shown.includes(p); items.push({ k: "folder", path: p, name: n, depth, open: on }); if (on) walk(p, depth + 1); }
    for (const n of l.files) items.push({ k: "file", path: under(n), name: n, depth });
  };
  if (said) note(said, true);
  else if (!q) walk("", 0);
  else if (by === "names") {
    if (!Array.isArray(names)) note("Reading…");
    else {
      const all = names.filter((p) => p.toLowerCase().includes(q));
      // A match in the file's own name before one in its folders'.
      const own = (p: string) => (p.slice(p.lastIndexOf("/") + 1).toLowerCase().includes(q) ? 0 : 1);
      for (const p of all.sort((a, b) => own(a) - own(b)).slice(0, NAMES_MAX)) { const cut = p.lastIndexOf("/"); items.push({ k: "file", path: p, name: p.slice(cut + 1), sub: cut < 0 ? undefined : p.slice(0, cut), depth: 0 }); }
      note(!all.length ? "No file has that in its name. Files git ignores aren't searched." : all.length > NAMES_MAX ? `The first ${NAMES_MAX} of ${all.length}. Type more to narrow it down.` : `${all.length} found`);
    }
  } else if (found === "reading") note(`Searching on ${desktop}…`);
  else if (!found) note("Press search on the keyboard to look inside the files.");
  else {
    for (const hit of found.hits) items.push({ k: "hit", hit });
    note(!found.hits.length ? "Nothing found. Files git ignores aren't searched." : found.more ? `The first ${HITS_MAX}. There may be more.` : `${found.hits.length} found, at most 20 in one file`);
  }

  return (
    <FlatList data={items} keyExtractor={(x, i) => (x.k === "note" ? `n${i}` : x.k === "hit" ? `h${x.hit.path}:${x.hit.line}` : `${x.k}${x.path}`)}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets style={{ flex: 1 }} contentContainerStyle={{ ...pad, paddingBottom: bottom }}
      ListHeaderComponent={
        <View style={{ gap: 8, paddingBottom: 8 }}>
          {head}
          <SearchField label={by === "names" ? "Find a file by name" : "Search in the files"} hint={by === "names" ? "Find a file by name" : "Search in the files"} value={words} onChange={type} onSubmit={look} />
          <Segments label="Where to search" on={by} of={[["names", "File names"], ["text", "Text in files"]]} onPick={(k) => { setBy(k); setWords(""); setFound(null); setSaid(null); turn.current++; }} />
        </View>
      }
      ListFooterComponent={<Note>{open.saves ? `Files stay on ${desktop}. The phone changes one only when you save it.` : `Files stay on ${desktop}. The phone only shows them.`}</Note>}
      renderItem={({ item: x }) => (x.k === "note" ? <Note say={x.bad} tone={x.bad ? "bad" : "quiet"}>{x.text}</Note>
        : x.k === "hit" ? <Row icon="file" name={`${x.hit.path}:${x.hit.line}`} sub={x.hit.text} onPress={() => onFile(x.hit.path, x.hit.line)} />
          : <Row icon={x.k} name={x.name} sub={x.sub} depth={x.depth} open={x.open} dim={ignored(x.path)} onPress={() => (x.k === "folder" ? toggle(x.path) : onFile(x.path))} />)} />
  );
}
