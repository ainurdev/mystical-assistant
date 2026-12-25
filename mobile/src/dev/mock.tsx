/**
 * DEVELOPMENT ONLY. The app over contract/'s pretend desktops, with switches for what can go
 * wrong. index.ts is the only file that may load this; the real client runs unchanged on top.
 * It proves nothing about TLS, pins or Keystore: that is the native module's part.
 *
 * The pretend desktops forget everything on a reload, so what is kept of their chats lives in
 * memory too; the sidebar and the theme persist, apart from the real app's.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useState } from "react";
import { LogBox } from "react-native";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../../../contract/mock/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import type { KeyValue } from "../../../shared/sessions/index.ts";
import type { Parts } from "../parts";
import { Group, Label, PickRow, Txt, useLook } from "../sidebar";

LogBox.ignoreAllLogs();      // its banner covers the composer; the lines are still in logcat

const specs = demoDesktops();
/** The same chat id on two desktops, as after a copied state folder: they must stay apart. */
const twin = specs.find((d) => d.id === IDS.laptop)!.chats[0]!;
twin.chat.id = IDS.shortChat;
/** As on a real desktop: no mode is stored for a chat that only an editor has run. */
specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === IDS.editorChat)!.chat.permission_mode = null;
/** Studio: everything. Laptop: reads all, drives its own. Attic server: a guest there. Old tower isn't paired. */
const world = createMockWorld(specs, { latencyMs: 80 });
for (const name of Object.keys(DEMO_PAIRING) as DemoName[]) {
  const { grant, code } = DEMO_PAIRING[name];
  world.desktop(IDS[name]).openCode(grant, code, true);
  if (name !== "tower") world.pairNow(IDS[name], grant);
}

const chats = new Map<string, string>(), ours = (k: string) => k.startsWith("mystical.sessions");
const storage: KeyValue = {
  getItem: async (k) => (ours(k) ? chats.get(k) ?? null : AsyncStorage.getItem(`mock.${k}`)),
  setItem: async (k, v) => { if (ours(k)) chats.set(k, v); else await AsyncStorage.setItem(`mock.${k}`, v); },
  removeItem: async (k) => { if (ours(k)) chats.delete(k); else await AsyncStorage.removeItem(`mock.${k}`); },
  getAllKeys: async () => [...chats.keys()],
};

/** Replies to lose, once each. */
const armed = new Set<string>();
/** Asks for a chat's mode; nothing is saved by it. */
const onlyReads = (r: { path: string; body?: unknown }) => r.path.endsWith("session/settings") && Object.keys(r.body as object).length === 1;

function Tools() {
  const { c } = useLook();
  const [, again] = useState(0);
  const act = (f: () => void) => () => { f(); again((n) => n + 1); };
  const flip = <T,>(set: Set<T>, x: T) => act(() => { if (!set.delete(x)) set.add(x); });
  const studio = world.desktop(IDS.studio), attic = world.desktop(IDS.attic), level = studio.device?.level ?? null;
  const sends = world.traffic.filter((r) => r.method === "POST" && !onlyReads(r)).map((r) => `${world.desktop(r.nodeId).spec.name} ${r.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/, "…")}`);
  const lose = (label: string, path: RegExp | "pair") => (
    <PickRow label={label} on={armed.has(label)} kind="switch" onPress={act(() => {
      if (armed.delete(label)) return;
      armed.add(label);
      if (path === "pair") world.lose("reply", "pair");
      else world.lose("reply", (r) => r.method === "POST" && path.test(r.path) && armed.delete(label));
    })} />
  );
  const levels: [Level, string][] = [["admin", "Everything"], ["work", "Work"], ["run", "Run"]];
  return (
    <>
      <Label>Sample desktops, development only</Label>
      <Group>
        <PickRow first kind="switch" label="Studio doesn't answer" on={world.down.has("lan")} onPress={flip(world.down, "lan")} />
        <PickRow kind="switch" label="Laptop doesn't answer" on={world.down.has("tailscale")} onPress={flip(world.down, "tailscale")} />
        <PickRow kind="switch" label="Attic server doesn't answer" on={world.down.has("cloudflare")} onPress={flip(world.down, "cloudflare")} />
        <PickRow kind="switch" label="Another machine answers for Laptop" on={world.impostors.has(IDS.laptop)} onPress={flip(world.impostors, IDS.laptop)} />
        <PickRow kind="switch" label="Studio has this phone on its list" on={!!level}
          onPress={act(() => { if (level) studio.removeDevice(); else world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant); })} />
        <PickRow kind="switch" label="Attic server can't say a chat's mode" on={attic.lacks.has("session")} onPress={flip(attic.lacks, "session")} />
        {lose("Lose the reply to the next new chat", /api\/sessions$/)}
        {lose("Lose the reply to the next message", /api\/run$/)}
        {lose("Lose the reply to the next answer", /\/respond$/)}
        {lose("Lose the reply to the next pairing", "pair")}
        {(["work", "run"] as const).map((to) => (
          <PickRow key={to} kind="switch" label={`In 15 seconds, lower Studio to ${to === "work" ? "Work" : "Run"}`} on={false} onPress={() => { setTimeout(() => studio.setLevel(to), 15_000); }} />
        ))}
        <PickRow kind="switch" label="Restart Studio" on={false} onPress={act(() => studio.restart())} />
        <PickRow kind="switch" label="Restart Attic server" on={false} onPress={act(() => attic.restart())} />
      </Group>
      <Label>What Studio lets this phone do</Label>
      <Group radio label="What Studio lets this phone do">
        {levels.map(([key, label], i) => <PickRow key={key} first={!i} label={label} on={level === key} disabled={!level} onPress={act(() => studio.setLevel(key))} />)}
      </Group>
      <Label>Writes that left this phone</Label>
      <Txt size={13} color={c.txm} testID="mock-writes">{sends.length ? sends.join("\n") : "None"}</Txt>
    </>
  );
}

export const mock: Parts = { node: { link: world.link, pairing: world.pairing }, storage, tools: () => <Tools /> };
