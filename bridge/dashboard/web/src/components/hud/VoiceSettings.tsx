import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge, KeyRound, Mic, Network, Send, ShieldAlert } from "lucide-react";
import { api, type DictationNode, type DictationSettings, type DictationSpent, type DictationState } from "../../api";
import { queryClient, settings } from "../../lib/queries";
import { chord } from "../../lib/chord";
import { capsOf, isMac } from "../../lib/shortcuts";
import { talkConflict } from "../../lib/holdgesture";
import { askConfirm } from "../ui/Ask";
import { CARD, MiniBtn, Row, Section, Switch } from "./SettingsModal";
import "../../voice.css";

/* SETTINGS ▸ Voice: speaking into the message box on your own ElevenLabs key (bridge/dictation.py).
   The key is shown by its last four characters only; the limits are the bridge's to hold. */

const usd = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : `about $${n.toFixed(2)}`);
const mins = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 6) / 10} min`);
const put = (d: DictationState) => queryClient.setQueryData(settings.dictation().queryKey, d);

const ANYONE = "Mystical doesn't recognise who is speaking. Any voice the microphone picks up can do this: someone else in the room, a video, a call.";
export const WARN = {
  voice_questions: { title: "Let a voice answer questions?", text: `${ANYONE} Keeping this off is recommended.` },
  voice_permissions: { title: "Let a voice give permission?", text: `${ANYONE} A permission can let an agent run commands or change files on this computer. Keeping this off is recommended.` },
};

export function VoiceSettings() {
  const q = useQuery({ ...settings.dictation(), retry: false });
  const [error, setError] = useState<string | null>(null);
  const d = q.data;
  if (!d) {
    const old = (q.error as { status?: number } | null)?.status === 404;
    return <div className={q.error ? "ma-set-err" : "ma-set-note"} role="status">
      {old ? "The bridge is running older code than this dashboard. Restart the bridge to use voice input." : q.error ? q.error.message : "reading…"}</div>;
  }
  const save = async (set: Partial<DictationSettings>, confirm: string[] = []) => {
    setError(null);
    try { put(await api.setDictation(set, confirm)); return true; }
    catch (e) { setError((e as Error).message); return false; }
  };
  const flip = (k: "enabled" | "live" | "leave_out_fillers" | "clean_up" | "telegram" | "auto_send") => <Switch on={!!d.settings[k]} onClick={() => void save({ [k]: !d.settings[k] })} label={LABEL[k]} />;
  const risky = (k: "voice_questions" | "voice_permissions") => (
    <Switch on={d.settings[k]} label={LABEL[k]} onClick={() => {
      if (d.settings[k]) { void save({ [k]: false }); return; }
      void askConfirm(`${WARN[k].title} ${WARN[k].text}`, { ok: "Turn it on", danger: true }).then((yes) => { if (yes) void save({ [k]: true }, [k]); });
    }} />
  );
  const s = d.settings;
  return (
    <div className="vs">
      {error && <div className="ma-set-err" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <KeySection d={d} />
      {d.nodes && <OtherKeys />}

      <Section title="RECORDING" icon={Mic} top desc="Hold the microphone in the message box, talk, let go. Drag up to keep it recording, left to cancel.">
        <div style={CARD}>
          <Row first label="VOICE INPUT" desc="Off, the microphone leaves the message box and Telegram voice messages aren't written out.">{flip("enabled")}</Row>
          <Row label="LIVE TRANSCRIPTION" desc={`On, the words appear while you speak (${usd(d.prices.live)} an hour). Off, the whole recording is written out when you finish (${usd(d.prices.batch)} an hour).`}
            info={<>On, the sound goes from this page straight to ElevenLabs, with a pass good for one recording. Off, it stays in this page's memory until you finish, then goes through this computer's bridge to ElevenLabs. Prices are ElevenLabs' list prices of {d.prices.as_of}; yours can differ.</>}>{flip("live")}</Row>
          <Row label="LANGUAGE" desc="Naming the language you speak is more accurate than detecting it.">
            <select className="ma-input" value={s.language} aria-label="Language" onChange={(e) => void save({ language: e.target.value })}>
              {d.languages.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </Row>
          <Row label="LEAVE OUT FILLER WORDS" desc="Sounds like “uh”, “um” and “hmm” stay out of the message box. Words with a meaning, like “so” or “you know”, always stay."
            info={<>With live transcription on, Mystical takes the sounds out itself. With it off, ElevenLabs does it too and also drops false starts. “Um” and “er” are real words in other languages, so they go from English only. A voice that gives permission is always matched on every word it said.</>}>{flip("leave_out_fillers")}</Row>
          <Row label="CLEAN UP AFTER RECORDING" desc={`When you finish, ElevenLabs edits what you said: false starts and repeated words go, punctuation and slips are fixed. It rewrites words and is experimental there, and costs ${usd(d.prices.clean_up)} an hour more. You can go back to your original words.`}
            info={<>For the message box and for Telegram voice messages, where the bot shows the edited words it runs. Names, code, commands and numbers should stay exactly as you said them, but it is an AI edit, so read it before you send. If it fails, your own words stay and nothing is sent by itself. ElevenLabs counts at least ten seconds for each stretch it edits, so many short ones cost more than the estimate.</>}>{flip("clean_up")}</Row>
          <TalkKeys keys={s.push_to_talk} save={save} />
          <Words d={d} save={save} />
          <p className="ma-set-note">What you say goes to ElevenLabs to be written out, on your account and under its terms. Mystical keeps no sound and no text of it, only how long you spoke. The words stay in your draft.</p>
        </div>
      </Section>

      {s.telegram !== undefined && (
        <Section title="TELEGRAM" icon={Send} top desc="The language, your words, filler words and clean-up above count here too.">
          <div style={CARD}>
            <Row first label="VOICE MESSAGES AS PROMPTS" desc={`On, a voice message to the bot is written out, shown in the chat and run at once, like a typed message. Off, it stays a sound file that goes with the next message.${d.key_set ? "" : " It needs an ElevenLabs key."}`}
              info={<>It counts as the recording of a whole file, whatever Live transcription says ({usd(d.prices.batch)} an hour). One you forward is written out too, but starts nothing: its text goes with your next message. Spoken words never run a bot command and never answer a permission card. They answer a question only with “Use voice to answer questions” on, and after a tap on what was heard. The sound isn't kept once it is written out.</>}>{flip("telegram")}</Row>
            <p className="ma-set-note">Everyone who can write to the bot can do this, teammates too. {d.nodes
              ? "It uses the key and limits of the machine the chat runs on, and this computer's when that machine has no key or can't be used. So a teammate's voice message in a chat on this computer counts against your key and limits here."
              : "Chats run on this computer, so their voice messages count against your key and limits here."}</p>
          </div>
        </Section>
      )}

      <Section title="LIMITS" icon={Gauge} top desc="For this computer's key, checked before each recording on it starts, for both ways of transcribing together. A recording that never reported its end counts in full.">
        <div style={CARD}>
          <Meter label="TODAY" u={d.usage.today} first />
          <Meter label="THIS MONTH" u={d.usage.month} />
          <Cap label="A DAY" value={s.daily_minutes} top={1440} fallback={d.defaults.daily_minutes!} rate={d.rate} save={(v) => save({ daily_minutes: v })} />
          <Cap label="A MONTH" value={s.monthly_minutes} top={60000} fallback={d.defaults.monthly_minutes!} rate={d.rate} save={(v) => save({ monthly_minutes: v })} />
          <Cap label="ONE RECORDING" value={s.max_seconds === null ? null : s.max_seconds / 60} top={60} fallback={d.defaults.max_seconds! / 60} rate={d.rate}
            none={`One recording still ends after ${d.ceiling_seconds / 60} minutes, so a forgotten microphone can't run on.`}
            save={(v) => save({ max_seconds: v === null ? null : Math.round(v * 60) })} />
          <p className="ma-set-note">Costs are estimates from list prices, not your bill. The quota you set on the key in ElevenLabs holds whatever happens here.</p>
        </div>
      </Section>

      <Section title="WHAT A VOICE MAY DO" icon={ShieldAlert} top desc="All off to start with: finishing a recording leaves the words in the box for you to read.">
        <div style={CARD}>
          <Row first label="AUTO-SEND" desc="Finishing a recording sends the message, along with anything already in the box. You get a second to stop it. A cancelled, cut off or empty recording is never sent.">{flip("auto_send")}</Row>
          <Row label="USE VOICE TO ANSWER QUESTIONS" desc="A microphone on question cards. It fills in what you said, and you still press the button. On Telegram, a voice reply to a question shows what it heard with a button to send it.">{risky("voice_questions")}</Row>
          {s.voice_questions && <Warn>{WARN.voice_questions.text}</Warn>}
          <Row label="USE VOICE TO GIVE PERMISSION" desc={"A microphone on permission cards. Only a whole “allow”, “allow once”, “yes, allow it”, “deny” or the like counts, for that one request. Anything lasting stays a click."}>{risky("voice_permissions")}</Row>
          {s.voice_permissions && <Warn>{WARN.voice_permissions.text}</Warn>}
        </div>
      </Section>
    </div>
  );
}

