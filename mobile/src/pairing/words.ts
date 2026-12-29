/* What the pairing screens say, from what happened. Never a `message` from below: it can name an
   address, and the state already says what a person can do.

   The names in quotes and after "open" are the desktop's own (Settings, Nodes at 89bc66d1). Check
   them again when that page changes. */
import type { Desktop, Level, Network, PairedNode, PairProblem, Problem, Transport } from "../../../shared/node/index.ts";
import type { FieldError, PairFailure } from "./pair.ts";

export const NETS: readonly Transport[] = ["lan", "tailscale", "cloudflare"];
export const NET: Record<Transport, string> = { lan: "Local network", tailscale: "Tailscale", cloudflare: "Cloudflare Tunnel" };
export const over = (t: Transport): string => (t === "lan" ? "the local network" : NET[t]);
const ALLOWED: Record<Network, string> = { off: "Nothing, it's turned off", lan: NET.lan, tailscale: NET.tailscale, both: "Local network or Tailscale", cloudflare: NET.cloudflare };

/** An outcome: what is so, and what a person can do about it. */
export interface Words { title: string; body: string; steps?: string[] }

// ---- pairing ------------------------------------------------------------------------------

/** What to do at the desktop first. */
export const PAIR_STEPS: Record<Transport, string[]> = {
  lan: ["On the desktop, open Settings, Nodes, Pair a new device.", "Pick Local network and make the code.", "Its address is under the code, in the line about By address."],
  tailscale: ["Turn Tailscale on here and on the desktop.", "On the desktop, open Settings, Nodes, Pair a new device.", "Pick Tailscale and make the code. Its address is under the code, in the line about By address."],
  cloudflare: ["On the desktop, open Settings, Nodes and turn on Cloudflare Tunnel.", "Press Pair a new device, pick Cloudflare Tunnel and make the code.", "Copy the whole address. The desktop shows it once."],
};
/** For a desktop nobody sits at: another one can make its code. The address stays that desktop's own. */
export const ELSEWHERE = "Not at that desktop? Another desktop that manages it can make its code: open Settings there, switch to the machine you want to pair, and follow the same steps. Enter that machine's own address. This phone connects to it directly.";
export const ADDRESS_HINT: Record<Transport, string> = {
  lan: "Where the desktop is, like 192.168.1.20",
  tailscale: "Where the desktop is, like 100.101.4.2",
  cloudflare: "The whole private address, from https:// to its last character",
};
export const CODE_HINT = "16 letters and digits. It works once, for 10 minutes.";

export function fieldWords(e: FieldError, net: Transport, hostname = false): string {
  switch (e) {
    case "empty": return hostname ? "Enter the hostname." : "Enter the address.";
    case "port": return "The number after the colon isn't a port.";
    case "not_private": return `That isn't ${net === "tailscale" ? "a Tailscale" : "a local network"} address. Enter the numbers the desktop shows, not a name.`;
    case "cloudflare_shape": return hostname ? "That isn't a hostname, like desk.example.com." : "That isn't a Cloudflare address from Mystical. It starts with https:// and has /node/cf in it.";
    case "cloudflare_token": return "The end of the address is missing. Copy it again, all of it.";
    case "wrong_network": return `That address isn't on ${over(net)}. Pick the network it is on above, or enter another address.`;
    case "is_code": return "That is the code. It goes in the field below.";
    case "is_address": return "That is an address. It goes in the field above.";
    case "code_empty": return "Enter the code.";
    case "code_shape": return "A code has 16 letters and digits, and never 0, O, 1 or I.";
  }
}

export function failedWords(why: PairFailure, net: Transport): Words {
  switch (why) {
    case "unreachable": return { title: "No desktop answered. Nothing was paired.", body:
      net === "lan" ? "Check that this phone is on the desktop's network, that the address is right and that the code is still open."
        : net === "tailscale" ? "Check that Tailscale is on at both ends, that the address is right and that the code is still open."
          : "The code may have ended, the address may have been replaced, or the desktop's tunnel is down. This phone can't tell which. Look at the desktop." };
    case "closed": return { title: "That desktop has no open code for this phone.", body: `The code may have ended or been used, or it is for another network than ${over(net)}. Make a new one on the desktop.` };
    case "wrong_code": return { title: "The code doesn't match that desktop. Nothing was paired.", body: "Check the code. If it's right, the address is another desktop's. After five wrong codes the desktop closes it." };
    case "wrong_machine": return { title: "Another machine answered halfway. Nothing was paired.", body: "This phone stopped there. Check the address on the desktop, and make a new code before you try again." };
    case "address": return { title: "What answers there isn't Mystical. Nothing was paired.", body: "Check the address on the desktop." };
    case "storage": return { title: "This phone can't open its secure storage.", body: "Nothing was sent. Unlock the phone and try again." };
  }
}

