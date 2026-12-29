/* "Check the app": this phone, then each paired desktop with what is wrong and what to do. It shows
   what the app already knows and asks a desktop only on a tap. To change something it sends you to the
   desktop's connection sheet; nothing here pairs, moves, starts or grants anything.

   Its last part is the support summary (support.ts): the whole text first, then a press of its own
   that opens the phone's share menu. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Platform, Share, View } from "react-native";
import type { DesktopClient } from "../../../shared/node/index.ts";
import type { VaultState } from "../pairing";
import { Acts, Fact, Note, Outcome } from "../pairing/bits";
import { LinkRow, Page } from "../profiles/parts";
import { Button, Group, Label, Txt, useLook, type Machine } from "../sidebar";
import type { AppChecks } from "./book";
import { desktopReport, lanNow, phoneReport, type Here, type PhoneNet } from "./report";
import { createSupportShare, supportSummary, TOLD, type SupportShare } from "./support";

export interface AppChecksPageProps {
  checks: AppChecks;
  /** As the lists have them, so two of one name are told apart the same way. */
  machines: readonly Pick<Machine, "id" | "name" | "via">[];
  /** True until this phone's own list of pairings was read. */
  loading?: boolean;
  vault: VaultState;
  desktop: (id: string) => Pick<DesktopClient, "connect" | "projects">;
  net: PhoneNet;
  /** This app's own, from its build. */
  version: string | null;
  open: boolean; onClose: () => void;
  /** Close this page and open that desktop's connection sheet. */
  onConnection: (id: string) => void;
  /** Opens the system's share menu with this text. Only a check or a mock gives its own, for as long as the page is mounted. */
  share?: (text: string) => unknown;
}
const shareText = (text: string): unknown => Share.share({ message: text });

export function AppChecksPage(p: AppChecksPageProps) {
  const [support] = useState(() => createSupportShare(p.share ?? shareText)), { review } = useSyncExternalStore(support.subscribe, support.get);
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s !== "active") support.left(); }); return () => sub.remove(); }, [support]);
  useEffect(() => () => support.close(), [support, p.open]);
  return (
    <Page open={p.open} title={review ? "Check before you share" : "Check the app"} on={review ? "Support summary" : "This phone and its paired desktops"} step={review ? "support" : "checks"}
      onBack={review ? support.close : undefined} onClose={p.onClose}>{p.open && <Checks {...p} support={support} />}</Page>
  );
}

function Checks({ checks, machines, loading, vault, desktop, net, version, onConnection, support }: AppChecksPageProps & { support: SupportShare }) {
  const all = useSyncExternalStore(checks.subscribe, checks.get), [picked, setPicked] = useState<string | null>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);
  // An answer since the last tick is newer than `now`, and a clock that was set back must still show.
  const clock = Object.values(all).some((e) => [e.link, e.said, e.service].some((n) => n && n.at > now)) ? Date.now() : now;
  const here: Here = { now: clock, net, system: Platform.OS === "ios" ? "ios" : "android" };
  const shown = picked === undefined && machines.length === 1 ? machines[0]!.id : picked;

  const phone = { version, vault, paired: loading ? null : machines.length, net, system: here.system };
  const summary = (at: number) => supportSummary({ ...phone, now: at, machines, all: checks.get() });
  const { review, told } = useSyncExternalStore(support.subscribe, support.get);
  useEffect(() => { if (support.get().review) support.update(summary(Date.now())); });

  async function again(m: AppChecksPageProps["machines"][number]) {
    const line = () => desktopReport(m, checks.get()[m.id], { ...here, now: Date.now() }).line, was = line();
    await checks.check(m.id, desktop(m.id));
    // An outcome that changed is read out by itself. One that stayed the same is still an answer.
    if (checks.get()[m.id] && line() === was) AccessibilityInfo.announceForAccessibility(`${m.name}: ${was}`);
  }

  if (review) return <Review text={review.text} onCancel={support.close} onShare={() => { if (AppState.currentState === "active") support.confirm(summary(Date.now())); else support.left(); }} />;
  return (
    <>
      {told && <Outcome {...TOLD[told]} />}
      <Note>Opening this page sends nothing. It shows what your desktops last told this app. Check again asks the desktop you picked.</Note>
      <Label>This phone</Label>
      <Group>{phoneReport({ ...phone, lan: lanNow(machines, all, here) }).map((f, i) => <Fact key={f.name} first={!i} {...f} />)}</Group>
      <Label>Paired desktops</Label>
      {!machines.length && <Note>{vault !== "ok" ? "Not known while the saved pairings can't be opened." : loading ? "Reading…" : "None yet. Pair one from the settings."}</Note>}
      {machines.map((m) => {
        const e = all[m.id], r = desktopReport(m, e, here), on = shown === m.id;
        return (
          <View key={m.id} style={{ paddingBottom: 10 }}>
            <Group><LinkRow first label={m.name} sub={e?.asking ? "Checking…" : r.line} open={on} onPress={() => setPicked(on ? null : m.id)} /></Group>
            {on && (
              <>
                {r.tone === "quiet" ? <Note>{r.words.body}</Note> : <Outcome tone={r.tone} words={r.words} />}
                <View style={{ height: 14 }} />
                <Group>{r.facts.map((f, i) => <Fact key={i} first={!i} {...f} />)}</Group>
                <Acts>
                  <Button primary label={e?.asking ? "Checking…" : "Check again"} disabled={e?.asking || net === "off"} onPress={() => void again(m)} />
                  <Button label="Open its connection" onPress={() => onConnection(m.id)} />
                </Acts>
              </>
            )}
          </View>
        );
      })}
      <Label>Support summary</Label>
      <Note>A short text about this page for whoever helps you. It has no names, addresses, chats or times. Looking at it asks no desktop and shares nothing.</Note>
      <Acts><Button label="Look at the summary" onPress={() => support.open(summary(Date.now()))} /></Acts>
    </>
  );
}

/** The text that would go, line by line, so there is no second version of it to trust. */
function Review({ text, onCancel, onShare }: { text: string; onCancel: () => void; onShare: () => void }) {
  const { c, theme } = useLook();
  return (
    <>
      <Note>This is all that would be shared. Desktops only have a number. Nothing of it is shared before you press Share this text.</Note>
      <View style={{ marginTop: 14, padding: 12, gap: 4, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
        {text.split("\n").map((line, i) => <Txt key={i} mono size={13} lead={1.45} color={c.txh} accessible>{line}</Txt>)}
      </View>
      <Note>Share this text hands it to your phone's share menu. You pick there who gets it, or close it. This app can't tell whether it was sent.</Note>
      <Acts><Button label="Cancel" onPress={onCancel} /><Button primary label="Share this text" onPress={onShare} /></Acts>
    </>
  );
}