const LABEL = {
  enabled: "Voice input", live: "Live transcription", leave_out_fillers: "Leave out filler words", clean_up: "Clean up after recording", telegram: "Telegram voice messages", auto_send: "Auto-send",
  voice_questions: "Use voice to answer questions", voice_permissions: "Use voice to give permission",
};
const Warn = ({ children }: { children: ReactNode }) => <div className="vs-warn"><ShieldAlert size={14} strokeWidth={1.8} aria-hidden /><span>{children}</span></div>;

function KeySection({ d }: { d: DictationState }) {
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const account = useQuery({ ...settings.dictationAccount(), enabled: d.key_set, retry: false }).data?.account;
  const input = useRef<HTMLInputElement>(null);
  const open = editing || !d.key_set;
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  const run = async (what: string, fn: () => Promise<string>) => {
    setBusy(what); setSaid(null);
    try { setSaid({ ok: true, text: await fn() }); } catch (e) { setSaid({ ok: false, text: (e as Error).message }); }
    setBusy("");
  };
  const test = async () => { await api.testDictation(); return "It works: this key can write out speech."; };
  const store = () => void run("save", async () => {
    put(await api.setDictationKey(key));
    setKey(""); setEditing(false);
    return test().catch((e: Error) => { throw new Error(`Saved, but: ${e.message}`); });
  });
  const remove = () => void askConfirm("Remove the ElevenLabs key? Voice input stops until you add one. The key itself keeps working in ElevenLabs until you delete it there.", { ok: "Remove", danger: true })
    .then((yes) => { if (yes) void run("remove", async () => { put(await api.setDictationKey(null)); return "Removed."; }); });
  return (
    <Section title="ELEVENLABS KEY" icon={KeyRound} desc="This computer's own key, on your own ElevenLabs account. It never leaves this computer and never reaches a browser.">
      <div style={CARD}>
        <Row first label="API KEY" desc={d.key_set ? undefined : "None yet, so the microphone can't record."}>
          {d.key_set && <>
            <code className="vs-key">{d.key_hint}</code>
            <MiniBtn onClick={() => void run("test", test)} disabled={!!busy}>{busy === "test" ? "TESTING…" : "TEST"}</MiniBtn>
            <MiniBtn onClick={() => { setSaid(null); setEditing(!editing); }} disabled={!!busy}>{editing ? "KEEP IT" : "REPLACE"}</MiniBtn>
            <MiniBtn danger onClick={remove} disabled={!!busy}>REMOVE</MiniBtn>
          </>}
        </Row>
        {open && (
          <form className="vs-form" onSubmit={(e) => { e.preventDefault(); if (key.trim() && !busy) store(); }}>
            <input ref={input} className="ma-input" type="password" autoComplete="off" spellCheck={false} aria-label="ElevenLabs API key" placeholder="sk_…"
              value={key} onChange={(e) => setKey(e.target.value)} />
            <MiniBtn primary onClick={() => { if (key.trim()) store(); }} disabled={!key.trim() || !!busy}>{busy === "save" ? "SAVING…" : "SAVE AND TEST"}</MiniBtn>
          </form>
        )}
        <div role="status">{said && <div className={said.ok ? "vs-ok" : "ma-set-err"}>{said.text}</div>}</div>
        {account && <p className="ma-set-note">ElevenLabs says {account.used.toLocaleString()} of {account.limit.toLocaleString()} credits used on this account
          {account.resets ? `, starting over on ${new Date(account.resets * 1000).toLocaleDateString()}` : ""}.</p>}
        <div className="vs-how">
          <b>Make a key that can do only this</b>
          <ol>
            <li>In ElevenLabs, open Developers, then API Keys, and create a key.</li>
            <li>Restrict it and give it access to Speech to Text only.</li>
            <li>Set a credit quota on it. That is the limit that holds even if the key leaks.</li>
          </ol>
        </div>
      </div>
    </Section>
  );
}

