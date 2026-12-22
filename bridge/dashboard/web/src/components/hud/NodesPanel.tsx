import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Laptop, Network, Radar, ShieldCheck } from "lucide-react";
import { api } from "../../api";
import { main, queryClient } from "../../lib/queries";
import {
  LEVEL_LABEL, REACH_LABEL, lidLine, settingsNode,
  type FoundNode, type NodeAccess, type NodeLevel, type NodeLid, type NodeReach, type NodesInfo,
} from "../../lib/nodes";
import { CARD, MiniBtn, Row, Section, Segmented, Switch } from "./SettingsModal";

/* SETTINGS ▸ NODES (bridge/node_api.py): this machine as a node other devices run chats on,
   and the nodes this machine paired with. With the page's machine switcher on a node, every
   read and write here is that node's own (lib/nodes viaNode): its access answers, its paired
   devices, its pairing code. */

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
  const q = useQuery(main.nodes());
  const set = (d: NodesInfo) => queryClient.setQueryData(main.nodes().queryKey, d);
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

export function NodesPanel({ onOpenNode }: { onOpenNode: (id: string) => void }) {
  const { data, error, set } = useNodes();
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const remote = settingsNode();

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setFail(null);
    try {
      const out = await api.nodesAction(body);
      if (out.self) set(out);
      return out;
    } catch (e) {
      setFail(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <div style={err} role="alert">{error.message}</div>;
  if (!data) return <div style={note}>reading…</div>;
  return (
    <>
      <ThisMachine info={data} busy={busy} act={act} remote={!!remote} />
      {fail && <div style={err} role="alert">{fail}</div>}
      <PairedDevices info={data} act={act} />
      {!remote && <Remotes info={data} act={act} onOpenNode={onOpenNode} />}
      {!remote && <FindNodes act={act} />}
    </>
  );
}

function ThisMachine({ info, busy, act, remote }: {
  info: NodesInfo; busy: boolean; remote: boolean;
  act: (b: Record<string, unknown>) => Promise<unknown>;
}) {
  const me = info.self;
  const a = me.access;
  const [name, setName] = useState(me.name);
  useEffect(() => setName(me.name), [me.name]);
  const now = useNow(!!me.pairing || !!me.revert);
  const put = (patch: Partial<NodeAccess>) => void act({ action: "access", access: patch });
  return (
    <Section title={remote ? "THAT MACHINE" : "THIS MACHINE"} icon={Laptop}
      desc={remote
        ? "That machine's own answers. A change to how it's reached undoes itself after a minute unless you confirm it from here, so a wrong answer can't lock you out."
        : "Whether other devices can run chats on this machine. Every default is the safest answer."}
      info="A chat runs an agent on this machine as its user, and whoever drives the chat approves its commands: any paired device, a guest's too, can have it run commands here. The levels limit what a device reaches directly (files, settings), not what its agent can do. The node port is TLS on this machine's own certificate. A device pairs once with a 16-character code shown here, and every request after that is signed with the secret pairing gave it. Local network means private addresses only and nothing from Tailscale; Tailscale means only addresses on your tailnet.">
      <div style={CARD}>
        <Row first label="NAME" desc="What other devices call it.">
          <input value={name} onChange={(e) => setName(e.target.value)} style={{ ...input, flex: "0 1 200px" }} aria-label="Machine name" />
          <MiniBtn disabled={busy || !name.trim() || name === me.name} onClick={() => void act({ action: "rename", name })}>SAVE</MiniBtn>
        </Row>
        <Row label="REACHABLE FROM" desc={a.reach === "off" ? "No port is open." : `Port ${a.port}, TLS.`} />
        <Segmented<NodeReach> options={(["off", "lan", "tailscale", "both"] as NodeReach[]).map((v) => ({ value: v, label: REACH_LABEL[v].toUpperCase() }))}
          value={a.reach} onPick={(reach) => put({ reach })} />
        {a.reach !== "off" && (
          <>
            <Row label="WHO CAN PAIR" desc={a.who === "mine" ? "Only your own devices." : "Your devices, and guests you give a code to. A guest only runs chats, on this machine's logins."} />
            <Segmented<"mine" | "invited"> options={[{ value: "mine", label: "ONLY MINE" }, { value: "invited", label: "MINE + GUESTS" }]}
              value={a.who} onPick={(who) => put({ who })} />
            <Row label="A NEW DEVICE OF YOURS CAN" />
            <Segmented<NodeLevel> options={(["run", "work", "admin"] as NodeLevel[]).map((v) => ({ value: v, label: LEVEL_LABEL[v].toUpperCase() }))}
              value={a.level} onPick={(level) => put({ level })} />
            <Row label="MANAGED FROM ANOTHER DEVICE" desc="For a machine with no screen: the first of your devices to pair gets everything, settings and accounts included.">
              <Switch on={a.managed} onClick={() => put({ managed: !a.managed })} label="Managed from another device" />
            </Row>
            {me.lid && <LidRow lid={me.lid} busy={busy} remote={remote} act={act} />}
          </>
        )}
        <Row label="TELEGRAM ON THIS MACHINE" desc="Its own bot and Mini App. Off on a node another machine drives: that machine pings you, and the Mini App would open a public tunnel here. Takes effect at the next start.">
          <Switch on={a.telegram !== false} onClick={() => put({ telegram: a.telegram === false })} label="Telegram on this machine" />
        </Row>
        {me.revert && (
          <Row label="CONFIRM THE CHANGE" desc={`Undoes itself in ${left(me.revert.until, now)} unless you confirm it.`}>
            <MiniBtn primary disabled={busy} onClick={() => void act({ action: "confirm" })}>CONFIRM</MiniBtn>
          </Row>
        )}
        {a.reach !== "off" && (
          <Row label="PAIR A DEVICE" desc={me.pairing ? undefined : "Shows a code for 10 minutes. On the other device: Settings ▸ Nodes ▸ FIND NODES."}>
            {me.pairing
              ? <MiniBtn disabled={busy} onClick={() => void act({ action: "pairing_close" })}>CLOSE</MiniBtn>
              : <>
                  <MiniBtn primary disabled={busy} onClick={() => void act({ action: "pairing_open" })}>MY DEVICE</MiniBtn>
                  {a.who === "invited" && <MiniBtn disabled={busy} onClick={() => void act({ action: "pairing_open", kind: "guest" })}>A GUEST</MiniBtn>}
                </>}
          </Row>
        )}
        {me.pairing && (
          <div style={{ marginTop: 10, padding: "10px 12px", border: "1px solid color-mix(in srgb, var(--acc) 30%, transparent)" }}>
            {me.pairing.code
              ? <div style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t15)", letterSpacing: 3, color: "var(--txb)" }}>{me.pairing.code}</div>
              : <div style={note}>The code shows on that machine's own screen, or with <code>mystical pair</code> there.</div>}
            <div style={note}>Good for {left(me.pairing.until, now)}, once.{me.fingerprint ? ` Certificate ${me.fingerprint.slice(0, 16)}…` : ""}</div>
          </div>
        )}
        {me.cert_error && <div style={err}>{me.cert_error}</div>}
        {me.warning && <div style={{ ...err, whiteSpace: "pre-line" }} role="note">{me.warning}</div>}
      </div>
    </Section>
  );
}

/* A MacBook only (bridge/node_lid.py). Its first switch-on puts up macOS's own password prompt on
   that Mac, and the POST waits for it; through the node port it's refused instead: nobody at that
   Mac's screen would see the prompt. */
function LidRow({ lid, busy, remote, act }: {
  lid: NodeLid; busy: boolean; remote: boolean;
  act: (b: Record<string, unknown>) => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  async function turn(on: boolean) {
    if (busy) return;
    setAsking(on && !lid.ready && !remote);
    await act({ action: "lid", on });
    setAsking(false);
  }
  return (
    <>
      <Row label="AWAKE WITH THE LID CLOSED" desc={lidLine(lid, remote, asking)}
        info="macOS sleeps a MacBook when its lid closes, whatever app asks it to stay up: only turning sleep off altogether (pmset disablesleep) beats the lid. This turns it off only while the Mac is plugged in and other devices can reach it, and back on on battery, when the node port closes, when Mystical stops, and within two minutes if Mystical stops answering. The one-time step is a sudoers rule that lets this account run pmset -a disablesleep 0 and 1 without a password, and nothing else.">
        {lid.on && !lid.ready && !remote && <MiniBtn primary disabled={busy} onClick={() => void turn(true)}>SET UP</MiniBtn>}
        <Switch on={lid.on} onClick={() => void turn(!lid.on)} label="Awake with the lid closed" />
      </Row>
      {lid.error && <div style={err} role="alert">{lid.error}</div>}
    </>
  );
}

function PairedDevices({ info, act }: { info: NodesInfo; act: (b: Record<string, unknown>) => Promise<unknown> }) {
  const peers = info.self.peers;
  if (!peers.length) return null;
  return (
    <Section title="PAIRED DEVICES" icon={ShieldCheck} top desc="Devices that can reach this machine, and what each may do.">
      <div style={CARD}>
        {peers.map((p, i) => (
          <Row key={p.id} first={i === 0} label={p.name.toUpperCase()}
            desc={`${p.kind === "guest" ? "Guest" : "Yours"} · ${LEVEL_LABEL[p.level]}${p.seen ? ` · seen ${new Date(p.seen * 1000).toLocaleString()}` : ""}`}>
            {p.kind !== "guest" && (
              <select value={p.level} aria-label={`What ${p.name} can do`} style={{ ...input, flex: "0 1 190px" }}
                onChange={(e) => void act({ action: "peer_level", id: p.id, level: e.target.value })}>
                {(["run", "work", "admin"] as NodeLevel[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
              </select>
            )}
            <MiniBtn danger onClick={() => void act({ action: "peer_remove", id: p.id })}>REMOVE</MiniBtn>
          </Row>
        ))}
      </div>
    </Section>
  );
}

function Remotes({ info, act, onOpenNode }: {
  info: NodesInfo; act: (b: Record<string, unknown>) => Promise<unknown>; onOpenNode: (id: string) => void;
}) {
  // ADDRESS: a node whose local-network address changed (a new DHCP lease after a
  // sleep, a move) keeps its pairing; the certificate pinned at pairing still has to match.
  const [moving, setMoving] = useState<{ id: string; host: string; port: string } | null>(null);
  if (!info.remotes.length) return null;
  return (
    <Section title="NODES" icon={Network} top desc="Machines this one paired with. A chat can run its turns on any of them.">
      <div style={CARD}>
        {moving && (
          <div style={{ marginBottom: 10, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input value={moving.host} aria-label="New address" autoFocus style={{ ...input, flex: "1 1 140px" }}
              onChange={(e) => setMoving({ ...moving, host: e.target.value.trim() })} />
            <input value={moving.port} aria-label="New port" style={{ ...input, flex: "0 0 70px" }}
              onChange={(e) => setMoving({ ...moving, port: e.target.value.replace(/\D/g, "") })} />
            <MiniBtn primary disabled={!moving.host} onClick={() => void act({ action: "remote_update", id: moving.id, host: moving.host, port: Number(moving.port) || 8792 })
              .then((out) => { if (out) setMoving(null); })}>SAVE</MiniBtn>
            <MiniBtn onClick={() => setMoving(null)}>CANCEL</MiniBtn>
          </div>
        )}
        {info.remotes.map((r, i) => (
          <Row key={r.id} first={i === 0} label={r.name.toUpperCase()}
            desc={`${r.online ? "● online" : r.refused ? "✕ removed this device: pair again, or remove it here" : "○ not answering"} · ${r.transport === "lan" ? "local network" : "Tailscale"} · ${r.host}:${r.port}${r.level ? ` · ${LEVEL_LABEL[r.level]}` : ""}`}>
            {r.level === "admin" && <MiniBtn disabled={!r.online} onClick={() => onOpenNode(r.id)}>SETTINGS</MiniBtn>}
            {!r.online && !r.refused && <MiniBtn onClick={() => setMoving({ id: r.id, host: r.host, port: String(r.port) })}>ADDRESS</MiniBtn>}
            <MiniBtn danger onClick={() => void act({ action: "remote_remove", id: r.id })}>REMOVE</MiniBtn>
          </Row>
        ))}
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

function FindNodes({ act }: { act: (b: Record<string, unknown>) => Promise<(NodesInfo & { found?: FoundNode[] }) | null> }) {
  const [found, setFound] = useState<FoundNode[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [target, setTarget] = useState<{ host: string; port: string; transport: "lan" | "tailscale" | "" } | null>(null);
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
      desc="Machines with pairing open: on this local network (they announce themselves only while pairing), and on your tailnet."
      info="On the other machine, open pairing first: Settings ▸ Nodes ▸ PAIR A DEVICE, or `mystical pair` in its terminal. Then find it here and type the code it shows. The code also proves the machine that answers is that one: a device pretending to be it on the same Wi-Fi fails.">
      <div style={CARD}>
        <Row first label="LOOK AROUND" desc={looking ? "Asking the network and the tailnet (a few seconds)…" : found && !found.length ? "Nothing found. Is pairing open on it, and its access answer set?" : undefined}>
          <MiniBtn primary disabled={looking} onClick={() => void look()}>FIND</MiniBtn>
          <MiniBtn onClick={() => setTarget({ host: "", port: "8792", transport: "" })}>BY ADDRESS</MiniBtn>
        </Row>
        {(found ?? []).map((f) => (
          <Row key={`${f.host}:${f.port}`} label={(f.name || f.host).toUpperCase()}
            desc={`${f.transport === "lan" ? "local network" : "Tailscale"} · ${f.host}:${f.port}${f.paired ? " · paired already" : f.pairing === false ? " · pairing closed" : ""}`}>
            <MiniBtn disabled={f.pairing === false} onClick={() => setTarget({ host: f.host, port: String(f.port), transport: f.transport })}>PAIR…</MiniBtn>
          </Row>
        ))}
        {target && (
          <div style={{ marginTop: 12, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input placeholder="address" value={target.host} aria-label="Address" style={{ ...input, flex: "1 1 140px" }}
              onChange={(e) => setTarget({ ...target, host: e.target.value.trim() })} />
            <input placeholder="port" value={target.port} aria-label="Port" style={{ ...input, flex: "0 0 70px" }}
              onChange={(e) => setTarget({ ...target, port: e.target.value.replace(/\D/g, "") })} />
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
