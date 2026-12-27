/* What the self-check says, from what is known. Pure, so appChecks.check.ts runs it under Node.

   Each fact says how old it is: true now, last known, or not known. "Now" is short, and needs a phone
   that is on a network and a desktop whose last word was an answer. A cause is named only where a
   desktop or this phone itself showed it. Of silence it says that it is silence, in the words the
   connection sheet uses for it (pairing/words.ts). */
import type { Feature, Problem, RefusalWhy, Transport } from "../../../shared/node/index.ts";
import { LEVEL, linkWords, NET, over, type Words } from "../pairing/words.ts";
import { gone, type Evidence, type Noted, type Service } from "./book.ts";

export type PhoneNet = "off" | "wifi" | "mobile" | "other" | null;
/** From expo-network's state. Null: not known. */
export function phoneNet(s: { type?: string; isConnected?: boolean }): PhoneNet {
  if (s.type === undefined || s.type === "UNKNOWN") return null;
  return s.type === "NONE" || s.isConnected === false ? "off" : s.type === "WIFI" ? "wifi" : s.type === "CELLULAR" ? "mobile" : "other";
}

export interface Line { name: string; value: string; sub?: string }
/** Which of the outcomes below it is, for the support summary: a word of this list and nothing a desktop sent. */
export type Code = "works" | "answers" | "down" | "silent" | "fault" | "app_old" | "answered_before" | "failed_before" | "offline" | "unchecked" | Exclude<Problem["kind"], "refused"> | RefusalWhy;
export interface Report {
  code: Code;
  /** In a few words, for its row. */
  line: string;
  tone: "ok" | "warn" | "err" | "quiet";
  /** What is so, and what a person can do. No times in it: it is read out whenever it changes. */
  words: Words;
  facts: Line[];
}
export interface Paired { id: string; name: string; via?: Transport }
export interface Here { now: number; net: PhoneNet; system: "ios" | "android" }

/** The lists are read every 10 s while the app is in front; past three of those, an answer is history. */
export const FRESH_MS = 30_000;
const fresh = (at: number, now: number) => now - at < FRESH_MS && at - now < 2_000;
function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  return at - now >= 2_000 ? "at a time this phone's clock can't place" : min < 1 ? "less than a minute ago" : min < 60 ? `${min} min ago` : min < 2880 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`;
}

const EXTRA: Record<Feature, string> = { run_key: "Knows a message it already got", run_wait: "Sends progress as it happens", gzip: "Compresses its answers", run_target: "Can keep a message to one place", send_only_if: "Can check that the chat, its settings and a page's HTML are still what you reviewed", queue_rows: "Can hold a waiting message to one place" };
const SERVICE: Record<Service, string> = { runs: "Running", down: "Not answering", silent: "No whole answer", fault: "Answers with an error" };

export function desktopReport(m: Paired, e: Evidence = {}, here: Here): Report {
  const { name } = m, { now, net } = here, link = e.link, up = link?.value === "ok";
  const trouble = link && link.value !== "ok" ? link.value : null, over_ = !!trouble && gone(trouble);
  const live = up && net !== "off" && fresh(link.at, now);
  const current = (n: Noted<unknown> | undefined) => !!n && live && fresh(n.at, now);
  const age = (n: Noted<unknown>) => (current(n) ? undefined : `Last known, ${ago(n.at, now)}`);
  const join = (...x: (string | undefined | false)[]) => x.filter(Boolean).join(". ") || undefined;
  const none = over_ ? "Ended with the pairing" : "Not known yet";
  const said = e.said, s = said?.value, service = e.service;

  const facts: Line[] = [
    { name: "Pairing", value: over_ ? "Ended" : up ? "Paired" : "Saved on this phone",
      sub: over_ ? undefined : up ? age(link) : said ? `${name} last accepted it ${ago(said.at, now)}` : `${name} hasn't confirmed it since the app started` },
    { name: "Connects over", value: m.via ? NET[m.via] : "Not known", sub: !link ? "Not tried since the app started" : up ? (live ? "Answers" : `Last answered ${ago(link.at, now)}`) : over_ ? undefined : `Last tried ${ago(link.at, now)}` },
    { name: `Mystical on ${name}`, value: service ? SERVICE[service.value] : none, sub: service && age(service) },
    { name: "Version", value: s ? s.version ?? "It doesn't say" : none, sub: said && join(age(said), s!.version === null && `Look at it on ${name}`, s!.appTooOld && "It needs a newer version of this app") },
    { name: "Supports", value: !s ? none : s.perDevice ? "A connection of its own for each device" : "One connection setting for all devices",
      sub: said && join(age(said), s!.features.length ? s!.features.map((f) => EXTRA[f]).join(". ") : "It lists no extras. The app works without them", !s!.perDevice && "Update Mystical there to use Cloudflare Tunnel") },
    { name: said && !current(said) ? "This phone could" : "This phone may", value: s ? LEVEL[s.level].can : none, sub: said && join(age(said), LEVEL[s!.level].more.replace(/\.$/, "")) },
  ];
  const say = (code: Code, line: string, tone: Report["tone"], words: Words): Report => ({ code, line, tone, words, facts });

  if (trouble && over_) return say(trouble.kind === "refused" ? "unpaired" : "not_paired", "Pair it again", "err", linkWords(trouble.kind === "refused" ? { kind: "refused", why: "unpaired", message: "" } : { kind: "not_paired", message: "" }, name, undefined));
  if (net === "off") return say("offline", "This phone is offline", "warn", { title: "This phone has no network", body: `So it can't tell how ${name} is. Connect the phone first, then check again.` });
  if (!link) return say("unchecked", "Not checked yet", "quiet", { title: "Not checked yet", body: `Nothing was asked of ${name} since the app started.` });
  if (trouble && !fresh(link.at, now)) return say("failed_before", `Didn't work ${ago(link.at, now)}`, "quiet", { title: "It didn't work before", body: "That is a while ago now, so this phone can't say how it is. Check again to know." });
  if (trouble) {
    const at = m.via && { transport: m.via, host: "", port: 0 };
    const words = linkWords(trouble.kind === "refused" ? { kind: "refused", why: trouble.why ?? "signature", message: "" } : { kind: trouble.kind, message: "" }, name, at);
    return trouble.kind === "unreachable" ? say("unreachable", "Can't reach it", "err", { ...words, steps: reach(m, here) }) : say(trouble.kind === "refused" ? trouble.why ?? "signature" : trouble.kind, "Needs a look", "err", words);
  }
  if (s?.appTooOld) return say("app_old", "Update this app", "err", { title: "This app is too old for it", body: `${name} no longer speaks this app's version. Update the app on this phone.` });
  if (!live) return say("answered_before", `Last answered ${ago(link.at, now)}`, "quiet", { title: "It answered before", body: "That is a while ago now, so this phone can't say how it is. Check again to know." });
  if (service && current(service) && service.value !== "runs") return say(service.value, "Answers, but isn't ready", "warn", {
    title: `${name} answers, but not its chats`,
    body: service.value === "down" ? `This phone gets in, and the part of Mystical with the chats doesn't answer there. It may still be starting, or it may have stopped. This phone can't tell which.`
      : service.value === "silent" ? "This phone gets in, but the list of projects didn't arrive. The desktop may be busy, or the connection broke off. This phone can't tell which."
        : "This phone gets in, but the desktop answered its list of projects with an error.",
    steps: ["Wait a minute, then check again.", `If it stays like this, look at Mystical on ${name}. This app can't start or restart it.`] });
  if (!service || !current(service)) return say("answers", "Answers", "ok", { title: `${name} answers`, body: "Whether its chats are ready isn't known yet. Check again to know." });
  return say("works", "Works", "ok", { title: "Works", body: `${name} answers this phone, and so does the part with its chats.` });
}

