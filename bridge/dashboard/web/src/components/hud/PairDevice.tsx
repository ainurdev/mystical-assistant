import { useEffect, useRef, useState, type KeyboardEvent as KeyEv, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { CopyOnce } from "./CopyOnce";
import { api } from "../../api";
import { main, queryClient } from "../../lib/queries";
import {
  allows, cloudflareReady, inviteState, kept, LEVEL_LABEL, LIMITS, NETWORK_LABEL, PAIR_DEFAULT, pairBody, pairLevel,
  type NodeInvite, type NodesInfo, type PairDraft,
} from "../../lib/nodes";
import "./pairdevice.css";

/* PAIR A NEW DEVICE (SETTINGS ▸ NODES): how it connects, what it may do, a look at both, then a
   code that grants exactly that (bridge/node_trust.py open_pairing). Nothing is open until the
   code is made. Leaving while the code waits withdraws it; a code made elsewhere (`mystical pair`,
   a page reloaded) opens this at its last step (`invite`). The page's machine switcher sends all
   of it to the machine it is on, as with the rest of Settings. */

const STEPS = ["Connection", "Access", "Review", "Code"];
const NETWORKS: { value: PairDraft["network"]; about: string }[] = [
  { value: "lan", about: "Only on the Wi-Fi or cable this machine is on." },
  { value: "tailscale", about: "From anywhere, while both devices are on your tailnet." },
  { value: "both", about: "Either one, whichever the device uses." },
  { value: "cloudflare", about: "From anywhere, with nothing to install on it. It needs an address and the code." },
];

const clock = (until: number, now: number) => {
  const s = Math.max(0, Math.round(until - now / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60}s` : `${s}s`;
};

export function PairDevice({ info, invite, onClose }: { info: NodesInfo; invite?: NodeInvite; onClose: () => void }) {
  const [draft, setDraft] = useState<PairDraft>(PAIR_DEFAULT);
  const [step, setStep] = useState(invite ? 3 : 0);
  const [made, setMade] = useState<NodeInvite | null>(invite ?? null);
  // Its Cloudflare address, which the bridge says once: a dialog opened later on the same code has none.
  const [address, setAddress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const box = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Every 2 s while the code waits: the moment the other device pairs, this says so.
  const q = useQuery({ ...main.nodes(), refetchInterval: made ? 2000 : 10000 });
  const self = (q.data ?? info).self;
  const at = made?.id ? inviteState(self, made.id, now) : null;
  const waiting = at?.state === "waiting";

  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  // A new step, or its end, is read from its top.
  useEffect(() => { body.current?.focus(); body.current?.scrollTo(0, 0); }, [step, at?.state]);

  async function post(action: Record<string, unknown>): Promise<NodesInfo | null> {
    setBusy(true);
    setErr(null);
    try {
      const out = await api.nodesAction(action);
      queryClient.setQueryData(main.nodes().queryKey, kept(out));
      return out;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function make() {
    const out = await post(pairBody(draft));
    if (!out?.self.pairing) return;
    setNow(Date.now());
    setMade(out.self.pairing);
    setAddress(out.address ?? null);
    setStep(3);
  }
  async function leave() {
    // Not closed on a failure: the code would go on working with nothing here saying so.
    if (waiting && !(await post({ action: "pairing_close", id: made?.id }))) return;
    onClose();
  }
  const again = (to: number) => { setMade(null); setErr(null); setStep(to); };

  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); void leaveRef.current(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // Over what is on screen. The dashboard is wider than a phone's screen, and "fixed" is then
  // the whole page's width, with part of it (and the buttons) off to the side. A pinch zoom is
  // the user looking closer, so it moves nothing.
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const fit = () => {
      const el = scrim.current;
      if (!el || v.scale > 1.05) return;
      for (const [k, n] of [["x", v.offsetLeft], ["y", v.offsetTop], ["w", v.width], ["h", v.height]] as const) el.style.setProperty(`--pair-${k}`, `${n}px`);
    };
    fit();
    v.addEventListener("resize", fit);
    v.addEventListener("scroll", fit);
    return () => { v.removeEventListener("resize", fit); v.removeEventListener("scroll", fit); };
  }, []);
  // Tab stays in the dialog.
  const onTab = (e: KeyEv) => {
    if (e.key !== "Tab") return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)") ?? [])];
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge || (e.shiftKey && document.activeElement === body.current)) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
    }
  };

  // What the code on screen grants: this dialog's own pick, or the one it was opened on.
  const network = made?.network ?? draft.network;
  const level = made?.level ?? pairLevel(draft);
  const grant = `${NETWORK_LABEL[network]}. ${LEVEL_LABEL[level]}.`;
  const here = (["lan", "tailscale"] as const).filter((r) => allows(network, r) && self.addresses?.[r]).map((r) => self.addresses?.[r]);
  const go = <button type="button" className="act-alt neutral caps" onClick={() => setStep(step - 1)} disabled={busy}>Back</button>;

  let main_: ReactNode;
  let acts: ReactNode;
  if (step === 0) {
    main_ = (
      <fieldset>
        <legend>How will it connect?</legend>
        {NETWORKS.map((n) => {
          const off = n.value === "cloudflare" && !cloudflareReady(self.cloudflare);
          return (
            <label key={n.value} className="pairdev-opt">
              <input type="radio" name="pair-network" checked={draft.network === n.value} disabled={off} onChange={() => setDraft({ ...draft, network: n.value })} />
              <span><b>{NETWORK_LABEL[n.value]}</b><span>{!off ? n.about : self.cloudflare?.on ? self.cloudflare.error || "It has no address yet. Try again in a moment." : "Turn it on first: Cloudflare Tunnel, in Settings ▸ Nodes."}</span></span>
            </label>
          );
        })}
        <p className="pairdev-note">It can't get in any other way. You can change this later without pairing again.</p>
      </fieldset>
    );
    acts = <button type="button" className="act-pri caps" onClick={() => setStep(1)}>Next</button>;
  } else if (step === 1) {
    main_ = (
      <>
        <fieldset disabled={draft.manage}>
          <legend>What can it do here?</legend>
          {(["run", "work"] as const).map((l) => (
            <label key={l} className="pairdev-opt">
              <input type="radio" name="pair-level" checked={!draft.manage && draft.level === l} onChange={() => setDraft({ ...draft, level: l })} />
              <span><b>{LEVEL_LABEL[l]}</b><span>{LIMITS[l].can}.</span></span>
            </label>
          ))}
        </fieldset>
        <div className="pairdev-manage">
          <label className="pairdev-opt">
            <input type="checkbox" checked={draft.manage} onChange={(e) => setDraft({ ...draft, manage: e.target.checked })} />
            <span><b>Let it manage this Mystical</b><span>{LIMITS.admin.can}. For a machine with no screen, or your own other computer.</span></span>
          </label>
        </div>
        <p className="pairdev-note">Whoever drives a chat approves its commands, so any paired device can have commands run on this machine as its user.</p>
      </>
    );
    acts = <>{go}<button type="button" className="act-pri caps" onClick={() => setStep(2)}>Next</button></>;
  } else if (step === 2) {
    main_ = (
      <>
        <p className="pairdev-q">Check it before you make the code</p>
        <dl className="pairdev-facts">
          <dt>Connects over</dt><dd>{NETWORK_LABEL[draft.network]}, and nothing else</dd>
          <dt>Can</dt><dd>{LIMITS[level].can}</dd>
          {LIMITS[level].cant && <><dt>Can't</dt><dd>{LIMITS[level].cant}</dd></>}
          <dt>Manages this Mystical</dt><dd>{draft.manage ? "Yes" : "No"}</dd>
        </dl>
        <p className="pairdev-note">The code works once, for 10 minutes. The devices already paired keep what they have.</p>
        {self.pairing && <p className="pairdev-note">It replaces the code that is open now.</p>}
      </>
    );
    acts = <>{go}<button type="button" className="act-pri caps" disabled={busy} onClick={() => void make()}>Make the code</button></>;
  } else if (waiting && made) {
    main_ = (
      <>
        <p className="pairdev-q">{address ? "Give the other device this address and code" : "Type this code on the other device"}</p>
        {network === "cloudflare" && (address
          ? <CopyOnce text={address} label="Copy the address" />
          : <p className="pairdev-err" role="note">Its address was shown once, when the code was made. If you didn't keep it, cancel this code and make a new one.</p>)}
        <p className="pairdev-code">{made.code}</p>
        {network === "cloudflare" ? (
          <ol className="pairdev-do">
            <li>In Mystical there, open Settings ▸ Nodes ▸ Find nodes and press By address.</li>
            <li>Paste the address, all of it, and type the code.</li>
          </ol>
        ) : <ol className="pairdev-do">
          <li>{network === "lan" ? "Connect it to the local network this machine is on." : network === "tailscale" ? "Turn Tailscale on there and on this machine." : "Connect it to this local network, or turn Tailscale on in both places."}</li>
          <li>In Mystical there, open Settings ▸ Nodes ▸ Find nodes and press Find.</li>
          <li>Pick <b>{self.name}</b> and type the code.</li>
        </ol>}
        {network === "cloudflare" && self.cloudflare?.mode === "quick" && <p className="pairdev-note">This address is temporary. When Mystical restarts here, the device needs the new hostname; it stays paired.</p>}
        {here.length > 0 && <p className="pairdev-note">Not in its list? Use By address there: {here.join(" or ")}, port {self.access.port}.</p>}
        {self.fingerprint && <p className="pairdev-note">This machine's certificate starts with {self.fingerprint.slice(0, 16)}.</p>}
        {self.warning && <p className="pairdev-err" role="note">{self.warning}</p>}
        <p className="pairdev-note">It will get: {grant}</p>
        <p className="pairdev-note">Waiting for the device. The code is good for {clock(made.until, now)}.</p>
        {q.error && <p className="pairdev-err" role="alert">Can't read this machine's state now: {q.error.message}</p>}
      </>
    );
    acts = <button type="button" className="act-alt neutral caps" disabled={busy} onClick={() => void leave()}>Cancel the code</button>;
  } else if (at?.state === "paired" && at.peer) {
    main_ = (
      <div className="pairdev-end" role="status">
        <CircleCheck size={34} strokeWidth={1.6} color="var(--ok)" aria-hidden />
        <p className="pairdev-q" style={{ margin: 0 }}>{at.peer.name} is paired</p>
        <p className="pairdev-note" style={{ margin: 0 }}>{grant} Change either under Paired devices.</p>
      </div>
    );
    acts = <><button type="button" className="act-alt neutral caps" onClick={() => { setDraft(PAIR_DEFAULT); again(0); }}>Pair another</button><button type="button" className="act-pri caps" onClick={onClose}>Done</button></>;
  } else {
    main_ = (
      <div className="pairdev-end" role="status">
        <p className="pairdev-q" style={{ margin: 0 }}>{at?.state === "locked" ? "Five wrong codes were typed" : at?.state === "expired" ? "The code ran out" : "This code was withdrawn"}</p>
        <p className="pairdev-note" style={{ margin: 0 }}>Nobody was paired with it.{at?.state === "locked" ? " If that wasn't you, someone else on this network tried." : ""}</p>
      </div>
    );
    // Opened on a code made elsewhere, there is no pick here to make the same one from.
    acts = <><button type="button" className="act-alt neutral caps" onClick={onClose}>Close</button>
      {invite && made?.id === invite.id
        ? <button type="button" className="act-pri caps" onClick={() => again(0)}>Start again</button>
        : <><button type="button" className="act-alt neutral caps" onClick={() => again(0)}>Change it</button><button type="button" className="act-pri caps" disabled={busy} onClick={() => void make()}>New code</button></>}
    </>;
  }

  return createPortal(
    // A press on the page behind closes it only while there is nothing to lose.
    <div ref={scrim} className="agm-scrim pairdev-scrim" onClick={(e) => { e.stopPropagation(); if (!waiting) onClose(); }}>
      <div ref={box} className="pairdev" role="dialog" aria-modal="true" aria-labelledby="pairdev-title" onClick={(e) => e.stopPropagation()} onKeyDown={onTab}>
        <h2 id="pairdev-title">Pair a new device</h2>
        <ol className="pairdev-steps">
          {STEPS.map((s, i) => <li key={s} data-on={i <= step || undefined} aria-current={i === step ? "step" : undefined}>{s}</li>)}
        </ol>
        <div ref={body} className="pairdev-body" tabIndex={-1}>
          {main_}
          {err && <p className="pairdev-err" role="alert">{err}</p>}
        </div>
        <div className="pairdev-acts">
          {step < 3 && <button type="button" className="act-alt neutral caps" onClick={() => void leave()}>Cancel</button>}
          {acts}
        </div>
      </div>
    </div>,
    document.querySelector("[data-theme]") ?? document.body,
  );
}
