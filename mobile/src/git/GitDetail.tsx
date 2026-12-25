/* The Git tab beside a chat: one checkout, on one desktop, and what can be done with it.

   The checkout is found once and then held. When its folder is gone the screen says so, and when
   it is on another branch the screen offers that and waits for a press; it never moves to the main
   checkout or to a like-named folder by itself.

   A desktop as it is today can't hold a write to what was seen here, so on it this tab reads,
   keeps what you write, and says what to finish there. The buttons that write come only with the
   mark of a checked write (shared/git/proposed.ts), and no desktop gives one yet. With it, every
   write goes through `client.review`, then a person's yes, then `client.act`. A lost answer shuts
   all writes here until someone presses "Look what became of it", after a restart too.

   What the agent may do by itself is a setting of the desktop. It holds the agent, not these
   buttons, and a question the agent asks is answered in the chat, never here. */
import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AGENT_LEVEL, askAgentDraft, canUseGit, clashDraft, plural, sayDone, sayFetch, sayFinish, sayGitProblem, sayOpen, sayReview, saySettled, standing, type Doing, type Draft, type GitClient, type GitProblem, type GitResult, type Place, type Review } from "../../../shared/git/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Button, Group, Icon, IconButton, Label, Txt, useLook, type Machine, type Project } from "../sidebar";
import { Changes } from "./Changes";
import { IssuesPage, PullRequests } from "./GitHub";
import { BranchesPage, HistoryPage } from "./History";
import { Acts, Confirm, Note, Path, Row, Trouble, useAct, useRead, when, type Tone } from "./parts";

export interface GitDetailProps {
  /** One for each desktop, over the app's one `GitMemory`. */
  client: GitClient; level: Level; machine: Machine; project: Project;
  /** The chat this opened from. The desktop is asked where it works. */
  chatId?: string;
  /** `folderOf(row)` of that chat, for a desktop that won't say. Null: not known, and then nothing is guessed. */
  folder: string | null;
  /** A checkout someone picked by hand. It goes before the chat's. A Checkout of shared/projects fits. */
  checkout?: { nodeId: string; project: string; path: string; branch: string | null } | null;
  /** Opens the worktree picker of the Project tab. */
  onPickCheckout?: () => void;
  /** Puts words in the chat's message box. It must not send them. What it returns says why they aren't there. */
  onDraft?: (text: string) => string | void;
  /** Opens a file of exactly this checkout. `place` names desktop, project, folder and branch: pass all of it on. */
  onOpenFile?: (at: { place: Place; path: string }) => void;
  /** The chat's agent asks something, or is at work. */
  agent?: "asks" | "works" | null;
  onOpenChat?: () => void;
}

export function GitDetail(p: GitDetailProps) {
  return <Find key={[p.machine.id, p.project.id, p.chatId, p.folder, p.checkout?.path, p.checkout?.branch].join("|")} {...p} />;
}

/** `foot`: what came of the last step. It stays in sight wherever the button was that was pressed. */
function Scroll({ children, foot, onRefresh, refreshing = false }: { children: React.ReactNode; foot?: React.ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  const inset = useSafeAreaInsets(), { c } = useLook();
  return (
    <View style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets style={{ flex: 1 }}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.acc} colors={[c.acc]} /> : undefined}
        contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 16, paddingBottom: foot ? 24 : inset.bottom + 24 }}>{children}</ScrollView>
      {foot && (
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0, maxHeight: "65%", borderTopWidth: 1, borderTopColor: c.line2, backgroundColor: c.panel }}
          contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 8, paddingBottom: inset.bottom + 8 }}>{foot}</ScrollView>
      )}
    </View>
  );
}

