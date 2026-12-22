import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cloud, Laptop, Network, Radar, ShieldCheck } from "lucide-react";
import { api } from "../../api";
import { main, queryClient } from "../../lib/queries";
import {
  allows, cloudflareBody, cloudflareReady, cloudflareSays, kept, LEVEL_LABEL, LIMITS, MODE_LABEL, MODE_SAYS, NETWORK_LABEL, OFF_SAYS, removeSays, settingsNode,
  type CloudflareMode, type FoundNode, type NodeCloudflare, type NodeNetwork, type NodePeer, type NodeRemote, type NodeTransport, type NodesInfo,
} from "../../lib/nodes";
import { askConfirm } from "../ui/Ask";
import { CopyOnce } from "./CopyOnce";
import { PairDevice } from "./PairDevice";
import { CARD, MiniBtn, Row, Section, Segmented, Switch } from "./SettingsModal";

/* SETTINGS ▸ NODES (bridge/node_api.py): this machine as a node other devices run chats on,
   each device paired with it (its own network, access and whether it manages this Mystical),
   and the nodes this machine paired with. With the page's machine switcher on a node, every
   read and write here is that node's own (lib/nodes viaNode): its paired devices, its pairing
   code. Telegram on this machine is SYSTEM ▸ Telegram's. */

const input = {
  background: "var(--panel3)",
  border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)",
  outline: "none",
  color: "var(--txb)",
  fontFamily: "inherit",
  fontSize: "var(--t10)",
  padding: "6px 8px",
  minWidth: 0,
} as const;

const note = { fontSize: "var(--t95)", color: "var(--txd)", lineHeight: 1.6, marginTop: 8 } as const;
const err = { fontSize: "var(--t95)", color: "var(--warn)", lineHeight: 1.6, marginTop: 8 } as const;

function useNodes() {
  // Sooner while its tunnel is starting: Cloudflare can be picked from the moment it's up.
  const q = useQuery({ ...main.nodes(), refetchInterval: (r) => r.state.data?.self.cloudflare?.state === "starting" ? 2000 : 10000 });
  const set = (d: NodesInfo) => queryClient.setQueryData(main.nodes().queryKey, kept(d));
  return { data: q.data, error: q.error as Error | null, set };
}

