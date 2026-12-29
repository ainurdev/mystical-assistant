/* The branch's pull request and the repository's issues. Both ask GitHub through the desktop, which
   may send its own notices when it learns of red checks. So neither is read until someone presses. */
import { useState } from "react";
import { Linking, View } from "react-native";
import { askAgentDraft, BODY_MAX, failureDraft, issueDraft, plural, reviewDraft, sayPr, TITLE_MAX, webUrl, type Doing, type Draft, type GitClient, type GitProblem, type GitState, type Place, type PullRequest } from "../../../shared/git/index.ts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { Acts, Field, Note, Page, Row, Trouble, useAct, useRead, useTone, when } from "./parts";

export function OpenWeb({ url, label = "Open on GitHub" }: { url: string; label?: string }) {
  const to = webUrl(url);
  return to ? <Button label={label} onPress={() => void Linking.openURL(to).catch(() => undefined)} /> : null;
}

/** Remount it (`key`) when the branch or its newest commit changes: what GitHub said was about the old one. */
export function PullRequests({ client, desktop, state, busy, writes, words, onWords, onAsk, onDraft }: { client: GitClient; desktop: string; state: GitState; busy: boolean; writes: boolean; words: Draft; onWords: (part: Partial<Draft>) => void; onAsk: (d: Doing) => void; onDraft?: (text: string) => void }) {
  const [got, setGot] = useState<PullRequest | null>(null), [problem, setProblem] = useState<GitProblem | null>(null), [making, setMaking] = useState(false), { title, body } = words;
  const { busy: asking, run } = useAct(), { ledger, place } = state;
  if (!place.branch) return null;
  const check = () => run(() => client.pullRequest(place), (r) => { setGot(r.ok ? r.value : null); setProblem(r.ok ? null : r.problem); });
  const canMake = (writes || !!onDraft) && !state.behind && got && got.pr?.state !== "OPEN" && !!ledger?.ref && ledger.ahead > 0;
  return (
    <View>
      <Label>Pull request</Label>
      {problem && <Trouble problem={problem} desktop={desktop} />}
      {!got && !problem && <Note>{`${desktop} asks GitHub with its own login. It may also send its usual notice about failed checks.`}</Note>}
      {got?.pr && <Pr pr={got.pr} onDraft={onDraft} />}
      {got && !got.pr && <Note>{`${desktop} found no pull request for ${place.branch}. If it isn't signed in to GitHub, it can't see one.`}</Note>}
      {got && <Note>{`Asked at ${when(got.checked * 1000)}.`}</Note>}
      <Acts>
        <Button label={asking ? "Asking GitHub…" : got ? "Check again" : "Check GitHub"} disabled={asking || busy} onPress={check} />
        {canMake && !making && <Button label="New pull request" disabled={busy} onPress={() => { setMaking(true); if (!title) onWords({ title: ledger.local[0]?.subject ?? ledger.shipped[0]?.subject ?? "" }); }} />}
      </Acts>
      {canMake && making && (
        <View>
          <Note>{`From ${place.branch} into ${ledger.base}. The target is set on the desktop.`}</Note>
          <Field label="Title" value={title} onChange={(t) => onWords({ title: t })} disabled={busy} max={TITLE_MAX} />
          <Field many label="Description" value={body} onChange={(t) => onWords({ body: t })} disabled={busy} max={BODY_MAX} />
          <Acts>
            <Button label="Cancel" disabled={busy} onPress={() => setMaking(false)} />
            {!writes && onDraft && <Button primary label="Ask the agent to open it" disabled={!title.trim()} onPress={() => onDraft(askAgentDraft(state, { do: "pr", title, body }))} />}
            {writes && <Button primary label="Look it over…" disabled={busy || !title.trim()} onPress={() => onAsk({ do: "pr", title, body })} />}
          </Acts>
        </View>
      )}
    </View>
  );
}

