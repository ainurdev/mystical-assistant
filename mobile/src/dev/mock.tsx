/**
 * DEVELOPMENT ONLY. The app over contract/'s pretend desktops, with switches for what can go
 * wrong. index.ts is the only file that may load this; the real client runs unchanged on top.
 *
 * The pretend desktops forget everything on a reload, so the chats this phone started there are
 * kept in memory too; the sidebar and the theme persist, apart from the real app's.
 */
import { useState } from "react";
import { DEMO_PAIRING, IDS, createDemoWorld } from "../../../contract/mock/index.ts";
import { createMystical } from "../../../shared/node/index.ts";
import { phoneKeep, type Keep } from "../data/keep";
import type { Parts } from "../parts";
import { Group, Label, PickRow, Txt, useLook } from "../sidebar";

/** Studio: everything. Laptop: read only. Attic server: a guest there, who can't list its chats. */
const world = createDemoWorld({ paired: ["studio", "laptop", "attic"] });

/* A desktop says a chat's mode in its row and in the answer that makes it (89bc66d1); this mock
   doesn't yet, so it is put in here. Studio runs new chats in Bypass, as a desktop does unless its
   owner changed that. Laptop leaves it out of the first answer, and Attic server always.
   shortcut: goes away when contract/'s own mock has permission modes. */
const plain = world.link.request.bind(world.link);
const MODES: Record<string, string> = { [IDS.studio]: "bypassPermissions", [IDS.laptop]: "default" };
world.link.request = async (r) => {
  const got = await plain(r), body = got.body as { session?: object; sessions?: object[] } | null, mode = MODES[r.nodeId];
  if (got.status !== 200 || !mode || !body || !/^\/node\/api\/sessions(\?|$)/.test(r.path)) return got;
  if (body.sessions) return { ...got, body: { ...body, sessions: body.sessions.map((s) => ({ permission_mode: mode, ...s })) } };
  return body.session && r.nodeId !== IDS.laptop ? { ...got, body: { ...body, session: { permission_mode: mode, ...body.session } } } : got;
};
const disk = phoneKeep("mystical-mock"), chats: { now: unknown } = { now: null };
const keep: Keep = {
  load: async (key) => (key === "chats" ? chats.now : disk.load(key)),
  save: async (key, value) => { if (key === "chats") chats.now = value; else await disk.save(key, value); },
};

/** Replies to lose, once each. */
const armed = new Set<string>();

function Tools() {
  const { c } = useLook();
  const [, again] = useState(0);
  const act = (f: () => void) => () => { f(); again((n) => n + 1); };
  const flip = (net: "lan" | "tailscale" | "cloudflare") => act(() => { if (!world.down.delete(net)) world.down.add(net); });
  const studio = world.desktop(IDS.studio), level = studio.device?.level ?? null;
  const sends = world.traffic.filter((r) => r.method === "POST").map((r) => `${world.desktop(r.nodeId).spec.name} ${r.path.replace("/node/api/", "")}`);
  const lose = (label: string, path: string) => (
    <PickRow label={label} on={armed.has(path)} kind="switch" onPress={act(() => {
      if (armed.delete(path)) return;
      armed.add(path);
      world.lose("reply", (r) => r.method === "POST" && r.path === `/node/api/${path}` && armed.delete(path));
    })} />
  );
  return (
    <>
      <Label>Sample desktops, development only</Label>
      <Group>
        <PickRow first kind="switch" label="Studio doesn't answer" on={world.down.has("lan")} onPress={flip("lan")} />
        <PickRow kind="switch" label="Laptop doesn't answer" on={world.down.has("tailscale")} onPress={flip("tailscale")} />
        <PickRow kind="switch" label="Attic server doesn't answer" on={world.down.has("cloudflare")} onPress={flip("cloudflare")} />
        <PickRow kind="switch" label="Another machine answers for Laptop" on={world.impostors.has(IDS.laptop)}
          onPress={act(() => { if (!world.impostors.delete(IDS.laptop)) world.impostors.add(IDS.laptop); })} />
        <PickRow kind="switch" label="Studio gives this phone full access" on={level === "admin"} disabled={!level} onPress={act(() => studio.setLevel(level === "admin" ? "work" : "admin"))} />
        <PickRow kind="switch" label="Studio has this phone on its list" on={!!level}
          onPress={act(() => { if (level) studio.removeDevice(); else world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant); })} />
        {lose("Lose the reply to the next new chat", "sessions")}
        {lose("Lose the reply to the next message", "run")}
      </Group>
      <Label>Writes that left this phone</Label>
      <Txt size={13} color={c.txm} testID="mock-writes">{sends.length ? sends.join("\n") : "None"}</Txt>
    </>
  );
}

export const mock: Parts = { app: createMystical(world), keep, tools: () => <Tools /> };
