/** What the screens say. A review says what isn't known as plainly as what is. */
import type { Room, Slot, Source, Why } from "./book.ts";
import { line, type Copy, type CopyTurn, type Coming, type Facts, type Overview, type Person, type Preview, type Received, type Sent, type SentState } from "./wire.ts";

export const n = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
export const KIND = { session: "Chat", picture: "Picture", file: "File" } as const;

export function ago(at: number | null, now: number): string {
  if (at === null) return "at an unknown time";
  const s = now - at;
  if (s < 60) return "just now";
  return s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : n(Math.floor(s / 86400), "day") + " ago";
}
export function size(bytes: number | null): string {
  if (bytes === null) return "size not known";
  return bytes < 1024 ? n(bytes, "byte") : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

const same = (name: string) => name.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
/** As much of an id's end as no other one here has, four characters at least. */
function endOf(id: string, others: Iterable<string>): string {
  const rest = [...others].filter((x) => x !== id);
  for (let k = 4; k < id.length; k++) if (!rest.some((x) => x.endsWith(id.slice(-k)))) return `id ends in ${id.slice(-k)}`;
  return `id is ${id}`;
}
/** The names of a list whose ids differ, each with the end of its id where another has the same name. */
export function apart(all: readonly Person[]): (p: Person) => string {
  const ids = new Map<string, Set<string>>();
  for (const p of all) (ids.get(same(p.name)) ?? ids.set(same(p.name), new Set()).get(same(p.name))!).add(p.id);
  return (p) => {
    const twins = ids.get(same(p.name)) ?? new Set<string>();
    return twins.size > (twins.has(p.id) || !p.id ? 1 : 0) ? `${p.name} (${p.id ? endOf(p.id, twins) : "which one isn't said"})` : p.name;
  };
}
export const peopleOf = (o: Overview | null): Person[] => (o ? [...o.people, ...o.inbox.map((r) => r.from), ...o.sent.map((s) => s.to)] : []);

export function sayFacts(kind: Received["kind"], f: Facts): string {
  if (kind !== "session") return [f.name, size(f.bytes)].filter(Boolean).join(", ");
  const of = f.picturesOf !== null && f.pictures !== null && f.picturesOf > f.pictures ? `${f.pictures} of ${n(f.picturesOf, "picture")}` : f.pictures ? n(f.pictures, "picture") : "";
  return [f.project, f.branch && `branch ${f.branch}`, f.turns !== null && n(f.turns, "turn"), of, f.code && "code"].filter(Boolean).join(", ") || "It says nothing about what is in it";
}

/** The tag on a row: whether it takes another's place. */
export const sayTag = (r: Pick<Received, "relation" | "version">): string | null =>
  (r.relation === "back" ? "Sent back" : r.relation === "update" ? (r.version > 1 ? `Update, version ${r.version}` : "Update") : null);
export function sayRelation(r: Received, desktop: string, /** From nameGot. */ own: GotName["own"] = null): string | null {
  if (!r.relation) return null;
  const fresh = r.newTurns === null ? "" : r.newTurns ? ` It has ${n(r.newTurns, "new turn")}.` : " It has no new turns.";
  if (r.relation === "back") return `Your own chat came back${!r.yours ? "" : !own ? `. You have a chat of it on ${desktop}, whose title isn't shown here` : own.job ? `. You have it on ${desktop}, and this phone calls it “${own.name}”` : `. You have it on ${desktop} as “${own.name}”`}.${fresh}`;
  const over = r.version > 1 ? ` It took the place of ${r.version === 2 ? "the version" : `the ${r.version - 1} versions`} sent before, whose copies are gone from ${desktop}.` : "";
  const since = r.prev ? ` The last one you ${r.prev.state}${r.prev.version ? ` was version ${r.prev.version}` : ""}.` : "";
  return `A newer version of a chat you have.${over}${since}${fresh}${!r.yours ? "" : !own ? " You have a chat of your own in it, whose title isn't shown here." : ` Your own chat in it is ${own.job ? "what this phone calls " : ""}“${own.name}”.`}`;
}

const STATE: Record<SentState, string> = { queued: "Waits for its turn to end", failed: "Not sent", waiting: "Not delivered yet", delivered: "Delivered", opened: "Opened", continued: "Continued", dismissed: "Dismissed" };
export function saySent(s: Sent, now: number): { text: string; tone: "ok" | "warn" | "err" | "plain" } {
  const when = s.stateAt === null || s.state === "waiting" ? "" : ` ${ago(s.stateAt, now)}`, gone = s.removed && s.state !== "dismissed" ? ", then dismissed" : "";
  return { text: STATE[s.state] + when + gone, tone: s.state === "failed" ? "err" : s.state === "queued" || s.state === "waiting" ? "warn" : s.state === "opened" || s.state === "continued" ? "ok" : "plain" };
}
export function saySentMore(s: Sent, desktop: string): string[] {
  if (s.state === "queued") return [
    `${desktop} sends it by itself when the turn that runs has ended. What it sends is the chat as it is then, so everything added until that moment goes too. What is in it now can't be said here.`,
    `Neither this app nor ${desktop} has a button that takes it off the list.`,
  ];
  if (s.state === "failed") return [`${desktop} tried when the turn had ended, and won't try again. It lists this for a day.`, ...(s.error ? [`It said: ${s.error}`] : [])];
  const f = s.facts;
  return [
    ...(s.sends > 1 ? [`The newest of ${n(s.sends, "time")} this chat went to them, as far as the list goes.`] : []),
    ...(f.unfinished ? [`${n(f.unfinished, "turn")} still ran when it went.`] : []),
    ...(f.trimmed ? [f.trimmed === "outputs" ? "It was too big, so what the tools printed was left out." : "It was too big, so the tools' steps were left out."] : []),
    ...(f.code ? ["The code went along, with changes that weren't committed."] : []),
    "Mystical has no way to take back what was sent.",
  ];
}
/** What a sent one is called here. `why`: what the name isn't, null for an ordinary chat or a file under its own name. `facts`: as they may be said. */
export interface SentName { label: string; why: string | null; facts: Facts }
/**
 * Names for what was sent. The title it went under can be the first words of a job's prompt, and no row
 * says whether it is a job's. So only a chat that is an ordinary one in that desktop's list, by its thread and never
 * by a name, keeps that title. A picture goes under its chat's title, so it gets its file's name.
 */
export function nameSent(sent: readonly Sent[], sources: ReadonlyMap<string, Source>, desktop: string): ReadonlyMap<Sent, SentName> {
  const names = new Map(sent.map((s): [Sent, SentName] => {
    if (s.kind !== "session") return [s, nameFile(s, desktop)];
    const from = s.facts.thread ? sources.get(s.facts.thread) : undefined;
    if (from && from.job === null) return [s, { label: s.title, why: null, facts: s.facts }];
    // A branch can be made from the title (team.continue_plan), so it isn't said either.
    const facts = { ...s.facts, branch: null };
    if (from?.job) return [s, { label: from.job, facts, why: `That is what this phone calls the job's chat now. The title it went under can be the first words of the job's prompt, so it isn't shown here. ${desktop} has it.` }];
    return [s, { label: facts.project ? `A chat in ${facts.project}` : "A chat", facts,
      why: `This app can't tell which chat of ${desktop} this is. The title it went under isn't shown, because it can be the first words of a job's prompt. ${desktop} has it.` }];
  }));
  return unalike(names);
}
/** A picture is sent under the title of the chat it is in, so it goes by its file's name, here and there. */
function nameFile(x: Pick<Sent, "kind" | "title" | "facts">, desktop: string): SentName {
  const label = x.facts.name ?? (x.kind === "picture" ? "A picture" : "A file");
  return { label, facts: x.facts, why: label === x.title ? null : `This is ${x.facts.name ? "the file's name" : "all this app can say of it"}. The title it was sent under can be a chat's, and so the first words of a job's prompt, so it isn't shown here. ${desktop} has it.` };
}
/** Safe names that would read alike get the end of the share's id. */
function unalike<S extends { id: string }, N extends SentName>(names: ReadonlyMap<S, N>): ReadonlyMap<S, N> {
  const alike = (label: string) => [...names].flatMap(([s, x]) => (same(x.label) === same(label) ? [s.id] : []));
  return new Map([...names].map(([s, x]) => { const all = x.why === null ? [] : alike(x.label); return [s, all.length > 1 ? { ...x, label: `${x.label} (${endOf(s.id, all)})` } : x]; }));
}
/** `own`: what to call your own chat in it. Null: that isn't sure. */
export interface GotName extends SentName { own: { name: string; job: boolean } | null }
/**
 * Names for what came. A chat of yours that comes back has the title it went under, or one made from it, and so has the
 * chat that CONTINUE HERE makes of it (team.adopt). The thread is the sender's word. So the title is shown again only when
 * the desktop's own record names the very chat that began the thread, by its id, and that is an ordinary one in its list.
 * It can come back as an "update" too, from the second time on. What a teammate began keeps the title they gave it, until
 * you sent your own chat of it on: then nothing here tells whose it was first.
 * shortcut: a second or later update to a chat you continued there keeps its title when nothing says it was yours. It nearly
 * always is a teammate's, but a job's that isn't listed and whose sent row is gone reads the same. The owner chose so.
 */
export function nameGot({ inbox }: Overview, { sources, roots, mine }: Pick<Room, "sources" | "roots" | "mine">, desktop: string): ReadonlyMap<Received, GotName> {
  return unalike(new Map(inbox.map((r): [Received, GotName] => {
    if (r.kind !== "session") return [r, { ...nameFile(r, desktop), own: null }];
    const t = r.facts.thread, from = t ? sources.get(t) : undefined, root = r.own ? roots.get(r.own) : undefined, first = !!t && root === t;
    const own = first && from ? { name: from.job ?? r.yours!, job: from.job !== null } : null;
    const returned = r.relation === "back" || !!from || first || (!!t && mine.has(t)) || (r.yours !== null && root === undefined);
    if (!returned || (own && !own.job)) return [r, { label: r.title, why: null, facts: r.facts, own }];
    // A branch made for a share's code has the title in it (team.continue_plan).
    const facts = { ...r.facts, branch: null };
    return [r, from?.job ? { label: from.job, facts, own, why: `It goes back to the job's chat that this phone calls “${from.job}”. The title it came under can be the first words of the job's prompt, so it isn't shown here. ${desktop} has it.` }
      : { label: facts.project ? `A chat of yours in ${facts.project}` : "A chat of yours", facts, own, why: `This app can't tell whether it began as a job's chat. The title it came under isn't shown, because it can be the first words of a job's prompt. ${desktop} has it.` }];
  })));
}
/** What is on its way has no kind, thread or time in the desktop's answer. It is named once it has arrived and the list is read again. */
export const nameComing = (all: readonly Coming[]): string[] => all.map((c) => (all.length > 1 ? `A share on its way (${endOf(c.id, all.map((x) => x.id))})` : "A share on its way"));
/** Its row has a name and no id. */
export const sayComing = (c: Coming, who: (p: Person) => string): string => `${c.stage === "filing" ? "Being put in place" : "Coming in"}, ${c.pct}%, from ${who({ id: "", name: c.from })}`;

/** Before every press that asks for the list: on the desktop that is more than a look. */
export const sayRead = (desktop: string): { does: string; deletes: string } => ({
  does: `This asks ${desktop} for all of its team shares at once: who is on the team, what came in and what went out. ${desktop} may ask Rivendell for the team and for what you sent. ${desktop} marks nothing as opened and tells no sender, and no chat's text, file or picture comes to this phone.`,
  deletes: `It also makes ${desktop} delete its copies of received shares that have run out: the chat, its pictures, and the file or the code that came along. This phone can't tell which those are, and they can't be brought back from here. That can happen even if the answer doesn't arrive. Opening Team on ${desktop} does the same. Chats you continued from a share stay.`,
});
/** Before a copy is read. */
export const sayOpen = (who: string, desktop: string): string =>
  `This reads the copy on ${desktop}: the prompts of all its turns, and what was answered in the last ones. ${who} isn't told, and it isn't marked as opened.`;

export function sayWhy(why: Why, desktop: string, said?: string): { text: string; again: boolean } {
  const s = (text: string, again = false) => ({ text, again });
  switch (why) {
    case "offline": return s(`${desktop} didn't answer, or its answer was lost on the way.`, true);
    case "late": return s("The app went to the background, so this isn't kept here.", true);
    case "unpaired": return s(`${desktop} removed this phone. Pair it again to go on.`);
    case "network": return s(`${desktop} doesn't let this phone in over this network.`);
    case "refused": return s(`${desktop} didn't accept this phone. Look at its connection.`);
    case "wrong_machine": return s(`Another machine answers where ${desktop} was. Look at its connection.`);
    case "address": return s(`${desktop}'s address needs a look. Open its connection.`);
    case "access": return s(`Team shares need “Everything” access. The person at ${desktop} can give it in its settings.`);
    case "not_installed": return s(`Rivendell isn't set up on ${desktop}, so it has no team. It is set up there, in Settings, Integrations.`);
    case "old": return s(`${desktop} has no team shares yet. It needs a newer Mystical.`);
    case "unreadable": return s(`${desktop} answered in a way this app can't read. Nothing of it is shown.`, true);
    case "desktop": return s(`${desktop} had an error.`, true);
    case "gone": return s(`This copy isn't on ${desktop} any more: a newer version took its place, it was dismissed, or it ran out. Read the list again.`);
    case "changed": return s(`What ${desktop} has there isn't this share any more, so it isn't shown. Read the list again.`);
    case "unsure": return s(`${desktop} doesn't say for sure whose this is or when it was sent, so it isn't shown here. Read it on ${desktop}.`);
    case "said": return s(said ? `${desktop} said: ${line(said, 300)}` : `${desktop} said no.`, true);
  }
}
/** For the row that leads here. */
export function sayEntry(room: Room | null, desktop: string): string {
  if (!room) return `${desktop} isn't paired`;
  if (room.gate.ended) return `${desktop} doesn't let this phone in now`;
  if (room.gate.level !== null && room.gate.level !== "admin") return "Needs “Everything” access";
  if (!room.gate.online) return `${desktop} doesn't answer now`;
  const fresh = room.list?.value.inbox.filter((r) => !r.opened && !r.continued).length;
  return fresh === undefined ? "Not read yet" : fresh ? `${n(fresh, "share")} for you` : "Nothing new when last read";
}

/** What is said before a teammate's text. */
export const sayCopy = (who: string, desktop: string): string =>
  `${who} wrote or ran all of this, or their agent did. It is only here to be read: this copy can't run or answer anything on ${desktop}, and what it asks for isn't asked by you. ${who} isn't told that you read it here.`;
export const COPY_LIMITS = "Secrets of known kinds were blanked on the way, and others may still be in it. Steps may be missing: a chat that was too big loses them, and the copy doesn't say so.";
export function sayHidden({ hidden: h, unfinished }: CopyTurn, desktop: string): string | null {
  const parts = [h.outputs && `what ${n(h.outputs, "step")} printed`, h.thoughts && n(h.thoughts, "thought"), h.pictures && n(h.pictures, "picture"), h.other && n(h.other, "other thing")].filter(Boolean);
  const left = parts.length ? `Not shown here: ${parts.join(", ")}. ${desktop} has ${parts.length > 1 ? "them" : "it"}.` : "";
  return [unfinished && "This turn still ran when it was sent.", left].filter(Boolean).join(" ") || null;
}
export const sayOlder = (c: Copy): string => `Earlier answers aren't read yet (${n(c.turns.filter((t) => t.parts === null).length, "turn")})`;

/** What isn't done here, and how it is done there. */
export function sayOnDesktop(r: Received, desktop: string): { title: string; text: string }[] {
  const open = `On ${desktop}, open the Rivendell tab, then Team, and find it there`;
  if (r.kind !== "session") return [
    { title: r.kind === "picture" ? "The picture isn't loaded" : "The file isn't loaded", text: `Its name and size come from the sender and say nothing sure about what is in it. ${open}. ${r.kind === "file" ? "Look at a file before you open it: it can hold code that runs." : ""}`.trim() },
  ];
  return [
    { title: "Continuing it", text: `${open}, then Continue here. That makes a chat of your own from it, where your agent reads their words.` },
    ...(r.facts.code ? [{ title: "Their code", text: `It came along and lies packed on ${desktop}. Continuing puts it on a branch of its own and changes files there. Installing what it needs runs its scripts with your rights. Both stay at the desktop, where you can look at the code first.` }]
      : [{ title: "Their code", text: "It didn't come along. Continuing can still offer to clone the repository and install what it needs, which runs its scripts with your rights." }]),
    { title: "Dismissing it", text: `That deletes the copy on ${desktop} and tells the sender. Do it there.` },
  ];
}

export interface Point { text: string; care?: true }
export interface ReviewPart { title: string; points: Point[] }
/**
 * What sharing a chat would include. The desktop's counts, and next to them what it doesn't count:
 * without those a short list would read as a promise.
 */
export function sayReview(p: Preview, had: Sent[], who: (p: Person) => string, desktop: string, now: number, /** The name this phone has for a job's chat. Its own title is then not shown. */ job: string | null = null, /** It is only a chat that has a share's messages, or may: no job's, and not listed as one. */ continued = false): ReviewPart[] {
  const care = (text: string): Point => ({ text, care: true });
  return [
    { title: "Always goes along", points: [
      { text: `${n(p.turns, "turn")}: prompts, answers, the agent's thoughts, its steps and what they printed, and which model ran.` },
      care("Helpers' chats are counted in and go too. The desktop doesn't say how many of the turns are theirs."),
      ...(p.before ? [care(`The chat it was continued from goes too, in words: ${n(p.before.turns, "turn")} from ${who({ id: "", name: p.before.from })}.`)] : []),
      { text: `Its title, its project (${p.project}), ${!p.branch ? "its branch if it has one" : continued ? "its branch (its name can be made from that title, so it isn't shown here)" : `its branch (${p.branch})`} and the repository's name on GitHub.` },
      ...(job === null ? [] : [care(`The title that goes is the one the chat has on ${desktop}, not “${job}”. It can be the first words of ${continued ? "a" : "the"} job's prompt, so it isn't shown here. Read it on ${desktop} before you send.`)]),
      ...(p.running || p.unfinished ? [care(`${p.running ? "A turn is running" : `${n(p.unfinished, "turn")} hasn't ended`}. Sent now, it goes unfinished. Sent when it ends, everything added until then goes too.`)] : []),
    ] },
    { title: "Goes along unless it is switched off", points: [p.pictures
      ? care(`${p.picturesOf > p.pictures ? `${p.pictures} of ${n(p.picturesOf, "picture")}` : n(p.pictures, "picture")}. Nobody looks for private things in them: a password or a name that can be seen in one goes with it.`)
      : { text: "Pictures. The desktop counts none now." }] },
    { title: "Goes along only if it is switched on", points: [
      care("The code of its folder, with changes that weren't committed. Files that Git ignores and files whose name starts with .env stay behind. Other files with keys in them go."),
    ] },
    { title: "Stays on the desktop", points: [
      { text: "The changes a step made, as the chat shows them, the rows of drawn views, permission cards and questions. Your home folder is written as ~." },
    ] },
    { title: "What this doesn't tell you", points: [
      care(`${p.blanked ? `${n(p.blanked, "text")} that looked like a secret ${p.blanked === 1 ? "is" : "are"} blanked.` : "Nothing that looks like a secret was found."} Only known kinds are looked for. A password in a sentence, a customer's name or an address stays.`),
      care(`${job === null ? "These are counts and a title" : "These are counts, and the title isn't shown"}. No word, picture or file was shown to you or looked at by a person, so they don't prove what is in it.`),
      { text: `${desktop} was asked for this very chat by its id, not by its title. Another chat can have the same title, so check on ${desktop} which one is open before you send it.` },
      ...(p.before ? [{ text: "Texts that were blanked in the chat before it aren't in that number." }] : []),
      care("If it is too big, what the tools printed is left out, then their steps. The oldest turns of a very long chat and very big pictures stay out too. The count doesn't say when any of that happens."),
      { text: "It is a count from now, not a copy that is held. Whatever the chat gets before it is sent goes too." },
      ...(had.length ? had.map((s) => ({ text: `${who(s.to)} already has a version: ${saySent(s, now).text.toLowerCase()}, sent ${ago(s.sentAt, now)}${s.facts.turns === null ? "" : `, with ${n(s.facts.turns, "turn")}`}.` })) : []),
    ] },
    { title: `Send it on ${desktop}`, points: [
      { text: "This app doesn't send it. The desktop can't hold on to exactly what you just read, so a yes here could cover something else by the time it goes. What was sent can't be taken back." },
      { text: `1. On ${desktop}, open ${job === null ? "this chat" : `this chat${continued ? "" : ", listed under Rivendell jobs"} (this phone calls it “${job}”; its name there may differ),`} and read it through, its helpers and pictures too.` },
      { text: "2. Open the Rivendell tab, then Team, and press the person. Check the whole name next to To: two people can have the same one." },
      { text: "3. Under Sends, switch pictures off if you don't need them, and leave the code off unless you mean it." },
      { text: "4. Write the note, then press Send." },
    ] },
  ];
}

/** Two desktops with one name are told apart by the end of their ids. */
export const desktopName = (id: string, all: readonly { id: string; name: string }[]): string => {
  const own = all.find((m) => m.id === id);
  return !own ? "That desktop" : all.some((m) => m.id !== id && same(m.name) === same(own.name)) ? `${own.name.trim()} (${endOf(id, all.filter((m) => same(m.name) === same(own.name)).map((m) => m.id))})` : own.name;
};
export const isBusy = (s: Slot<unknown>): boolean => s?.k === "reading";
