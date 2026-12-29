# Permission card details on the phone

What a waiting card shows besides its buttons: the whole command, what it does, a reason with Deny, and what only the desktop can answer. The card itself, its key, its one answer and the chat's session stay where they are (`shared/sessions/session.ts`, `mobile/src/sessions/Cards.tsx`).

| Folder | What |
| --- | --- |
| `shared/cardDetails/` | Reads a `Card` of `shared/node`. Decides nothing, sends nothing, imports no React |
| `mobile/src/cardDetails/` | The native pieces. They use only `../sidebar` and `../../../shared` |
| `contract/cardDetails/` | Made-up cards, the mock, checks, and `wiring.patch`. Never in a release |

Read from the desktop at `89bc66d1`. Nothing here asks a provider for anything: an explanation comes with the card, or it doesn't.

## Wiring

Wired in the app. `wiring.patch` stays as the list of what that took outside these folders; it was made against `bdde897b` and doesn't apply any more. Three things are different in the app:

- **Allow waits until all of the card's text was on the screen**, not only for a long command. With large text, a notice and a queue there may be room for a line or two of it. `Shell` in `Cards.tsx` watches the scroll, and says "Scroll through what is asked before you allow it." Deny never waits.
- **Helpers** show #68's `helperCard` in place of these details: what would start, where, and why it can only be denied. Nothing is filled in that the card doesn't say.
- **A list with something in it that is no card** is not read at all (`areCards` in `shared/node`), so nothing of it can be answered.

| File | Edit | Why |
| --- | --- | --- |
| `shared/sessions/session.ts` | `answerPermission(key, choice, scope?, words?)` | The reason goes with a Deny, once, and never into storage |
| | `refuse` in `answer()`: before the last look | An Allow or an answer that can't go from here never leaves, whatever the screen does |
| | `sameAsk` in the last look | `sameCard` doesn't compare the folder, the reason or the desktop's question |
| | `explainMark` in `onRun` | An explanation brings no event, so the screen never heard of it |
| | `filter(isCard)` in `setCards` | An entry that is no card ended the app |
| `shared/sessions/sessions.check.ts` | `../cardDetails/index.ts` on the list of allowed imports | |
| `mobile/src/sessions/Cards.tsx` | `useCardDetails`, `DetailsBody`, `DetailsFoot`, `Special`; `useWords` in `CardDock`; `typing` in `Shell` | A card folded when the keyboard opened, and took its own text field away |
| `mobile/src/dev/mock.tsx` | `addCardDetails(world)` and two switches | |
| `mobile/package.json`, `mobile/scripts/check-production.mjs` | One more `tsc`, three more marks | |
| `contract/cardDetails/session.check.ts` | New | Tries the session with these edits. It needs both, so it comes with the patch |

## Props

```ts
useWords(nodeId: string, ref: CardRef | undefined): Words            // where the card is picked, not in the card
useCardDetails(card: Card, desktop: string, asked: Asking, words: Words): CardParts
<DetailsBody parts={CardParts} card={Card} asked={Asking} prose={(text: string) => ReactNode} />
<DetailsFoot parts={CardParts} disabled={boolean} onTyping?={() => void} />
<Special about={Guidance} />
```

`asked` is what `asking(card)` of `shared/sessions` returns. Of `CardParts` the card's own buttons use:

- `noAllow`: text when Allow is off. `guidance` set: no Allow at all.
- `deny`, `noDeny`: the Deny button's word, and whether it is off because of its words.
- `say`: pass it as `words`. Undefined when there are none, or the agent can't take them.

## What the desktop sends, and what the card does with it

| From the desktop | On the card |
| --- | --- |
| `cmd.text` | All of it, laid out by the desktop's own rules. "As sent" shows it untouched. Over 30 rows or 3,000 characters it folds, opens over the screen, and Allow waits until its end was shown |
| `cmd.complete` false, another `input.command`, `unclear`, empty, or over 200,000 characters | Deny only, and why |
| `cmd.ask`, `reason`, `cwd`, `masked`, `argv` | As the title, or in words beside the command |
| `cmd.explain`, `explain` | "Explaining…" until it comes. Buttons work meanwhile. Shown only when its `digest` is the command's. After 75 seconds the card stops waiting |
| `explain.state` "off" or "unavailable" | That it is off, or the desktop's own note |
| No `cmd.explain` and no `explain` | No place is kept for it |
| Id `cx-…` or `acp-…`, not `gateway` | No field for a reason: these agents take yes or no, and the desktop drops the words |
| `noted` false after a Deny with words | "Denied", and that the reason may not have arrived |
| `kind: "secret"` | The key's name, why, and the steps on the desktop. No field, no button |
| A question with `computer` | Deny only. The phone can't show or stop what happens there |
| A question that asks for a key in words | Its choices only |
| `mcp__…__authenticate` | Deny only |
| `delegate`, `spawn_on_node`, or anything that looks like one | Deny only, also while an explanation loads |

Helpers: `CardDetails.helpers` says that it is such a card. `helperCard(card)` of #68 (`d256b929`) says more, and its `message` can stand above the buttons. It changes nothing here: both refuse the Allow.

The card goes back to the client as `run` gave it. Nothing here makes a copy for an answer, so #68's own look at the live card before a `gw-…` answer finds the same words, an explanation that came meanwhile included.

## Trying it

In the development app, start a chat's message with one of these words: `explain`, `longer`, `part`, `codex`, `reach`, `key`, `computer`, `signin`, `paste`, `plan`, `helpers`. The commands are text and nothing runs them.

On an emulator, light and dark, at the largest text size, with TalkBack or VoiceOver:

1. `explain`: tap Deny before the 4 seconds are over. Again, and wait: the text comes under the command, and the buttons don't move away under a finger or start over.
2. `explain`, "Say why, with a Deny", type: the card stays open above the keyboard, both buttons can be reached, Allow is off with words in the field. Deny: the words arrive once.
3. `longer`: Allow is off. Open the reader, press Android Back: only the reader closes, and Allow is still off. Scroll to the end, go back: Allow is on.
4. `explain`, open "In 15 seconds, the waiting command is another one", wait, tap: nothing is sent.
5. `key`: name, reason and steps, no field. `computer`, `signin`, `part`, `helpers`: Deny works, no Allow.
6. `codex`: no reason field. `paste`: no field to type in.
7. Type a reason, go to the background, come back: the same card finds the words again. Unpair: they are gone.
8. `npm run check:production` in `mobile/`: the marks `addCardDetails`, `SHOP_TEST_KEY` and `look at basket rule` are in the development build and in no release.

## Limits

- No Copy button: the app has no clipboard package. The text can be selected.
- A key in a reason or an answer is recognised by its form (GitHub, AWS, Slack, Stripe, JWT and so on). A password isn't, nor is a question that asks for one in unusual words.
- An explanation can be wrong. It says so and names the model.
- The desktop's lines about a key that was asked for or saved are still plain lines in the chat.
- Laying out a command is a copy of `bridge/dashboard/web/src/lib/shellview.ts`. A change there doesn't come along by itself.
