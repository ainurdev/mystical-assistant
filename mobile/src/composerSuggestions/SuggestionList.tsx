/* Over the message field: what the word at the caret could be, and one row that asks the desktop.

   Words this chat already used are offered by themselves. Everything else is on the desktop and is asked
   for by a press on a row that says what is asked, where. A press on a suggestion puts it in the message;
   it never sends. The list closes by its cross, by Android's Back, or when the word is done.

   Typing comes first: the list is worked out after the letter is drawn, and a plain word gets its row
   only after a rest, so ordinary writing doesn't make the chat jump. */
import { memo, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, BackHandler, ScrollView, View } from "react-native";
import {
  askFor, chatWords, codeLike, createSuggester, gateOf, optionsFrom, readSpot, sayAsk, sayFound, sayOption, sayWhy,
  type ChatView, type ComposerSuggestions, type DraftOwner, type Option, type Spot, type WordRow, type WordTurn,
} from "../../../shared/composerSuggestions/index.ts";
import { CoveredCtx, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";
import type { SuggestBox } from "./box";

export interface SuggestionListProps {
  /** createComposerSuggestions({ link }), once for the app, outside render. */
  engine: ComposerSuggestions;
  /** The open chat's Snapshot, and its session. */
  now: ChatView & { readonly rows: readonly WordRow[]; readonly turn: WordTurn };
  session: DraftOwner;
  box: SuggestBox;
  /** Their names, for what is said. */
  desktop: string;
  project: string;
}

const REST_MS = 900;
/** The word that is being typed, while it goes on: one with another start in the same place is another word. */
const wordKey = (s: Spot | null): string => (s ? `${s.k}/${s.text.slice(0, s.from)}/${s.k === "word" ? s.word.slice(0, 3) : ""}` : "");

const Row = memo(function Row({ option, onTake }: { option: Option; onTake: (o: Option) => void }) {
  const { c, theme } = useLook(), said = sayOption(option);
  return (
    <Tap label={said.label} hint="Puts it in your message. Nothing is sent" onPress={() => onTake(option)}
      style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 5, borderRadius: theme.radius.m }}>
      <Txt mono size={14} color={c.txb} lines={3}>{option.put}</Txt>
      <Txt size={12.5} color={c.txm} lines={2}>{said.about}</Txt>
    </Tap>
  );
});

