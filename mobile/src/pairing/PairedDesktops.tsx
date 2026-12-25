/* The group at the top of "This phone": each paired desktop, and pairing another. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { Button, Group, Icon, Label, MachineDot, Tap, Txt, useLook, type Machine } from "../sidebar";
import { Acts, Note, Outcome } from "./bits";
import type { Pairing } from "./pairing";
import { NET } from "./words";

const STATE: Record<Machine["state"], string> = { online: "Connected", connecting: "Connecting…", unknown: "Connecting…", offline: "Not connected", removed: "It removed this phone" };

export function PairedDesktops({ pairing: { vault }, machines, onOpen, onPair }: {
  pairing: Pairing; machines: readonly Machine[]; onOpen: (nodeId: string) => void; onPair: () => void;
}) {
  const { c } = useLook();
  const state = useSyncExternalStore(vault.subscribe, vault.get), [sure, setSure] = useState(false);
  useEffect(() => { void vault.check(); }, [vault]);
  const row = (first: boolean) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const);
  if (state !== "ok") {
    const busy = state === "erasing";
    return (
      <>
        <Label>Paired desktops</Label>
        <Outcome tone="err" words={{ title: state === "failed" ? "The pairings weren't erased" : "This phone can't open its saved pairings",
          body: "Unlock the phone and try again. If that never helps, erase them all here and pair each desktop again." }}>
          <Acts>
            <Button primary label="Try again" disabled={busy} onPress={() => { setSure(false); void vault.check(); }} />
            {vault.eraseAll && <Button label={busy ? "Erasing…" : sure ? "Yes, erase them all" : "Erase all pairings"} disabled={busy} onPress={() => { if (sure) void vault.eraseAll!(); setSure(!sure); }} />}
          </Acts>
          {sure && <Note>Every desktop then needs a new code, and lists this phone as a new device. Remove the old entry there.</Note>}
        </Outcome>
      </>
    );
  }
  return (
    <>
      <Label>Paired desktops</Label>
      <Group>
        {machines.map((m, i) => {
          const line = [STATE[m.state], m.via && NET[m.via]].filter(Boolean).join(", ");
          return (
            <Tap key={m.id} label={`${m.name}. ${line}`} hint="Opens its connection" onPress={() => onOpen(m.id)} style={row(!i)}>
              <MachineDot machine={m} />
              <View style={{ flex: 1, gap: 2 }}><Txt w="500" color={c.txh} lines={2}>{m.name}</Txt><Txt size={13} color={c.txd}>{line}</Txt></View>
              <Icon name="chevron-right" size={18} />
            </Tap>
          );
        })}
        <Tap label="Pair a desktop" onPress={onPair} style={row(!machines.length)}><Icon name="plus" size={18} /><Txt w="500" color={c.txh} style={{ flex: 1 }}>Pair a desktop</Txt></Tap>
      </Group>
    </>
  );
}