export const UNKNOWN: Words = {
  title: "This phone may or may not be paired",
  body: "The desktop's last answer didn't arrive. Nothing is sent again by itself. On the desktop, open Settings, Nodes and look at Paired devices.",
};

// ---- a desktop's connection ----------------------------------------------------------------

export const allowed = (d: Desktop): string => (d.info.network ? ALLOWED[d.info.network] : "One setting for all its devices");

export const LEVEL: Record<Level, { can: string; more: string }> = {
  run: { can: "Start chats and follow them", more: "It can't see the other chats there, or open files, Git and terminals." },
  work: { can: "Read all chats, start its own, and use files, Git and terminals", more: "It can't continue chats it didn't start, or change settings." },
  admin: { can: "Everything there", more: "Every chat, files, settings and other devices' access." },
};

export const lets = (network: Network | undefined, t: Transport): boolean =>
  network === undefined || network === t || (network === "both" && t !== "cloudflare");

/** Why a desktop can't be used now. Only `unpaired` says that it removed this phone. */
export function linkWords(p: Problem, name: string, at: PairedNode["endpoint"] | undefined): Words {
  const t = at?.transport;
  switch (p.kind) {
    case "refused":
      switch (p.why) {
        case "unpaired": return { title: `${name} removed this phone`, body: "Its chats can't be reached any more. Pair again with a new code, or forget it here." };
        case "network": return { title: `${name} doesn't let this phone in${t ? ` over ${over(t)}` : " this way"}`, body: "Its owner changed that there. Change it back on the desktop, or enter an address on the network it allows now." };
        case "clock": return { title: "The two clocks are too far apart", body: `Set the time to automatic on this phone and on ${name}. They may differ by two minutes.` };
        default: return { title: `${name} didn't accept this phone's signature`, body: `If trying again doesn't help, remove this phone on ${name} and pair again.` };
      }
    case "wrong_machine": return { title: "Another machine answers at this address", body: `Nothing was sent to it. Check ${name}'s address on the desktop, then change it here.` };
    case "address": return { title: "The address needs checking", body: `What answers there isn't ${name}, so this phone stopped trying. ${t === "cloudflare" ? "Its tunnel may have a new hostname, or this phone a new address. Look on the desktop." : "Look on the desktop."}` };
    case "not_paired": return { title: "This phone isn't paired with it", body: "Pair it with a new code from the desktop." };
    case "unreachable": return { title: `Can't reach ${name}`, body:
      t === "cloudflare" ? "Its tunnel may be down or have a new hostname, or this phone's access was changed or removed there. This phone can't tell which. Nothing here is erased."
        : `It may be asleep or not on ${t ? over(t) : "this network"}, or this phone's access was changed or removed there. This phone can't tell which. Nothing here is erased.` };
    default: return { title: `${name} answered, but this app can't read it`, body: "Mystical may need an update there or here." };
  }
}

export function moveWords(kind: PairProblem["kind"], name: string, net: Transport): Words {
  const kept = "The address didn't change.";
  switch (kind) {
    case "wrong_machine": return { title: "Another machine answers there", body: `Nothing was sent to it. ${kept}` };
    case "closed": return { title: `${name} doesn't let this phone in over ${over(net)}`, body: `${kept} Allow it on the desktop first, then save again.` };
    case "address": return { title: "That address can't be used", body: `${kept} ${net === "cloudflare" ? `If ${name} never gave this phone a Cloudflare address, make one there and enter all of it.` : `What answers there isn't ${name}.`}` };
    default: return { title: `${name} didn't answer there`, body: `${kept} ${net === "lan" ? "Check that this phone is on its network." : net === "tailscale" ? "Check that Tailscale is on at both ends." : "Check that its tunnel is on, and that the address is the newest one."}` };
  }
}

/** What to do at the desktop so that it lets this phone in over `net`. */
export const allowSteps = (name: string, net: Transport): string[] => [
  `On ${name}, open Settings, Nodes, Paired devices.`,
  net === "cloudflare" ? "Pick Cloudflare Tunnel for this phone, and copy the address it shows once."
    : `Pick ${NET[net]}, or Local network and Tailscale, for this phone.`,
  "Come back here and save the address. The old way in may stop at once; the pairing stays.",
];