function left(until: number, now: number) {
  const s = Math.max(0, Math.round(until - now / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60}s` : `${s}s`;
}

function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

const PLACE = (action: string) => action.startsWith("peer") ? "peers" : action === "cloudflare" ? "cloudflare"
  : action.startsWith("remote_") || action === "pref" ? "remotes" : action === "pair" || action === "discover" ? "find" : "here";

export function NodesPanel({ onOpenNode }: { onOpenNode: (id: string) => void }) {
  const { data, error, set } = useNodes();
  const [busy, setBusy] = useState(false);
  // Said in the section whose button it was: the page is longer than the window.
  const [fail, setFail] = useState<{ at: string; text: string } | null>(null);
  const remote = settingsNode();

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setFail(null);
    try {
      const out = await api.nodesAction(body);
      if (out.self) set(out);
      return out;
    } catch (e) {
      setFail({ at: PLACE(String(body.action)), text: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <div style={err} role="alert">{error.message}</div>;
  if (!data) return <div style={note}>reading…</div>;
  const said = (at: string) => fail?.at === at && <div style={err} role="alert">{fail.text}</div>;
  return (
    <>
      <ThisMachine info={data} busy={busy} act={act} remote={!!remote} />
      {said("here")}
      <PairedDevices info={data} act={act} />
      {said("peers")}
      {data.self.cloudflare && <Cloudflare key={data.self.id} c={data.self.cloudflare} info={data} busy={busy} act={act} />}
      {said("cloudflare")}
      {!remote && <Remotes info={data} act={act} onOpenNode={onOpenNode} />}
      {said("remotes")}
      {!remote && <FindNodes act={act} />}
      {said("find")}
    </>
  );
}

function ThisMachine({ info, busy, act, remote }: {
  info: NodesInfo; busy: boolean; remote: boolean;
  act: (b: Record<string, unknown>) => Promise<unknown>;
}) {
  const me = info.self;
  const [name, setName] = useState(me.name);
  const [pairing, setPairing] = useState<"new" | "open" | null>(null);
  useEffect(() => setName(me.name), [me.name]);
  const now = useNow(!!me.pairing || !!me.revert);
  return (
    <Section title={remote ? "THAT MACHINE" : "THIS MACHINE"} icon={Laptop}
      desc={remote ? "That machine, as its other devices see it." : "Other devices can run chats on this machine once you pair them."}
      info="A chat runs an agent on this machine as its user, and whoever drives the chat approves its commands: any paired device can have it run commands here. A device's access limits what it reaches directly (files, settings), not what its agent can do. The node port is TLS on this machine's own certificate, open only while a paired device or a code needs it. A device pairs once with a 16-character code shown here, and every request after that is signed with the secret pairing gave it. Local network means private addresses only and nothing from Tailscale; Tailscale means only addresses on your tailnet; Cloudflare Tunnel means only what comes through this machine's tunnel, at the address made for that device.">
      <div style={CARD}>
        <Row first label="NAME" desc="What other devices call it.">
          <input value={name} onChange={(e) => setName(e.target.value)} style={{ ...input, flex: "0 1 200px" }} aria-label="Machine name" />
          <MiniBtn disabled={busy || !name.trim() || name === me.name} onClick={() => void act({ action: "rename", name })}>SAVE</MiniBtn>
        </Row>
        {me.per_device
          ? <Row label="PAIR A NEW DEVICE" desc="Pick how it connects and what it can do, then type a code on it.">
              <MiniBtn primary disabled={busy} onClick={() => setPairing("new")}>PAIR A NEW DEVICE</MiniBtn>
            </Row>
          : <Row label="PAIR A NEW DEVICE" desc={remote
              ? "That machine runs an older Mystical, with one network for all its devices. Update it to pair and set devices from here."
              : "The bridge is running older code than this page. Restart it (SYSTEM ▸ PLATFORM) to pair and set devices here."} />}
        {me.per_device && me.pairing && !pairing && (
          <Row label="A CODE IS OPEN" desc={`${me.pairing.network ? `${NETWORK_LABEL[me.pairing.network]}. ` : ""}Good for ${left(me.pairing.until, now)}.`}>
            <MiniBtn onClick={() => setPairing("open")}>SHOW</MiniBtn>
            <MiniBtn disabled={busy} onClick={() => void act({ action: "pairing_close", id: me.pairing?.id })}>CANCEL IT</MiniBtn>
          </Row>
        )}
        {me.revert && (
          <Row label="CONFIRM THE CHANGE" desc={`A device changed how it connects. That undoes itself in ${left(me.revert.until, now)} unless it's confirmed.`}>
            <MiniBtn primary disabled={busy} onClick={() => void act({ action: "confirm" })}>CONFIRM</MiniBtn>
          </Row>
        )}
        {me.cert_error && <div style={err}>{me.cert_error}</div>}
        {me.warning && <div style={{ ...err, whiteSpace: "pre-line" }} role="note">{me.warning}</div>}
      </div>
      {pairing && <PairDevice info={info} invite={pairing === "open" ? me.pairing ?? undefined : undefined} onClose={() => setPairing(null)} />}
    </Section>
  );
}

