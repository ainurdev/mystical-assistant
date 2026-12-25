/* Pages that only read: the history with each commit's files, and the project's branches. */
import { useState } from "react";
import { View } from "react-native";
import { plural, type GitClient, type Place } from "../../../shared/git/index.ts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { Acts, Diff, Note, Page, Path, Row, Trouble, useRead, when } from "./parts";

const STEP = 60, MOST = 300;

/** `sha`: open on this commit. */
export function HistoryPage({ client, desktop, place, sha, onClose }: { client: GitClient; desktop: string; place: Place; sha: string | null; onClose: () => void }) {
  const [at, setAt] = useState(sha), [all, setAll] = useState(false), [limit, setLimit] = useState(STEP);
  const got = useRead(at ? null : `${place.path}|${place.head}|${limit}`, () => client.history(place, limit));
  const rows = got.value?.filter((c) => all || c.here) ?? [];
  return (
    <Page open title={at ? "Commit" : "History"} on={`${desktop}, ${place.branch ?? "on no branch"}`} onClose={onClose}>
      {at ? (
        <>
          <Acts><Button label="All commits" onPress={() => setAt(null)} /></Acts>
          <Commit key={at} client={client} desktop={desktop} place={place} sha={at} />
        </>
      ) : (
        <>
          {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={() => void got.reload()} />}
          {!got.value && got.loading && <Note>{`Asking ${desktop}…`}</Note>}
          {got.value && <Acts><Button label={all ? "Only this checkout's" : "Other branches too"} onPress={() => setAll(!all)} /></Acts>}
          {rows.length > 0 && (
            <Group>
              {rows.map((c, i) => <Row key={c.sha} first={!i} title={c.subject || "No message"} sub={[c.author, when(c.ts * 1000), c.refs.filter((r) => r !== "HEAD").map((r) => r.replace(/^HEAD -> /, "")).join(", "), !c.here && "not in this checkout"].filter(Boolean).join(" · ")} onPress={() => setAt(c.sha)} />)}
            </Group>
          )}
          {got.value && got.value.length >= limit && (limit < MOST ? <Acts><Button label="Older commits" disabled={got.loading} onPress={() => setLimit(Math.min(MOST, limit * 2))} /></Acts> : <Note>Older ones are on the desktop.</Note>)}
        </>
      )}
    </Page>
  );
}

function Commit({ client, desktop, place, sha }: { client: GitClient; desktop: string; place: Place; sha: string }) {
  const { c } = useLook(), got = useRead(`${place.path}|${sha}`, () => client.commit(place, sha)), [open, setOpen] = useState<string | null>(null), x = got.value;
  if (got.problem) return <Trouble problem={got.problem} desktop={desktop} onRetry={() => void got.reload()} />;
  if (!x) return <Note>{`Asking ${desktop}…`}</Note>;
  return (
    <View style={{ gap: 4 }}>
      <Txt size={17} w="700" color={c.txb} accessibilityRole="header" selectable>{x.subject || "No message"}</Txt>
      <Txt size={13} color={c.txd}>{`${x.author}, ${when(x.ts * 1000)}`}</Txt>
      <Path>{x.sha}</Path>
      {!!x.body.trim() && <Txt color={c.tx} lead={1.45} selectable>{x.body.trim()}</Txt>}
      <Label>{`${plural(x.files.length, "file")}, +${x.add} −${x.del}`}</Label>
      {x.files.length > 0 && (
        <Group>
          {x.files.map((f, i) => (
            <Row key={f.name} first={!i} mono title={f.name} sub={f.old_path ? `from ${f.old_path}` : undefined} end={`${f.mark} +${f.add} −${f.del}`} open={open === f.name} onPress={() => setOpen(open === f.name ? null : f.name)}>
              {open === f.name && <CommitDiff client={client} desktop={desktop} place={place} sha={x.sha} path={f.name} />}
            </Row>
          ))}
        </Group>
      )}
    </View>
  );
}
function CommitDiff({ client, desktop, place, sha, path }: { client: GitClient; desktop: string; place: Place; sha: string; path: string }) {
  const got = useRead(`${place.path}|${sha}|${path}`, () => client.commitDiff(place, sha, path));
  if (got.problem) return <Trouble problem={got.problem} desktop={desktop} onRetry={() => void got.reload()} />;
  return got.value === null ? <Note>{`Asking ${desktop}…`}</Note> : <Diff text={got.value} empty="No text to compare." />;
}

export function BranchesPage({ client, desktop, place, onPickCheckout, onClose }: { client: GitClient; desktop: string; place: Place; onPickCheckout?: () => void; onClose: () => void }) {
  const got = useRead(place.project, () => client.branches(place.project)), rows = got.value?.branches ?? [];
  return (
    <Page open title="Branches" on={`${desktop}, ${place.project}`} onClose={onClose}>
      <Note>To switch a folder to another branch, or delete one, use the desktop.</Note>
      {onPickCheckout && <Acts><Button label="Look at another worktree" onPress={() => { onClose(); onPickCheckout(); }} /></Acts>}
      {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={() => void got.reload()} />}
      {!got.value && got.loading && <Note>{`Asking ${desktop}…`}</Note>}
      {rows.length > 0 && (
        <Group>
          {rows.map((b, i) => (
            <Row key={`${b.name}|${b.worktree ?? ""}`} first={!i} icon="git-branch" title={b.name || "On no branch"} tone={b.clash?.length ? "care" : undefined}
              sub={[b.worktree === place.path && "this checkout", b.worktree && b.worktree !== place.path && (b.main ? "in the main checkout" : "in a worktree"), b.target && `${b.ahead} ahead of ${b.target}, ${b.behind} behind`, b.merged && `merged into ${b.target}`,
                b.clash?.length && `would clash in ${plural(b.clash.length, "file")}`, b.upstream ? !!b.unpushed && `${b.unpushed} not pushed` : "only on this desktop, as far as it knows", !!b.dirty && plural(b.dirty, "changed file")].filter(Boolean).join(" · ")} />
          ))}
        </Group>
      )}
    </Page>
  );
}