/** Which checkout. Once found it stays, until someone presses for another. */
function Find(p: GitDetailProps) {
  const { client, level, machine, project, chatId, folder, checkout } = p, desktop = machine.name, right = client.nodeId === machine.id;
  const [held, setHeld] = useState<Place | null>(null);
  const found = useRead(canUseGit(level) && right && !held ? "find" : null, async (): Promise<GitResult<Place>> => {
    if (!checkout) return client.locate({ project: project.id, ...(chatId ? { chatId } : {}), folder });
    if (checkout.nodeId !== machine.id || checkout.project !== project.id) return { ok: false, problem: { kind: "invalid", message: "That checkout is of another project or desktop." } };
    const r = await client.locate({ project: project.id, folder: checkout.path });
    return r.ok && r.value.branch !== checkout.branch ? { ok: false, problem: { kind: "stale", message: `This folder is on ${r.value.branch ?? "no branch"} now, not on ${checkout.branch ?? "no branch"}.`, now: r.value } } : r;
  });
  useEffect(() => { if (found.value) setHeld(found.value); }, [found.value]);
  useEffect(() => { if (!canUseGit(level)) client.memory.dropAccess(machine.id); }, [client, level, machine.id]);
  if (!canUseGit(level)) return <Scroll><Locked desktop={desktop} level={level} /></Scroll>;
  if (!right) return <Scroll><Note say tone="bad">This panel belongs to another desktop.</Note></Scroll>;
  if (held) return <Panel {...p} key={`${held.path}|${held.branch}`} place={held} onPlace={setHeld} onFind={() => setHeld(null)} />;
  return (
    <Scroll>
      {found.problem ? <Lost problem={found.problem} desktop={desktop} onTake={setHeld} onAgain={() => void found.reload()} onPick={p.onPickCheckout} /> : <Note>{`Asking ${desktop} which folder this is…`}</Note>}
    </Scroll>
  );
}

function Locked({ desktop, level }: { desktop: string; level: Level }) {
  const { c } = useLook();
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Icon name="lock" /><Txt size={17} w="700" color={c.txb} accessibilityRole="header" style={{ flex: 1 }}>Git needs more access</Txt></View>
      <Note>{`This phone's access on ${desktop} is "${level}". Git needs "work". Someone can change it on ${desktop}, under Paired devices.`}</Note>
    </View>
  );
}

function Lost({ problem, desktop, onTake, onAgain, onPick }: { problem: GitProblem; desktop: string; onTake: (p: Place) => void; onAgain: () => void; onPick?: () => void }) {
  const now = problem.kind === "stale" ? problem.now : undefined;
  return (
    <View style={{ gap: 6 }}>
      <Trouble problem={problem} desktop={desktop} onRetry={onAgain} />
      {now && <Path>{now.path}</Path>}
      {(now || onPick) && <Acts>{now && <Button label={`Show ${now.branch ?? "it on no branch"}`} onPress={() => onTake(now)} />}{onPick && <Button label="Pick a worktree" onPress={onPick} />}</Acts>}
    </View>
  );
}