function PairedDevices({ info, act }: { info: NodesInfo; act: Act }) {
  const { peers, per_device: own, cloudflare: cf } = info.self;
  const [given, setGiven] = useState<{ id: string; address: string } | null>(null);
  const gave = given && peers.find((p) => p.id === given.id && p.network === "cloudflare");
  async function change(p: NodePeer, network: NodeNetwork) {
    if (network === "cloudflare" && p.level === "admin" && !await askConfirm(`${p.name} manages this Mystical. Over Cloudflare it can do that from anywhere. Go on?`, { ok: "Use Cloudflare" })) return;
    const out = await act({ action: "peer_access", id: p.id, network });
    if (!out) return;
    setGiven(out.address ? { id: p.id, address: out.address } : null);
    setMoved(network !== "off" && !out.address && !allows(network, p.route) ? { id: p.id, network } : null);
  }
  async function renew(p: NodePeer) {
    if (!await askConfirm(`Make a new address for ${p.name}? The one it has stops working now, and it stays out until it has the new one. It stays paired.`, { ok: "New address" })) return;
    const out = await act({ action: "peer_address", id: p.id });
    if (out?.address) setGiven({ id: p.id, address: out.address });
  }
  // The device just moved to another network has to be told where to go on it.
  const [moved, setMoved] = useState<{ id: string; network: NodeNetwork } | null>(null);
  if (!peers.length) return null;
  const now = moved && peers.find((p) => p.id === moved.id && p.network === moved.network);
  const there = now && (["lan", "tailscale"] as const).filter((r) => allows(now.network, r) && info.self.addresses?.[r]).map((r) => info.self.addresses?.[r]).join(" or ");
  return (
    <Section title="PAIRED DEVICES" icon={ShieldCheck} top desc="Devices that can reach this machine. Each has its own network and access: changing one leaves the others as they are.">
      <div style={CARD}>
        {peers.map((p, i) => <PeerRow key={p.id} p={p} first={i === 0} own={!!own} cf={cf} act={act}
          onNetwork={(network) => void change(p, network)} onRenew={() => void renew(p)} />)}
        {gave && given && (
          <div style={note} role="status">
            {gave.name} gets in at this address now. On it: Settings ▸ Nodes ▸ {info.self.name} ▸ Connection ▸ Cloudflare Tunnel, and paste it. It stays paired.
            <CopyOnce text={given.address} label="Copy the address" />
          </div>
        )}
        {now && (
          <div style={note} role="status">
            {now.name} now has to use the new network too: on it, Settings ▸ Nodes ▸ {info.self.name} ▸ Connection{there ? `, address ${there}` : ""}. It stays paired.
          </div>
        )}
        {own && peers.some((p) => p.network !== "off") && !peers.some((p) => p.you) && (
          <Row label="TURN EVERY DEVICE OFF" desc="Nothing gets in until you pick a network again. They stay paired.">
            <MiniBtn danger onClick={() => void askConfirm("Turn every device off? They stay paired, and each comes back when you pick its network again. Turns already running go on until they end.", { ok: "Turn off", danger: true })
              .then((yes) => { if (yes) void act({ action: "peers_off" }); })}>TURN OFF</MiniBtn>
          </Row>
        )}
      </div>
    </Section>
  );
}