function Pr({ pr, onDraft }: { pr: NonNullable<PullRequest["pr"]>; onDraft?: (text: string) => void }) {
  const { c } = useLook(), says = sayPr(pr), color = useTone(says.tone), live = pr.state === "OPEN";
  return (
    <View style={{ gap: 6 }}>
      <Txt w="600" color={c.txb} selectable>{`#${pr.number} ${pr.title}`}</Txt>
      <Txt color={color}>{says.text}</Txt>
      <Txt size={13} color={c.txd}>{`${pr.head} into ${pr.base}, +${pr.additions} −${pr.deletions}${pr.draft ? ", draft" : ""}`}</Txt>
      {live && pr.checks.length > 0 && (
        <Group label="Checks">
          {pr.checks.map((k, i) => <Row key={`${k.workflow}|${k.name}|${i}`} first={!i} title={k.name} sub={k.workflow || undefined} end={k.cancelled ? "Cancelled" : { pass: "Passed", fail: "Failed", run: "Running" }[k.state]} tone={k.state === "pass" ? "ok" : k.state === "fail" ? "bad" : "quiet"} />)}
        </Group>
      )}
      {live && (pr.reviews.length > 0 || pr.requested.length > 0) && (
        <Group label="Reviews">
          {pr.reviews.map((r, i) => <Row key={`${r.by}|${i}`} first={!i} title={r.by || "Someone"} end={{ APPROVED: "Approved", CHANGES_REQUESTED: "Asked for changes", COMMENTED: "Commented", DISMISSED: "Dismissed" }[r.state] ?? r.state} tone={r.state === "APPROVED" ? "ok" : r.state === "CHANGES_REQUESTED" ? "care" : "quiet"} />)}
          {pr.requested.map((r, i) => <Row key={`ask|${r}`} first={!i && !pr.reviews.length} title={r} end="Asked to review" />)}
        </Group>
      )}
      {pr.review && (
        <View style={{ gap: 4 }}>
          {!!pr.review.body && <Txt color={c.tx} lead={1.45} selectable>{pr.review.body}</Txt>}
          {pr.review.comments.map((x, i) => <View key={i} style={{ gap: 2 }}><Txt mono size={12.5} color={c.txm}>{`${x.path}${x.line ? `:${x.line}` : ""}`}</Txt><Txt color={c.tx} lead={1.45} selectable>{x.body}</Txt></View>)}
        </View>
      )}
      <Acts>
        <OpenWeb url={pr.url} />
        {live && onDraft && pr.failed > 0 && <Button label="Put failures in a message" onPress={() => onDraft(failureDraft(pr))} />}
        {live && onDraft && pr.review && <Button label="Put the review in a message" onPress={() => onDraft(reviewDraft(pr))} />}
      </Acts>
      {live && <Note>Review and merge on GitHub. This app does neither.</Note>}
    </View>
  );
}

export function IssuesPage({ client, desktop, place, onDraft, onClose }: { client: GitClient; desktop: string; place: Place; onDraft?: (text: string) => void; onClose: () => void }) {
  const { c } = useLook(), got = useRead(place.project, () => client.issues(place.project)), [open, setOpen] = useState<number | null>(null), x = got.value;
  return (
    <Page open title="Issues" on={x?.slug ? `${x.slug}, asked by ${desktop}` : desktop} onClose={onClose}>
      {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={() => void got.reload()} />}
      {!x && got.loading && <Note>{`${desktop} asks GitHub…`}</Note>}
      {x && !x.has_remote && <Note>This project has no GitHub remote.</Note>}
      {x?.has_remote && !x.gh_ok && <Note say tone="bad">{`${desktop} couldn't ask GitHub: ${x.error || "it gave no reason"}`}</Note>}
      {x?.gh_ok && <Note>{x.open_count ? `${plural(x.open_count, "open issue")}${x.open_count > x.issues.length ? `, the newest ${x.issues.length} here` : ""}.` : "No open issues."}</Note>}
      {x?.gh_ok && x.issues.length > 0 && (
        <Group>
          {x.issues.map((i, k) => (
            <Row key={i.number} first={!k} title={`#${i.number} ${i.title}`} sub={i.labels.map((l) => l.name).join(", ") || undefined} open={open === i.number} onPress={() => setOpen(open === i.number ? null : i.number)}>
              {!!i.body.trim() && <Txt color={c.tx} lead={1.45} selectable>{i.body.trim()}</Txt>}
              <Acts><OpenWeb url={i.url} />{onDraft && <Button label="Put it in a message" onPress={() => { onClose(); onDraft(issueDraft(i)); }} />}</Acts>
            </Row>
          ))}
        </Group>
      )}
    </Page>
  );
}
