/* Where the desktop sends its news. These are its settings, for everyone who uses it: this phone
   itself gets no push from here. The news is under the sidebar's bell, which alone marks it read. */
import { useRef, useState } from "react";
import { View } from "react-native";
import { NOTICE_GROUPS, ROUTES, sayProblem, type AutomationsClient, type PrefChange, type Route, type Sends as Settings } from "../../../shared/automations/index.ts";
import { Button, Group, Label, PickRow } from "../sidebar";
import { Choice, Note, Trouble, useRead } from "./parts";

export function Sends({ client, desktop, onBell }: { client: AutomationsClient; desktop: string; onBell?: () => void }) {
  const got = useRead<Settings>(() => client.sends()), [busy, setBusy] = useState(false), [said, setSaid] = useState<string | null>(null), [open, setOpen] = useState(false), going = useRef(false);
  const n = got.value;
  if (!n) return got.problem ? <Trouble problem={got.problem} desktop={desktop} onRetry={got.reload} /> : <Note>{`Asking ${desktop}…`}</Note>;
  // No answer to a setting: read what it is now instead of asking for it twice.
  const failed = (words: string) => { setSaid(words); got.reload(); };
  const change = async (c: PrefChange) => {
    if (going.current) return;                          // two quick presses are one
    going.current = true;
    setBusy(true); setSaid(null);
    const r = await client.setPref(c);
    going.current = false;
    setBusy(false);
    if (r.ok) got.put({ ...n, prefs: r.value }); else failed(sayProblem(r.problem, desktop));
  };
  return (
    <View style={{ gap: 12 }}>
      {said && <Note say tone="bad">{said}</Note>}
      {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={got.reload} />}
      <View>
        <Label>{`What ${desktop} sends`}</Label>
        <Group><PickRow first kind="switch" label="Quiet hours" sub={`${n.prefs.quiet.from} to ${n.prefs.quiet.to} by its own clock${n.quiet ? ", on now" : ""}. ${n.prefs.quiet.needs ? "What needs you still comes through." : "Nothing comes through."} The hours are changed there.`} on={n.prefs.quiet.on} disabled={busy} onPress={() => void change({ what: "quiet", from: n.prefs.quiet.on, to: !n.prefs.quiet.on })} /></Group>
      </View>
      {onBell && <Button label={`Open the notifications of ${desktop}`} onPress={onBell} />}
      <Note>An automation's result goes to Telegram at any hour. Quiet hours and the settings below don't hold it back.</Note>
      <Button label={open ? "Hide what goes where" : "Show what goes where"} onPress={() => setOpen(!open)} />
      {open && (
        <View style={{ gap: 14 }}>
          {!n.telegram && <Note tone="care">{`${desktop} has no Telegram bot, so nothing is sent there whatever is picked.`}</Note>}
          {Object.entries(n.prefs.events).map(([group, p]) => {
            const label = NOTICE_GROUPS[group] ?? group;
            return (
              <View key={group} style={{ gap: 6 }}>
                <Choice label={`${label}: to Telegram`} on={p.tg} of={(Object.keys(ROUTES) as Route[]).map((k) => ({ key: k, label: ROUTES[k] }))} onPick={(to) => { if (to !== p.tg && !busy) void change({ what: "tg", group, from: p.tg, to }); }} />
                <Group><PickRow first kind="switch" label={`${label}: on ${desktop}'s screen`} on={p.pop} disabled={busy} onPress={() => void change({ what: "pop", group, from: p.pop, to: !p.pop })} /></Group>
              </View>
            );
          })}
          <Note>{`"When away" means ${n.prefs.away_min} minutes without anyone at ${desktop}. Sounds and the hours themselves are set there.`}</Note>
        </View>
      )}
    </View>
  );
}
