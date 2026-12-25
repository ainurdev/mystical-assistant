/* "Check the app": this phone, then each paired desktop with what is wrong and what to do. It shows
   what the app already knows and asks a desktop only on a tap. To change something it sends you to the
   desktop's connection sheet; nothing here pairs, moves, starts or grants anything. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform, View } from "react-native";
import type { DesktopClient } from "../../../shared/node/index.ts";
import type { VaultState } from "../pairing";
import { Acts, Fact, Note, Outcome } from "../pairing/bits";
import { LinkRow, Page } from "../profiles/parts";
import { Button, Group, Label, type Machine } from "../sidebar";
import type { AppChecks } from "./book";
import { desktopReport, lanNow, phoneReport, type Here, type PhoneNet } from "./report";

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
}

export function AppChecksPage(p: AppChecksPageProps) {
  return <Page open={p.open} title="Check the app" on="This phone and its paired desktops" step="checks" onClose={p.onClose}>{p.open && <Checks {...p} />}</Page>;
}

function Checks({ checks, machines, loading, vault, desktop, net, version, onConnection }: AppChecksPageProps) {
  const all = useSyncExternalStore(checks.subscribe, checks.get), [picked, setPicked] = useState<string | null>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);
  // An answer since the last tick is newer than `now`, and a clock that was set back must still show.
  const clock = Object.values(all).some((e) => [e.link, e.said, e.service].some((n) => n && n.at > now)) ? Date.now() : now;
  const here: Here = { now: clock, net, system: Platform.OS === "ios" ? "ios" : "android" };
  const shown = picked === undefined && machines.length === 1 ? machines[0]!.id : picked;

  async function again(m: AppChecksPageProps["machines"][number]) {
    const line = () => desktopReport(m, checks.get()[m.id], { ...here, now: Date.now() }).line, was = line();
    await checks.check(m.id, desktop(m.id));
    // An outcome that changed is read out by itself. One that stayed the same is still an answer.
    if (checks.get()[m.id] && line() === was) AccessibilityInfo.announceForAccessibility(`${m.name}: ${was}`);
  }

  return (
    <>
      <Note>Opening this page sends nothing. It shows what your desktops last told this app. Nothing here leaves this phone.</Note>
      <Label>This phone</Label>
      <Group>{phoneReport({ version, vault, paired: loading ? null : machines.length, lan: lanNow(machines, all, here), net, system: here.system }).map((f, i) => <Fact key={f.name} first={!i} {...f} />)}</Group>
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
    </>
  );
}
