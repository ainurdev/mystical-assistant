/* The body of "Pair a desktop": which network, the address, the code, and how it ended. Address and
   code are two fields with two names, because over Cloudflare both are long and both are private. */
import { useEffect, useSyncExternalStore } from "react";
import { Button, Group, Label, PickRow } from "../sidebar";
import { Acts, Body, Fact, Field, Note, Outcome, Steps, useShield, type Shield } from "./bits";
import { isPrivate, type PairPhase } from "./pair";
import type { Pairing } from "./pairing";
import { ADDRESS_HINT, allowed, CODE_HINT, ELSEWHERE, failedWords, fieldWords, LEVEL, linkWords, NET, NETS, over, PAIR_STEPS, UNKNOWN } from "./words";

export interface PairDesktopProps {
  pairing: Pairing;
  /** "Done" after a pairing: leave the sheet. */
  onDone: () => void;
  /** Opens that desktop's connection. */
  onOpen?: (nodeId: string) => void;
  shield?: Shield;
}

export function PairDesktop({ pairing: { pair }, onDone, onOpen, shield }: PairDesktopProps) {
  const s = useSyncExternalStore(pair.subscribe, pair.get), { phase, net } = s;
  useEffect(() => { pair.opened(); return pair.closed; }, [pair]);
  useShield(shield, !!(s.address || s.code));
  if (phase.k === "paired") return <Paired phase={phase} onDone={onDone} onOpen={onOpen} onAnother={pair.restart} />;
  if (phase.k === "unknown") {
    const kept = !!(s.address && s.code);
    return (
      <Body>
        <Outcome tone="warn" words={UNKNOWN} />
        <Label>This phone is listed there with a new time</Label>
        <Note>It was paired, but this phone didn't get its key. Make a new code there. Pairing again replaces that entry.</Note>
        <Label>It isn't listed, and the code has ended</Label>
        <Note>It wasn't paired. Make a new code there.</Note>
        <Acts><Button primary label="Enter a new code" onPress={pair.restart} /></Acts>
        <Label>It isn't listed, and the code is still open</Label>
        <Note>The same code can be tried once more.</Note>
        <Acts><Button label={kept ? "Try the same code" : "Enter it again"} onPress={kept ? () => void pair.submit() : pair.restart} /></Acts>
        <Note>If you can't look at the desktop now, leave this as it is.</Note>
      </Body>
    );
  }
  const busy = phase.k === "busy", secret = net === "cloudflare" || isPrivate(s.address);
  return (
    <Body>
      <Label>Connect over</Label>
      <Group radio label="Connect over">
        {NETS.map((n, i) => <PickRow key={n} first={!i} on={n === net} label={NET[n]} disabled={busy} onPress={() => { if (n !== net) pair.setNet(n); }}
          sub={{ lan: "While both are on the same network", tailscale: "From anywhere, through your tailnet", cloudflare: "From anywhere, with nothing else on this phone" }[n]} />)}
      </Group>
      <Label>At the desktop</Label>
      <Steps steps={PAIR_STEPS[net]} />
      <Note>{ELSEWHERE}</Note>
      <Field label={net === "cloudflare" ? "Private address" : "Address"} hint={ADDRESS_HINT[net]} value={s.address} onChange={pair.setAddress} disabled={busy} secret={secret}
        wrong={s.wrong.address && fieldWords(s.wrong.address, net)} />
      <Field label="Code" hint={CODE_HINT} placeholder="XXXX-XXXX-XXXX-XXXX" value={s.code} onChange={pair.setCode} disabled={busy} code secret={isPrivate(s.code)}
        wrong={s.wrong.code && fieldWords(s.wrong.code, net)} onDone={() => void pair.submit()} />
      {phase.k === "form" && phase.failed && <Outcome tone="err" words={failedWords(phase.failed, net)} />}
      <Acts><Button primary grow label={busy ? "Pairing…" : "Pair"} disabled={busy} onPress={() => void pair.submit()} /></Acts>
      <Note>{busy ? "Closing this doesn't stop it." : `This phone connects over ${over(net)} only. It never switches by itself.`}</Note>
    </Body>
  );
}

function Paired({ phase: { node, again, hello }, onDone, onOpen, onAnother }: { phase: Extract<PairPhase, { k: "paired" }>; onDone: () => void; onOpen?: (id: string) => void; onAnother: () => void }) {
  const said = hello && "info" in hello ? hello : null, trouble = hello && !("info" in hello) ? linkWords(hello, node.name, node.endpoint) : null;
  const may = said && LEVEL[said.info.level];
  return (
    <Body>
      <Outcome tone="ok" words={{ title: `${again ? "Paired again" : "Paired"} with ${node.name}`, body: "It proved the code, and this phone remembers its certificate. Another machine can't take its place." }} />
      <Label>This pairing</Label>
      <Group>
        <Fact first name="This phone connects over" value={NET[node.endpoint.transport]} />
        {said && <Fact name={`${node.name} lets it in over`} value={allowed(said)} />}
        {may ? <Fact name="This phone may" value={may.can} sub={may.more} /> : <Fact name="This phone may" value={trouble ? "Not known yet" : "Asking…"} sub={trouble ? `${trouble.title}. It is paired all the same.` : undefined} />}
      </Group>
      {node.endpoint.transport === "cloudflare" && <Note>The address you pasted belongs to this phone alone. If it's still on your clipboard, copy something else over it.</Note>}
      <Acts>
        <Button primary label="Done" onPress={onDone} />
        {onOpen && <Button label="Connection" onPress={() => onOpen(node.id)} />}
        <Button label="Pair another" onPress={onAnother} />
      </Acts>
    </Body>
  );
}