const KEY_OF: Record<DictationNode["key"], string> = {
  own: "its own key", off: "its own key, but voice input is off there", none: "no key, so chats there use this computer's",
  no_access: "this computer's key: it doesn't give this one full access", old: "this computer's key, until Mystical is updated there",
  away: "doesn't answer now, so chats there use this computer's key",
};
/** What a chat on each paired machine records with. Their keys are set on them, never from here. */
function OtherKeys() {
  const q = useQuery({ ...settings.dictationNodes(), retry: false });
  const nodes = q.data?.nodes;
  return (
    <Section title="YOUR OTHER MACHINES" icon={Network} top desc="A chat that runs on another machine uses that machine's key and limits, and this computer's key when it has none. How you record, and what a voice may do, is always set here.">
      <div style={CARD}>
        {!nodes ? <div className="ma-set-note" role="status">{q.error ? q.error.message : "asking them…"}</div>
          : nodes.map((n, i) => <Row key={n.id} first={!i} label={n.name}><span className="vs-num">{KEY_OF[n.key]}</span></Row>)}
        <p className="ma-set-note">To set a key on one of them, open Mystical on that machine and go to Settings ▸ Voice there. A key never travels between machines.</p>
      </div>
    </Section>
  );
}

function Meter({ label, u, first }: { label: string; u: DictationSpent; first?: boolean }) {
  const part = u.cap_seconds ? Math.min(1, u.seconds / u.cap_seconds) : 0;
  const full = u.cap_seconds !== null && u.cap_seconds - u.seconds < 5;
  return (
    <Row first={first} label={label} desc={u.held > 1 ? `${mins(u.held)} of it is set aside for a recording that is still open or never reported its end.` : undefined}>
      {u.cap_seconds !== null && (
        <span className="vs-bar" data-tone={full ? "err" : u.warn ? "warn" : undefined} role="meter" aria-label={label.toLowerCase()} aria-valuemin={0}
          aria-valuemax={u.cap_seconds} aria-valuenow={Math.round(u.seconds)}><i style={{ width: `${part * 100}%` }} /></span>
      )}
      <span className="vs-num">{mins(u.seconds)}{u.cap_seconds !== null ? ` of ${mins(u.cap_seconds)}` : ", no limit"} · {usd(u.cost)}{full ? " · limit reached" : u.warn ? " · nearly there" : ""}</span>
    </Row>
  );
}