/** What to look at after silence, in the order that costs least. */
function reach({ name, via }: Paired, { net, system }: Here): string[] {
  const awake = `See that ${name} is awake and that Mystical runs there.`;
  switch (via) {
    case "lan": return [net === "mobile" ? `This phone is on mobile data. Join the network ${name} is on.` : `See that this phone is on the same network as ${name}.`,
      system === "ios" ? "On this iPhone, open Settings, Privacy & Security, Local Network and see that Mystical is on. The app can't see that itself."
        : "If this phone's settings list a local network permission for Mystical, see that it's on. The app can't see that itself.", awake];
    case "tailscale": return [`See that Tailscale is on here and on ${name}.`, awake];
    case "cloudflare": return [awake, `On ${name}, see that its tunnel is on and has the same hostname.`, "After a failure this phone waits up to a minute before it really tries again."];
    default: return [awake];
  }
}

export type Vault = "ok" | "broken" | "erasing" | "failed";
/** This phone itself. `lan`: a desktop answered over the local network just now. */
export function phoneReport(o: { version: string | null; vault: Vault; paired: number | null; lan: boolean } & Pick<Here, "net" | "system">): Line[] {
  const { version, vault, paired, net, system } = o;
  return [
    { name: "App version", value: version ?? "Not known" },
    { name: "Network", value: net === null ? "Not known" : net === "off" ? "None" : net === "wifi" ? "Wi-Fi" : net === "mobile" ? "Mobile data" : "Connected", sub: net === "off" ? "Connect this phone, then check again" : undefined },
    { name: "Saved pairings", value: vault !== "ok" ? "Can't be opened" : paired === null ? "Reading…" : paired === 0 ? "None" : paired === 1 ? "1 desktop" : `${paired} desktops`,
      sub: vault !== "ok" ? "Unlock the phone. Settings, Paired desktops has what to do next" : undefined },
    // Neither system's answer is read. On Android it depends on the build too: React Native's debug one declares
    // ACCESS_LOCAL_NETWORK and asks for it from Android 17 on, its release one does neither.
    { name: "Permissions", value: o.lan ? "Local network works" : "Local network: not known",
      sub: o.lan ? `A desktop just answered over ${over("lan")}` : `Only matters for a desktop on the local network. ${system === "ios" ? "iPhone doesn't tell an app whether it's on: see Settings, Privacy & Security, Local Network"
        : "If this phone's settings list a local network permission for Mystical, it has to be on"}` },
  ];
}

/** Whether some desktop answered over the local network just now. */
export const lanNow = (machines: readonly Paired[], all: Readonly<Record<string, Evidence>>, { now, net }: Pick<Here, "now" | "net">): boolean =>
  net !== "off" && machines.some((m) => { const l = all[m.id]?.link; return m.via === "lan" && l?.value === "ok" && fresh(l.at, now); });
