/* The body of a desktop's own sheet: whether it answers, what it lets this phone do, the one address
   this phone uses, and forgetting it. What only the desktop can change is said, never offered. */
import { useEffect, useSyncExternalStore } from "react";
import { Button, Group, Label, PickRow } from "../sidebar";
import { Acts, Body, Fact, Field, Note, Outcome, Steps, useShield, type Shield } from "./bits";
import type { Connection } from "./connections";
import type { Pairing } from "./pairing";
import { ADDRESS_HINT, allowed, allowSteps, fieldWords, LEVEL, lets, linkWords, moveWords, NET, NETS } from "./words";

export interface DesktopConnectionProps {
  pairing: Pairing;
  nodeId: string;
  /** Its name as the lists have it, until it answers here. */
  name: string;
  /** "Pair again": opens the pairing sheet. */
  onPair: () => void;
  /** What else goes with it, such as words not saved yet. */
  loses?: string | null;
  shield?: Shield;
}

export function DesktopConnection({ pairing: { connections }, nodeId, name: listed, onPair, loses, shield }: DesktopConnectionProps) {
  const all = useSyncExternalStore(connections.subscribe, connections.get);
  const c = all[nodeId] ?? connections.at(nodeId);
  useEffect(() => { connections.opened(nodeId); return () => connections.closed(nodeId); }, [connections, nodeId]);
  useShield(shield, c.edit?.net === "cloudflare");
  const name = c.node?.name ?? listed, at = c.node?.endpoint, ok = c.link === "ok", asking = c.link === "asking" || c.link === "unasked";
  const trouble = typeof c.link === "object" ? c.link : null, gone = !!trouble && (trouble.kind === "not_paired" || (trouble.kind === "refused" && trouble.why === "unpaired"));
  const may = c.said && LEVEL[c.said.info.level];
  const again = () => void connections.check(nodeId);

  return (
    <Body>
      {trouble && !c.edit && (
        <Outcome tone={gone ? "warn" : "err"} words={linkWords(trouble, name, at)}>
          <Acts>
            {gone ? <Button primary label="Pair again" onPress={onPair} /> : <Button primary label="Try again" onPress={again} />}
            {!gone && at && <Button label="Change address" onPress={() => connections.edit(nodeId)} />}
          </Acts>
        </Outcome>
      )}
      {ok && c.moved && <Outcome tone="ok" words={{ title: "Address saved", body: `${name} answered there and showed the same certificate. The pairing is the same.` }} />}

      <Label>This phone</Label>
      <Group>
        <Fact first name="Connection" value={ok ? "Connected" : asking ? "Asking…" : gone ? "Ended" : "Not connected"} />
        {at && <Fact name="Connects over" value={NET[at.transport]} sub={at.transport === "cloudflare" ? at.host : `${at.host}, port ${at.port}`} />}
      </Group>
      {at && !gone && (c.edit ? <Change id={nodeId} name={name} c={c} connections={connections} />
        : !trouble && <Acts><Button label="Change address" onPress={() => connections.edit(nodeId)} /></Acts>)}

      {!gone && <Label>{`Set at ${name}`}</Label>}
      {gone ? null : c.said && may ? (
        <Group>
          <Fact first name={ok ? "Lets this phone in over" : "When it last answered, it let this phone in over"} value={allowed(c.said)}
            sub={c.said.perDeviceNetwork ? undefined : "Update Mystical there to set each device by itself, or to use Cloudflare Tunnel."} />
          <Fact name={ok ? "This phone may" : "This phone could"} value={may.can} sub={may.more} />
        </Group>
      ) : <Note>{asking ? "Asking…" : "Not known until it answers."}</Note>}
      {!gone && <Note>{`This app can't change these. On ${name}, open Settings, Nodes, Paired devices.`}</Note>}

      <Label>Forget this desktop</Label>
      {c.forget && c.forget !== "failed" ? (
        <Outcome tone="warn" words={{ title: `Forget ${name} on this phone?`, body: `This erases its key, its address and the chats kept here. ${loses ? `${loses} ` : ""}${gone ? "" : `${name} keeps this phone on its list. `}To connect again you need a new code.` }}>
          <Acts>
            <Button primary label={c.forget === "busy" ? "Forgetting…" : "Forget it"} disabled={c.forget === "busy"} onPress={() => void connections.forget(nodeId)} />
            <Button label="Keep it" disabled={c.forget === "busy"} onPress={() => connections.askForget(nodeId, false)} />
          </Acts>
        </Outcome>
      ) : (
        <>
          <Note>{gone ? "This erases what this phone still keeps of it." : `This erases it from this phone only. To end this phone's access, remove it on ${name}, under Paired devices. That also stops the turns in chats this phone started there.`}</Note>
          {c.forget === "failed" && <Outcome tone="err" words={{ title: "It wasn't erased", body: "This phone couldn't open its secure storage. Unlock the phone and try again." }} />}
          <Acts><Button label={`Forget ${name}`} disabled={!!c.edit?.busy || c.node === null} onPress={() => connections.askForget(nodeId, true)} /></Acts>
        </>
      )}
    </Body>
  );
}

function Change({ id, name, c, connections }: { id: string; name: string; c: Connection; connections: Pairing["connections"] }) {
  const e = c.edit!, now = c.node?.endpoint.transport, inTunnel = e.net === "cloudflare" && now === "cloudflare";
  const old = !!c.said && !c.said.perDeviceNetwork, blocked = !!c.said && !lets(c.said.info.network, e.net);
  return (
    <>
      <Label>Connect over</Label>
      <Group radio label={`Connect to ${name} over`}>
        {NETS.map((n, i) => <PickRow key={n} first={!i} on={n === e.net} label={NET[n]} disabled={e.busy || (n === "cloudflare" && old)} onPress={() => connections.edit(id, n)}
          sub={n === "cloudflare" && old ? `${name} needs a newer Mystical for this` : n === now ? "Used now" : c.said && !lets(c.said.info.network, n) ? `${name} didn't allow it when it last answered` : undefined} />)}
      </Group>
      {blocked && <><Note>{`${name} has to allow this first:`}</Note><Steps steps={allowSteps(name, e.net)} /></>}
      <Field label={inTunnel ? "New hostname or private address" : e.net === "cloudflare" ? "Private address" : "Address"} value={e.text} disabled={e.busy} onChange={(t) => connections.type(id, t)}
        hint={inTunnel ? "A temporary tunnel gets a new hostname when the desktop restarts. The hostname alone is enough then. If the desktop made a new address, enter all of it." : ADDRESS_HINT[e.net]}
        secret={e.net === "cloudflare" ? !inTunnel || /\/node\/|#/.test(e.text) : /https:|#/.test(e.text)}
        wrong={e.wrong && fieldWords(e.wrong, e.net, inTunnel && !/\/node\/|#/.test(e.text))} onDone={() => void connections.move(id)} />
      {e.failed && <Outcome tone="err" words={moveWords(e.failed, name, e.net)} />}
      <Acts>
        <Button primary label={e.busy ? "Checking…" : "Check and save"} disabled={e.busy} onPress={() => void connections.move(id)} />
        <Button label="Cancel" disabled={e.busy} onPress={() => connections.cancel(id)} />
      </Acts>
      <Note>{`This changes the address on this phone only. It is saved once ${name} itself answers there.`}</Note>
    </>
  );
}