function Cap({ label, value, top, fallback, rate, none, save }: {
  label: string; value: number | null; top: number; fallback: number; rate: number; none?: string; save: (v: number | null) => Promise<boolean>;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => setText(value === null ? "" : String(value)), [value]);
  const n = Number(text), ok = text.trim() !== "" && n > 0 && n <= top;
  const commit = () => { if (value === null || n === value) return; if (ok) void save(n).then((y) => { if (!y) setText(String(value)); }); else setText(String(value)); };
  const step = top === 60 ? 0.5 : 1;
  return (
    <Row label={label} desc={value === null ? none ?? "No limit: only your ElevenLabs account and the key's quota hold it back." : `It can cost ${usd((ok ? n : value) / 60 * rate)} at most.`}>
      {value !== null && <label className="vs-cap"><input className="ma-input" type="number" min={step} max={top} step={step} value={text} aria-label={`${label.toLowerCase()}, minutes`}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} /> min</label>}
      <label className="vs-none"><input type="checkbox" checked={value === null} onChange={(e) => void save(e.target.checked ? null : fallback)} /> No limit</label>
    </Row>
  );
}

function TalkKeys({ keys, save }: { keys: string | null; save: (s: Partial<DictationSettings>) => Promise<boolean> }) {
  const [on, setOn] = useState(false);
  const [why, setWhy] = useState("");
  useEffect(() => {
    if (!on) return;
    const press = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") { setOn(false); setWhy(""); return; }
      if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key) || e.repeat) return;
      const c = chord(e), next = e.ctrlKey && !e.metaKey ? c.replace(/^Ctrl\b/, "Control") : c;
      const bad = talkConflict(next);
      if (bad) { setWhy(bad); return; }
      void save({ push_to_talk: next }).then((ok) => { if (ok) { setOn(false); setWhy(""); } });
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, [on]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Row label="PUSH TO TALK" desc={on ? <span role="status">{why || "Press the keys you want to hold. Escape keeps the old ones."}</span>
      : "Hold these keys to talk into the message box while this window has the focus. Arrow up keeps it recording, Escape cancels."}>
      {on ? <span className="vs-num" data-keycapture="">listening…</span>
        : keys ? <span className="vs-keys" aria-label={capsOf(keys, isMac())[0].join(" ")}>{capsOf(keys, isMac())[0].map((k) => <kbd key={k}>{k}</kbd>)}</span>
        : <span className="vs-num">no keys</span>}
      <MiniBtn onClick={() => { setWhy(""); setOn(!on); }}>{on ? "STOP" : "CHANGE"}</MiniBtn>
      {keys && !on && <MiniBtn onClick={() => void save({ push_to_talk: null })}>NONE</MiniBtn>}
    </Row>
  );
}