function Panel({ client, level, machine, project, chatId, place, onPlace, onFind, onPickCheckout, onDraft: give, onOpenFile, agent, onOpenChat }: GitDetailProps & { place: Place; onPlace: (p: Place) => void; onFind: () => void }) {
  const { c, theme } = useLook(), desktop = machine.name, got = useRead(place.path, () => client.read(place)), s = got.value;
  const rule = useRead(level === "admin" ? "level" : null, () => client.agentLevel({ project: project.id, ...(chatId ? { chatId } : {}) }));
  const did = useRead(chatId ? "receipt" : null, () => client.receipt(chatId!));
  const [, redraw] = useState(0), [asked, setAsked] = useState<Review | null>(null), [said, setSaid] = useState<{ tone: Tone; text: string; clash?: string[] } | null>(null), [page, setPage] = useState<{ k: "history"; sha: string | null } | { k: "branches" | "issues" } | null>(null);
  const onDraft = give && ((text: string) => { const why = give(text); if (why) setSaid({ tone: "care", text: why }); });
  const [fetching, setFetching] = useState(false);
  const { busy, run } = useAct(), open = client.open(place);
  const words = client.memory.draft(place), onWords = (part: Partial<Draft>) => { client.memory.write(place, part); redraw((n) => n + 1); };
  const { reload } = got, again = useCallback(() => void reload(), [reload]);

  const fail = (p: GitProblem) => {
    setSaid({ tone: p.kind === "held" || p.kind === "stale" ? "care" : "bad", text: [sayGitProblem(p, desktop), ...("files" in p && p.files ? p.files.slice(0, 12) : [])].join("\n"), ...(p.kind === "clash" ? { clash: p.files } : {}) });
    if (p.kind !== "held" && p.kind !== "unreachable") again();
  };
  const act = (r: Review) => {
    setAsked(null);
    run(async () => {
      const since = client.memory.epoch(place.nodeId), done = await client.act(r, { confirmed: true });
      // Here and not below: it was paid for, so it's kept when the tab was left meanwhile.
      if (done.ok && done.value.message && !client.memory.draft(place).message.trim()) client.memory.write(place, { message: done.value.message }, since);
      if (done.ok && r.doing.do === "commit") client.memory.write(place, { message: "" }, since);
      if (done.ok && r.doing.do === "pr") client.memory.write(place, { title: "", body: "" }, since);
      return done;
    }, (done) => {
      if (!done.ok) { if (done.problem.kind === "uncertain" && client.open(place)) setSaid(null); fail(done.problem); return; }
      const { message, pr } = done.value;
      setSaid({ tone: "ok", text: message === "" ? "The model gave no message." : pr?.number ? `Pull request #${pr.number} is open.` : sayDone(r.doing) });
      if (r.doing.do !== "draft") again();
    });
  };
  const ask = (doing: Doing) => {
    if (!s) return;
    setSaid(null);
    run(() => client.review(s, doing), (r) => {
      if (!r.ok) return fail(r.problem);
      // Staging loses nothing and is undone by its twin, unless a file already has a staged part of its own.
      if ((doing.do === "stage" || doing.do === "unstage") && !sayReview(r.value, desktop).cares.length) act(r.value);
      else setAsked(r.value);
    });
  };
  const settle = () => run(() => client.settle(place), (r) => {
    if (!r.ok) return fail(r.problem);
    if (r.value.outcome === "done" && r.value.write.do === "commit") onWords({ message: "" });
    setSaid({ tone: r.value.outcome === "done" ? "ok" : "care", text: saySettled(r.value, desktop) });
    again();
  });
  // Without an answer the foot asks for a look, now and after a restart (client.open).
  const fetch = () => { setSaid(null); run(() => client.fetch(place, s?.fetchedAt ?? null), (r) => { if (r.ok) { setSaid({ tone: "ok", text: "The remote answered." }); again(); } else fail(r.problem); }); };

  const stop = busy || !!open, writes = !!s && s.mark !== null, left = s && !writes ? sayFinish(s, desktop) : null;
  const ledger = s?.ledger, unsent = s ? (s.upstream ? s.ahead : s.unpublished ?? 0) : 0, clash = said?.clash ?? (s?.incoming?.clash?.length ? s.incoming.clash : null);
  const fromBase = said?.clash && !s?.incoming?.clash?.length;
  const foot = open ? (
    <>
      <Note say tone="care">{sayOpen(open, desktop)}</Note>
      <Acts><Button primary label={busy ? "Looking…" : "Look what became of it"} disabled={busy} onPress={settle} /></Acts>
    </>
  ) : busy ? <Note say>{`Asking ${desktop}…`}</Note> : said ? (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <View style={{ flex: 1 }}><Note say tone={said.tone}>{said.text}</Note></View>
      <IconButton icon="x" label="Dismiss" onPress={() => setSaid(null)} />
    </View>
  ) : null;
  return (
    <Scroll foot={foot} onRefresh={again} refreshing={got.loading && !!s}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Icon name={place.main ? "folder-tree" : "git-branch"} size={22} color={c.acc} />
        <View style={{ flex: 1, gap: 3 }}>
          <Txt size={18} w="700" color={c.txb} accessibilityRole="header">{place.branch ?? "On no branch"}</Txt>
          <Txt size={13.5} color={c.info}>{`${place.main ? "The main checkout" : "A worktree"} of ${project.name}, on ${desktop}`}</Txt>
          <Path>{place.path}</Path>
          {s && <Txt w="600" color={s.files.some((f) => f.conflict) ? c.err : c.txh} accessibilityLiveRegion="polite">{standing(s)}</Txt>}
          {got.at > 0 && s && <Txt size={13} color={c.txd}>{`Read at ${when(got.at)}`}</Txt>}
        </View>
      </View>
      <Acts>
        <Button label={got.loading && s ? "Looking…" : "Look again"} disabled={busy || got.loading} onPress={again} />
        {onPickCheckout && <Button label="Another worktree" disabled={busy} onPress={onPickCheckout} />}
      </Acts>
      {machine.state !== "online" && s && <Note tone="care">{`${desktop} isn't connected now. This may be out of date.`}</Note>}
      {agent && <View><Note tone={agent === "asks" ? "care" : "quiet"}>{agent === "asks" ? "The agent waits for an answer in the chat. A commit or push it asks about is allowed or denied there." : "The agent is at work in this chat, so files here can change while you look."}</Note>{onOpenChat && <Acts><Button label="Open the chat" onPress={onOpenChat} /></Acts>}</View>}

      {got.problem && <Lost problem={got.problem} desktop={desktop} onTake={onPlace} onAgain={got.problem.kind === "stale" ? onFind : again} onPick={onPickCheckout} />}
      {!s && got.loading && <Note>{`Asking ${desktop}…`}</Note>}

      {s && (
        <>
          {left && (
            <View style={{ gap: 2, padding: 12, marginVertical: 6, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
              <Txt w="700" color={c.txb} accessibilityRole="header">{left.title}</Txt>
              {left.lines.map((l) => <Note key={l}>{l}</Note>)}
            </View>
          )}
          <Changes client={client} desktop={desktop} state={s} busy={stop} writes={writes} message={words.message} onMessage={(message) => onWords({ message })} onAsk={ask} onOpenFile={onOpenFile} onDraft={onDraft} />

          <Label>Commits</Label>
          <Group>
            {(ledger?.local ?? []).slice(0, 10).map((x, i) => <Row key={x.sha} first={!i} icon="git-branch" title={x.subject || "No message"} sub={`On ${desktop} only, not pushed`} onPress={() => setPage({ k: "history", sha: x.sha })} />)}
            <Row first={!ledger?.local.length} icon="history" title="History" sub={ledger && ledger.local.length > 10 ? `${ledger.local.length - 10} more not pushed` : ledger?.shipped_n ? `${plural(ledger.shipped_n, "commit")} of this branch pushed` : undefined} onPress={() => setPage({ k: "history", sha: null })} />
            <Row icon="git-branch" title="Branches" onPress={() => setPage({ k: "branches" })} />
          </Group>
          {writes && unsent > 0 && place.branch && <Acts><Button label="Take back the last commit…" disabled={stop} onPress={() => ask({ do: "undo" })} /></Acts>}

          <Label>Remote</Label>
          {!s.upstream && s.unpublished === null ? <Note>This repository has no remote called origin, so nothing can be sent from here.</Note> : (
            <>
              <Note>{`${s.upstream ? `${s.upstream}: ${s.ahead} to push, ${s.behind} to bring in` : place.branch ? `${place.branch} isn't on origin yet` : "On no branch"}. ${s.fetchedAt ? `${desktop} last asked the remote at ${when(s.fetchedAt * 1000)}.` : `${desktop} hasn't said when it last asked the remote.`}`}</Note>
              {s.incoming?.commits.length ? <Group label="To bring in">{s.incoming.commits.slice(0, 10).map((x, i) => <Row key={x.sha} first={!i} title={x.subject || "No message"} sub={when(x.ts * 1000)} />)}</Group> : null}
              {s.behind > 0 && s.ahead > 0 && !s.incoming?.clash && <Note tone="care">Both sides moved, and the desktop couldn't test a merge. Merge there, or ask the agent.</Note>}
              <Acts>
                <Button label="Ask the remote…" disabled={stop} onPress={() => setFetching(true)} />
                {writes && place.branch && (
                  <>
                    {!s.behind && (!s.upstream || s.ahead > 0) && <Button primary={!s.files.length} label={s.upstream ? `Push ${plural(s.ahead, "commit")}…` : "Publish branch…"} disabled={stop} onPress={() => ask({ do: "push" })} />}
                    {s.behind > 0 && !s.ahead && <Button label={`Pull ${plural(s.behind, "commit")}…`} disabled={stop} onPress={() => ask({ do: "pull" })} />}
                    {s.behind > 0 && s.ahead > 0 && s.incoming?.clash?.length === 0 && <Button label={`Merge ${s.upstream}…`} disabled={stop} onPress={() => ask({ do: "merge" })} />}
                    {!!ledger?.ref && ledger.behind > 0 && <Button label={`Bring in ${ledger.ref}…`} disabled={stop} onPress={() => ask({ do: "update" })} />}
                  </>
                )}
                {!writes && onDraft && place.branch && !s.behind && unsent > 0 && <Button label="Ask the agent to push" onPress={() => onDraft(askAgentDraft(s, { do: "push" }))} />}
              </Acts>
            </>
          )}
          {clash && (
            <View>
              <Note tone="care">{`${fromBase ? ledger?.ref : s.upstream} and this branch changed the same lines in ${clash.slice(0, 12).join(", ")}${clash.length > 12 ? ` and ${clash.length - 12} more` : ""}. Nothing was merged.`}</Note>
              {onDraft && <Acts><Button label="Put it in a message" onPress={() => onDraft(clashDraft(place, (fromBase ? ledger?.ref : s.upstream) ?? "", clash))} /></Acts>}
            </View>
          )}

          <PullRequests key={`${place.branch}|${s.place.head}|${s.ahead}`} client={client} desktop={desktop} state={s} busy={stop} writes={writes} words={words} onWords={onWords} onAsk={ask} onDraft={onDraft} />
          <Group><Row first icon="list-filter" title="Issues" sub={`Opening this makes ${desktop} ask GitHub`} onPress={() => setPage({ k: "issues" })} /></Group>

          <Label>What the agent may do</Label>
          <Group>
            <Row first icon="lock" title={rule.value ? AGENT_LEVEL[rule.value.level].text : "Commits and pushes by the agent"} end={rule.value ? AGENT_LEVEL[rule.value.level].label : undefined}
              sub={rule.value ? "Set on the desktop. It holds the agent only, never a person." : level !== "admin" ? 'Seeing this needs "admin" access.' : rule.problem ? sayGitProblem(rule.problem, desktop) : `Asking ${desktop}…`} />
            {did.value && <Row icon="check" title={did.value.kind === "commit" ? `Its last commit${did.value.sha ? `, ${did.value.sha}` : ""}` : `It pushed ${plural(did.value.count, "commit")}`} sub={when(did.value.ts * 1000)} />}
          </Group>
        </>
      )}

      <Confirm said={fetching ? sayFetch(place, desktop) : null} onNo={() => setFetching(false)} onYes={() => { setFetching(false); fetch(); }} />
      <Confirm said={asked && sayReview(asked, desktop)} onNo={() => setAsked(null)} onYes={() => { if (asked) act(asked); }} />
      {page?.k === "history" && <HistoryPage client={client} desktop={desktop} place={s?.place ?? place} sha={page.sha} onClose={() => setPage(null)} />}
      {page?.k === "branches" && <BranchesPage client={client} desktop={desktop} place={place} onPickCheckout={onPickCheckout} onClose={() => setPage(null)} />}
      {page?.k === "issues" && <IssuesPage client={client} desktop={desktop} place={place} onDraft={onDraft} onClose={() => setPage(null)} />}
    </Scroll>
  );
}