function PeerRow({ p, first, own, cf, act, onNetwork, onRenew }: {
  p: NodePeer; first: boolean; own: boolean; cf?: NodeCloudflare;
  act: (b: Record<string, unknown>) => Promise<unknown>; onNetwork: (n: NodeNetwork) => void; onRenew: () => void;
}) {
  const guest = p.kind === "guest";
  const manage = p.level === "admin";
  const known = p.network && p.network in NETWORK_LABEL;
  const seen = p.seen ? `last here ${p.route ? `over ${p.route === "lan" ? "the local network" : NETWORK_LABEL[p.route]}, ` : ""}${new Date(p.seen * 1000).toLocaleString()}` : "";
  const chats = guest || !own ? "" : p.owner_chats ? "Continues any chat on this machine" : "Continues only the chats it started";
  async function setManage() {
    if (manage) return void act({ action: "peer_access", id: p.id, manage: false });
    if (await askConfirm(`Let ${p.name} manage this Mystical? It gets everything here: every chat, settings, accounts, and other devices' access.`, { ok: "Let it manage" }))
      void act({ action: "peer_access", id: p.id, manage: true });
  }
  return (
    <Row first={first} label={<bdi>{p.name}</bdi>}
      desc={[p.you ? "This device" : guest ? "A guest's: runs chats, nothing more" : "Yours", chats, p.network === "off" ? OFF_SAYS : p.network === "cloudflare" && !cf?.on ? "Can't get in: Cloudflare Tunnel is off here" : "", seen].filter(Boolean).join(" · ")}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 8, minWidth: 0 }}>
        {own && (
          <select value={known ? p.network : ""} disabled={p.you} aria-label={`How ${p.name} connects`} style={{ ...input, maxWidth: "100%" }}
            title={p.you ? "Change it from that device's own Nodes page, under Connection" : undefined}
            onChange={(e) => onNetwork(e.target.value as NodeNetwork)}>
            {!known && <option value="" disabled>Not known here</option>}
            {(Object.keys(NETWORK_LABEL) as NodeNetwork[]).filter((n) => n !== "cloudflare" || !!cf)
              .map((n) => <option key={n} value={n} disabled={n === "cloudflare" && !cloudflareReady(cf)}>{NETWORK_LABEL[n]}</option>)}
          </select>
        )}
        {p.network === "cloudflare" && !p.you && <MiniBtn disabled={!cloudflareReady(cf)} onClick={onRenew}>NEW ADDRESS</MiniBtn>}
        {!guest && (
          <select value={p.level in LEVEL_LABEL ? p.level : ""} disabled={p.you || (own && manage)} aria-label={`What ${p.name} can do`} style={{ ...input, maxWidth: "100%" }}
            title={own && manage ? "Managing this Mystical includes everything" : LIMITS[p.level]?.can}
            onChange={(e) => void act({ action: own ? "peer_access" : "peer_level", id: p.id, level: e.target.value })}>
            {!(p.level in LEVEL_LABEL) && <option value="" disabled>Nothing</option>}
            {(["run", "work", ...(manage || !own ? ["admin"] : [])] as ("run" | "work" | "admin")[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
          </select>
        )}
        {own && !guest && !p.you && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--t95)", color: "var(--txd)" }}>
            Manages<Switch on={manage} onClick={() => void setManage()} label={`${p.name} manages this Mystical`} />
          </span>
        )}
        {!p.you && <MiniBtn danger onClick={() => void askConfirm(removeSays(p), { ok: "Remove", danger: true })
          .then((yes) => { if (yes) void act({ action: "peer_remove", id: p.id }); })}>REMOVE</MiniBtn>}
      </div>
    </Row>
  );
}

/** CLOUDFLARE TUNNEL: this machine's way in from anywhere, off until someone turns it on here
 *  (bridge/node_cloudflare.py). On, it still lets nobody in: that is each device's own pick. */