export function SuggestionList({ engine, now, session, box, desktop, project }: SuggestionListProps) {
  const { c, theme, height, scale } = useLook();
  const suggester = useMemo(() => createSuggester({ engine, chat: session, box }), [engine, session, box]);
  const typed = useSyncExternalStore(box.subscribe, box.get), look = useSyncExternalStore(suggester.subscribe, suggester.get);
  const gate = gateOf(now), key = gate?.key ?? "", mine = typed !== null && typed.text === now.draft.text;
  const spot = useDeferredValue(useMemo(() => (mine && typed ? readSpot(typed) : null), [mine, typed]));
  // The caret of a suggestion that went in, set once the field has its new text.
  const caret = useRef<{ text: string; at: number } | null>(null);
  useEffect(() => {
    const to = caret.current;
    if (!to) return;
    caret.current = null;
    if (to.text === now.draft.text) box.field.current?.setSelection(to.at, to.at);
  }, [now.draft.text, box]);

  const at = wordKey(spot), [shut, setShut] = useState<string | null>(null), [rested, setRested] = useState<string | null>(null);
  const gateNow = useRef(gate);
  useEffect(() => { gateNow.current = gate; });
  // At once, not after the deferred word: an answer for the letters before must not be shown under these.
  useEffect(() => { suggester.now(gateNow.current, mine && typed ? readSpot(typed) : null); }, [suggester, typed, mine, key]);
  useEffect(() => () => suggester.drop(), [suggester]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") { engine.pause(); suggester.drop(); } });
    return () => sub.remove();
  }, [engine, suggester]);
  useEffect(() => { if (shut !== null && shut !== at) setShut(null); }, [shut, at]);
  const word = spot?.word ?? "";
  useEffect(() => {
    if (!at || !word) return;
    const t = setTimeout(() => setRested(`${at}/${word}`), REST_MS);
    return () => clearTimeout(t);
  }, [at, word]);

  const wanted = !!spot && !!gate && shut !== at && (spot.k === "command" || word.length >= 3 || word.includes("/"));
  const { id: turnId, state: turnState } = now.turn;
  const words = useMemo(() => (wanted && spot?.k === "word" ? chatWords(now.rows, { id: turnId, state: turnState }) : []), [wanted, spot, now.rows, turnId, turnState]);
  const found = look?.state === "found" && look.key === key ? look.found : null;
  const options = useMemo(() => (wanted && spot ? optionsFrom(spot, words, found) : []), [wanted, spot, words, found]);
  const could = wanted && gate ? askFor(spot, gate) : null, ask = could && typeof could === "object" ? could : null, why = typeof could === "string" ? could : null;
  const more = !found || found.left.includes("most") || (found.ask.k === "folder" ? ask?.k !== "folder" || ask.head !== found.ask.head : ask?.k !== found.ask.k);
  const open = wanted && (!!look || options.length > 0 || (!!could && (spot.k === "command" || codeLike(word) || rested === `${at}/${word}`)));

  const said = !open || !gate ? "" : look?.state === "looking" ? `Looking on ${desktop}…` : look?.state === "why" ? sayWhy(look.why, look.ask.k, project, desktop)
    : found ? sayFound(found, options.length, project) : why && !options.length ? sayWhy(why, spot.k === "command" ? "commands" : "folder", project, desktop) : "";
  // Only what came of a press is read out, and once: not again for every letter that follows.
  const result = useRef("");
  useEffect(() => { result.current = said || `${options.length} found`; });
  useEffect(() => { if (look && look.state !== "looking") AccessibilityInfo.announceForAccessibility(result.current); }, [look]);

  const close = () => { suggester.drop(); setShut(at); }, closing = useRef(close), covered = useContext(CoveredCtx);
  useEffect(() => { closing.current = close; });
  useEffect(() => {
    if (!open || covered) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { closing.current(); return true; });
    return () => sub.remove();
  }, [open, covered]);

  const take = useRef<(o: Option) => void>(() => undefined), [onTake] = useState(() => (o: Option) => take.current(o));
  useEffect(() => { take.current = (o) => {
    const put = gate && spot ? suggester.take(gate, spot, o) : null;
    if (!put) return;
    caret.current = { text: put.text, at: put.caret };
    // The word is whole now. A folder isn't: the next press may look in it.
    if (o.kind !== "folder") setShut(at);
  }; });
  if (!open || !gate) return null;
  return (
    <View testID="suggestions" style={{ flexShrink: 1, marginBottom: 6, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.l, backgroundColor: c.panel2, overflow: "hidden" }}>
      {/* Never so tall that the field leaves the screen: it scrolls, and a finger on it keeps the keyboard. */}
      <ScrollView keyboardShouldPersistTaps="always" persistentScrollbar style={{ flexShrink: 1, flexGrow: 0, maxHeight: Math.min(height * 0.26, 168 * Math.min(scale, 1.5)) }} contentContainerStyle={{ padding: 3 }}>
        {options.map((o) => <Row key={o.key} option={o} onTake={onTake} />)}
        {!!said && <Txt size={13} lead={1.4} color={c.txm} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>{said}</Txt>}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", ...(options.length || said ? { borderTopWidth: 1, borderTopColor: c.line } : {}) }}>
        {ask && more && look?.state !== "looking" ? (
          <Tap label={sayAsk(ask, project, desktop)} hint="Asks that desktop once" onPress={() => { if (spot) void suggester.look(gate, spot, ask); }}
            style={{ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 6 }}>
            <Icon name="search" size={16} color={c.acc} />
            <Txt size={13.5} w="600" color={c.acc} style={{ flexShrink: 1 }}>{sayAsk(ask, project, desktop)}</Txt>
          </Tap>
        ) : <View style={{ flex: 1 }} />}
        <IconButton icon="x" size={18} label="Close the suggestions" onPress={close} />
      </View>
    </View>
  );
}