function Words({ d, save }: { d: DictationState; save: (s: Partial<DictationSettings>) => Promise<boolean> }) {
  const id = useId(), saved = d.settings.vocabulary.join("\n");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const list = text.split("\n").map((w) => w.trim()).filter(Boolean), chars = list.reduce((n, w) => n + w.length, 0);
  const changed = list.join("\n") !== saved, max = d.vocabulary_max;
  const over = list.length > max.terms || chars > max.all_chars;
  return (
    <Row label="YOUR WORDS" desc={<>
      <label htmlFor={id}>Names and terms it should get right, one on each line. This list, and nothing else of yours, goes to ElevenLabs with every recording. With any word in it a recording costs {usd(d.prices.keyterms)} an hour more.</label>
      <textarea id={id} className="ma-input vs-words" rows={Math.min(8, Math.max(3, list.length + 1))} value={text} placeholder={"Mystical\nRivendell"} spellCheck={false}
        onChange={(e) => setText(e.target.value)} />
      <span className="vs-foot">
        <span data-over={over ? "" : undefined}>{list.length} of {max.terms} words · {chars} of {max.all_chars} characters</span>
        {changed && <MiniBtn primary disabled={over} onClick={() => void save({ vocabulary: list })}>SAVE THE LIST</MiniBtn>}
        {changed && <MiniBtn onClick={() => setText(saved)}>UNDO</MiniBtn>}
      </span>
    </>} />
  );
}