function Cloudflare({ c, info, busy, act }: { c: NodeCloudflare; info: NodesInfo; busy: boolean; act: Act }) {
  const [d, setD] = useState<NodeCloudflare | null>(null);
  const users = info.self.peers.filter((p) => p.network === "cloudflare");
  const mine = users.some((p) => p.you);
  async function save() {
    if (d && await act(cloudflareBody(d))) setD(null);
  }
  async function off() {
    if (users.length && !await askConfirm(`Turn Cloudflare Tunnel off? ${users.map((p) => p.name).join(", ")} can't get in until it's on again or you pick another network. They stay paired.`, { ok: "Turn off", danger: true })) return;
    void act({ action: "cloudflare", on: false });
  }
  const field = (key: "hostname" | "tunnel_id" | "credentials_file", label: string, hint: string) => (
    <label style={{ display: "grid", gap: 4, marginTop: 8, fontSize: "var(--t95)", color: "var(--txd)" }}>{label}
      <input value={d?.[key] ?? ""} placeholder={hint} style={input} spellCheck={false} onChange={(e) => d && setD({ ...d, [key]: e.target.value })} />
    </label>
  );
  return (
    <Section title="CLOUDFLARE TUNNEL" icon={Cloud} top desc="A way in from anywhere, for the devices you pick it for."
      info="Cloudflare passes on an encrypted connection between the device and this machine and can't read it. Each device gets an address of its own, and its code, this machine's certificate and its signature are checked as on any network. A device you pick this for gets in only this way. This dashboard isn't published.">
      <div style={CARD}>
        <Row first label={c.on ? MODE_LABEL[c.mode].toUpperCase() : "OFF"} desc={cloudflareSays(c)}>
          {!mine && <MiniBtn primary={!c.on} disabled={busy} onClick={() => setD(d ? null : { ...c, mode: c.on || c.hostname ? c.mode : "quick" })}>{c.on ? "CHANGE" : "SET UP"}</MiniBtn>}
          {c.on && !mine && <MiniBtn danger disabled={busy} onClick={() => void off()}>TURN OFF</MiniBtn>}
        </Row>
        {mine && <div style={note}>This device comes in through it, so change it on that machine, or over another network.</div>}
        {c.on && c.mode === "quick" && users.length > 0 && c.hostname && (
          <div style={note}>If a device can't get in since the last start, give it the hostname above: on it, Settings ▸ Nodes ▸ {info.self.name} ▸ Connection.</div>
        )}
        {d && (
          <div style={{ marginTop: 12 }}>
            <Segmented<CloudflareMode> options={(Object.keys(MODE_LABEL) as CloudflareMode[]).map((value) => ({ value, label: MODE_LABEL[value] }))}
              value={d.mode} onPick={(mode) => setD({ ...d, mode, hostname: mode === d.mode ? d.hostname : "" })} />
            <div style={note}>{MODE_SAYS[d.mode]}</div>
            {d.mode !== "quick" && field("hostname", "Hostname", "nodes.example.com")}
            {d.mode === "dedicated" && field("tunnel_id", "Tunnel ID", "from cloudflared tunnel list")}
            {d.mode === "dedicated" && field("credentials_file", "Its credentials file on this machine", "~/.cloudflared/….json")}
            {d.mode === "external" && <div style={note}>Send only the path /node/cf of that hostname to http://127.0.0.1:{d.port}.</div>}
            {users.length > 0 && <div style={note}>{users.map((p) => p.name).join(", ")} will need the new hostname if it changes.</div>}
            <div style={{ ...note, color: "var(--txb)" }}>This publishes a way in from the internet. Nobody gets in by it until you pair a device for it, or pick it for one.</div>
            <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
              <MiniBtn primary disabled={busy} onClick={() => void save()}>{c.on ? "SAVE" : "TURN ON"}</MiniBtn>
              <MiniBtn disabled={busy} onClick={() => setD(null)}>CANCEL</MiniBtn>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

type Act = (b: Record<string, unknown>) => Promise<(NodesInfo & { note?: string }) | null>;

function Remotes({ info, act, onOpenNode }: { info: NodesInfo; act: Act; onOpenNode: (id: string) => void }) {
  const [moving, setMoving] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (!info.remotes.length) return null;
  const state = (r: NodeRemote) => r.online ? "● online"
    : r.refused ? (r.refused_why === "network" ? `✕ ${r.refused}` : "✕ removed this device: pair again, or remove it here")
    : r.before ? "○ never answered at this address" : "○ not answering";
  const at = (r: { host: string; port: number; transport: NodeTransport }) => `${NETWORK_LABEL[r.transport]} · ${r.transport === "cloudflare" ? r.host : `${r.host}:${r.port}`}`;
  async function back(r: NodeRemote) {
    setMoving(null);
    const out = await act({ action: "remote_connection", id: r.id, back: true });
    if (out) setSaid(out.note ?? null);
  }
  return (
    <Section title="NODES" icon={Network} top desc="Machines this one paired with. A chat can run its turns on any of them.">
      <div style={CARD}>
        {info.remotes.map((r, i) => (
          <div key={r.id}>
            <Row first={i === 0} label={<bdi>{r.name}</bdi>}
              desc={`${state(r)} · ${at(r)}${r.level ? ` · ${LEVEL_LABEL[r.level]}` : ""}`}>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, minWidth: 0 }}>
              {r.level === "admin" && <MiniBtn disabled={!r.online} onClick={() => onOpenNode(r.id)}>SETTINGS</MiniBtn>}
              {info.self.per_device && r.refused_why !== "unpaired" && <MiniBtn onClick={() => { setSaid(null); setMoving(moving === r.id ? null : r.id); }}>CONNECTION</MiniBtn>}
              <MiniBtn danger onClick={() => void act({ action: "remote_remove", id: r.id })}>REMOVE</MiniBtn>
              </div>
            </Row>
            {moving === r.id && <Connection r={r} act={act} onCancel={() => setMoving(null)}
              onDone={(n) => { setSaid(n); setMoving(null); }} />}
            {r.before && moving !== r.id && (
              <div style={{ ...note, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span>It last worked at {at(r.before)}.</span>
                <MiniBtn onClick={() => void back(r)}>GO BACK TO IT</MiniBtn>
              </div>
            )}
          </div>
        ))}
        {said && <div style={note} role="status">{said}</div>}
        {Object.keys(info.prefs).length > 0 && (
          <Row label="ALWAYS RUN ON" desc="Projects whose new chats start on a node.">
            <span />
          </Row>
        )}
        {Object.entries(info.prefs).map(([project, p]) => (
          <Row key={project} label={project} desc={`→ ${info.remotes.find((r) => r.id === p.node)?.name ?? p.node}`}>
            <MiniBtn onClick={() => void act({ action: "pref", project, node: "" })}>CLEAR</MiniBtn>
          </Row>
        ))}
      </div>
    </Section>
  );
}

/** How this machine goes to a node: the network and its address there. The pairing and the
 *  pinned certificate stay. The node decides what it lets in, so the bridge asks it first when
 *  this machine manages it, and says what to change there when it doesn't (node_api.connect_over). */
function Connection({ r, act, onCancel, onDone }: {
  r: NodeRemote; act: Act; onCancel: () => void; onDone: (said: string) => void;
}) {
  const [over, setOver] = useState<NodeTransport>(r.transport);
  const [host, setHost] = useState(r.host);
  const [port, setPort] = useState(String(r.port));
  const [busy, setBusy] = useState(false);
  const pick = (t: NodeTransport) => {
    setOver(t);
    setHost(t === r.transport ? r.host : r.addresses?.[t] ?? "");
  };
  async function save() {
    setBusy(true);
    const out = await act({ action: "remote_connection", id: r.id, transport: over, host, port: Number(port) || 8792 });
    setBusy(false);
    if (out) onDone(out.note ?? "Saved.");
  }
  const tunnel = over === "cloudflare";
  // A device that manages the node can have it make the address: nothing to paste.
  const makes = tunnel && r.level === "admin" && r.transport !== "cloudflare";
  const asks = r.network && !allows(r.network, over);
  return (
    <div style={{ marginTop: 10 }}>
      <Segmented<NodeTransport> options={(["lan", "tailscale", "cloudflare"] as NodeTransport[]).map((t) => ({ value: t, label: NETWORK_LABEL[t] }))} value={over} onPick={pick} />
      <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <input value={host} placeholder={tunnel ? makes ? "empty: it makes one" : "https://… (all of it)" : over === "tailscale" ? "its Tailscale address" : "its address"} aria-label={`${r.name}'s address`} style={{ ...input, flex: "1 1 140px" }}
          onChange={(e) => setHost(e.target.value.trim())} onKeyDown={(e) => e.key === "Enter" && (host || makes) && !busy && void save()} />
        {!tunnel && <input value={port} aria-label="Port" style={{ ...input, flex: "0 0 70px" }} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />}
        <MiniBtn primary disabled={!(host || makes) || busy} onClick={() => void save()}>{busy ? "TRYING…" : "SAVE"}</MiniBtn>
        <MiniBtn disabled={busy} onClick={onCancel}>CANCEL</MiniBtn>
      </div>
      <div style={note}>
        {asks
          ? r.level === "admin"
            ? `${r.name} lets this machine in only over: ${NETWORK_LABEL[r.network!]}. Saving changes that there too, to ${NETWORK_LABEL[over]} only.`
            : `${r.name} lets this machine in only over: ${NETWORK_LABEL[r.network!]}. Someone has to change that on ${r.name} first (Settings ▸ Nodes ▸ Paired devices).`
          : tunnel && r.transport === "cloudflare"
            ? `It only ever uses this address. If ${r.name}'s tunnel got a new hostname, type just that; if it made a new address, paste all of it.`
            : "It only ever uses this address. The pairing stays."}
        {tunnel && !makes && r.transport !== "cloudflare" && ` ${r.name} shows the address when Cloudflare Tunnel is picked for this machine there.`}
      </div>
    </div>
  );
}

function FindNodes({ act }: { act: (b: Record<string, unknown>) => Promise<(NodesInfo & { found?: FoundNode[] }) | null> }) {
  const [found, setFound] = useState<FoundNode[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [target, setTarget] = useState<{ host: string; port: string; transport: NodeTransport | "" } | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  async function look() {
    setLooking(true);
    setMsg(null);
    const out = await act({ action: "discover" });
    setFound(out?.found ?? []);
    setLooking(false);
  }
  async function pair() {
    if (!target) return;
    setMsg(null);
    const out = await act({ action: "pair", host: target.host, port: Number(target.port) || 8792, transport: target.transport, code });
    if (out?.self) {
      setMsg("Paired.");
      setTarget(null);
      setCode("");
      setFound(null);
      void queryClient.invalidateQueries({ queryKey: [main.nodeProjects.route] });
    }
  }
  return (
    <Section title="FIND NODES" icon={Radar} top
      desc="Machines with pairing open: on this local network (they announce themselves only while pairing), and on your tailnet. One on Cloudflare Tunnel isn't announced: use By address."
      info="On the other machine, open pairing first: Settings ▸ Nodes ▸ Pair a new device, or `mystical pair` in its terminal. Then find it here and type the code it shows. The code also proves the machine that answers is that one: a device pretending to be it on the same Wi-Fi fails.">
      <div style={CARD}>
        <Row first label="LOOK AROUND" desc={looking ? "Asking the network and the tailnet (a few seconds)…" : found && !found.length ? "Nothing found. Is a code open on it, for the network you're both on?" : undefined}>
          <MiniBtn primary disabled={looking} onClick={() => void look()}>FIND</MiniBtn>
          <MiniBtn onClick={() => setTarget({ host: "", port: "8792", transport: "" })}>BY ADDRESS</MiniBtn>
        </Row>
        {(found ?? []).map((f) => (
          <Row key={`${f.host}:${f.port}`} label={(f.name || f.host).toUpperCase()}
            desc={`${NETWORK_LABEL[f.transport]} · ${f.host}:${f.port}${f.paired ? " · paired already" : f.pairing === false ? " · pairing closed" : ""}`}>
            <MiniBtn disabled={f.pairing === false} onClick={() => setTarget({ host: f.host, port: String(f.port), transport: f.transport })}>PAIR…</MiniBtn>
          </Row>
        ))}
        {target && (
          <div style={{ marginTop: 12, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input placeholder="address, or https://…" value={target.host} aria-label="Address" style={{ ...input, flex: "1 1 140px" }}
              onChange={(e) => setTarget({ ...target, host: e.target.value.trim() })} />
            {!/^https:/i.test(target.host) && <input placeholder="port" value={target.port} aria-label="Port" style={{ ...input, flex: "0 0 70px" }}
              onChange={(e) => setTarget({ ...target, port: e.target.value.replace(/\D/g, "") })} />}
            <input placeholder="XXXX-XXXX-XXXX-XXXX" value={code} aria-label="Pairing code" autoFocus style={{ ...input, flex: "1 1 190px", fontFamily: "'JetBrains Mono',monospace", letterSpacing: 2 }}
              onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === "Enter" && void pair()} />
            <MiniBtn primary disabled={!target.host || code.replace(/\W/g, "").length < 16} onClick={() => void pair()}>PAIR</MiniBtn>
            <MiniBtn onClick={() => setTarget(null)}>CANCEL</MiniBtn>
          </div>
        )}
        {msg && <div style={note} role="status">{msg}</div>}
      </div>
    </Section>
  );
}
