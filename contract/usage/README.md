# Usage on the phone

The Usage tab beside a chat: `mobile/src/usage` (screen), `shared/usage` (client, memory, words),
`contract/usage` (the desktop's recorded answers, mock, checks). Nothing outside these three
folders was changed.

## What it asks, and what that costs

| Part | Route (GET, under `/node/api/`) | Level | Can make the desktop ask a provider |
|---|---|---|---|
| Context | `sessions?project=` | work | no |
| Tokens and time | `sessions/<id>/meter`, else `sessions/<id>/breakdown` | work | no |
| Week | `report`, `report?back=1` | admin | no |
| Limits | `provider-usage` | admin | **yes**, for each reading over 5 minutes old |

There is no route that returns only the kept limits. So `limits` takes `{ asked: true }`, the tab
calls it only from its button, and the button's text says who may be contacted. It is never called
on opening, on coming back, on a timer or as a retry. The desktop's own `usage` and `accounts`
routes can cause the same reads: don't call those for a figure either.

`answers.json` holds what the real gate and handlers answered at 89bc66d1, with the number of
provider reads each caused. Record it again with
`python3 contract/usage/real_answers.py <checkout> --write`; it runs in a temporary home with the
network, processes and provider readers replaced. Building the chat list can run the desktop's
`claude mcp list` when its tool list is out of date. That checks MCP servers, isn't a usage read,
and the app's own chat list already causes it.

## How the app wires it

`mobile/src/shell/`: `App.tsx` makes one book on the guarded `link`, `UsageTab.tsx` is the tab, `figures.ts` says when it may
show anything, `usage.check.ts` runs it over the app's own link.

- **One book for the app.** `fresh` forgets with every unpairing and new pairing, before anything else is read.
- **`followAccess`** hands the book what the lists learn: a lower level at once, and a refusal, a removed phone or another
  machine at the address as a reason to forget. The tab then says why instead of its figures. It stays so over a silence after it,
  until the lists were let in again; silence alone shuts nothing. `whileLetIn` keeps every request in until then, and drops late answers.
- **Nothing is read by itself when access is back** or was raised: a tap asks, or opening the tab anew.
- A teammate's chat, and one nobody can place, has no usage beside it, also not the desktop's.
- **Never `node.link`.** That one is bare, and `quiet.check.ts` fails when anything but `quietLink` gets it. The guard lets every route of this tab through; it never needed `accounts` or `state`.
- **`machine` is the whole record** from the sidebar's data, not an id and a name. Its `state` marks shared figures as last known while the desktop isn't online, and closes a review when it says "removed".
- `names` is optional: project key to name, for that desktop only.
- The compact point is read anew when the tab opens and when the app comes back. The page that changes it opens from the Session tab.
- It keeps nothing on disk, needs no new dependency, has no text field. Its one screen is the share review, where Android back is Cancel; otherwise back stays the shell's.

## Sharing the week

"Share as a table" opens a review with the exact text. Only "Share this text" there opens the system's
sheet, with that text and nothing else. It holds one desktop's week on screen: dates, desktop name, when it
was read, and every project's number, name, time, chats and turns, also those folded on screen. Two of
the same name are told apart by their number. A name shaped like a path or an address reads "Unnamed
project". Figures that may be old say LAST KNOWN in the review and in the text. The review closes, with
nothing shared, when the desktop, week, figures, names or access change, on forgetting, and when the
app or tab is left. What the person has shared can't be called back.

## Development mock

In `src/dev/mock.tsx` only: `addUsage(world)`, in any order with the other parts' `add…`. Settings there shows how many accounts a
real desktop would have asked. `scripts/check-production.mjs` fails on a release that holds this mock.

## Limits of what the desktop says

- How much a chat's model holds isn't in any answer. See the next part for what its context is drawn against.
- The split by kind is the desktop's estimate. Permission waits count as tool time.
- Only Claude chats with a log have the split. Others have finished turns; tokens nobody reported read "Not known".
- An older desktop without a route: the part says so. It is never filled with zeros or with another part's figures.
- The week is the desktop's Monday to Sunday. In a week with a clock change, "today" and the marked hour can be an hour off after it.
- No price: the desktop shows none, because a list price isn't what a subscription is charged.
- Not here: compacting, picking a model or account, and managing providers. Other parts own them.

## The bar isn't a compact point

`ctx_window` in a chat's row is what the desktop's meter counts to. When the saved `autocompact` is a number it is that number, also after the
chat went to an agent or a machine that doesn't use it. Else it is `CONTEXT_WINDOW`, which the desktop calls "Display only": Claude is never told.
So the tab calls a number the chat's compact point only when its turns are started with it:

| The row | The tab says |
|---|---|
| Claude, here, a number the desktop takes and its meter agrees with | "About 87%", "This chat is set to compact at 150,000 tokens". The bar warns from 75% |
| Claude, here, `"auto"` or `null` | The tokens. The bar is the desktop's display scale, says so, and never warns. Claude decides when to compact |
| Another agent, with an old number | The tokens, no bar. The number is still saved and its turns don't use it |
| Runs on another machine, or a copy from one | The same, for that machine |
| Anything not said plainly: a teammate's chat, a turn that runs on another agent now, a missing field | The tokens, and that it isn't known |

A turn that runs now keeps the point it started with, so one changed meanwhile holds from the next.

## Checks

```sh
tsc -p contract/usage/tsconfig.json
node --test contract/usage/usage.check.ts
python3 contract/usage/real_answers.py <checkout of 89bc66d1>   # compares, writes nothing
```

On the emulator, with the mock:

1. Open Studio's long chat, Usage. The chat and week show, `providerReads` is 0. Put the app away and back, pull another tab and return: still 0.
2. Tap "Read limits from Studio": 3 reads. Tap again within 5 minutes: still 3, and Codex now shows "Used up".
3. "Studio doesn't answer", then away and back: the figures stay, marked "Last known". No read is added.
4. Studio to Work: limits and week go. To Run: everything goes. Take the phone off its list: everything goes, with the reason.
5. Laptop's figures differ from Studio's for the same account number. "Another machine answers for Laptop": its figures go, Studio's stay.
6. Forget Studio and pair it again: the limits ask for a tap again.
7. Largest text and display size, light and dark: nothing cut off, hours stack under the day.
8. TalkBack: each row is one stop with its figure and unit; the week switch reads as radio buttons; a day in the hour grid is one stop.
9. Android back from the tab goes to the chat.
10. "Share as a table": the review comes, no system sheet yet. Every project is in it, with a number and no folder path. Cancel, then Android back in a second try: both close it and no sheet opens.
11. Open it again, "Share this text": the system sheet shows the reviewed text. Close the sheet without picking an app. The tab is as before and no review is open.
12. With the review open, press Home and return: it is closed, and the tab says nothing was shared.
13. "Studio doesn't answer", away and back, "Share as a table": the review and the text say LAST KNOWN.
14. Review with the largest text and in TalkBack: the whole text scrolls, both buttons stay in reach, each line is one stop, and the tab behind can't be reached.
15. Context, on Studio: "Split the basket rules" says that no compact point is set and that the bar is Studio's display scale. "Tidy the reading list" says 150,000 and is red. "Fix the wind arrow" (Codex) and "Listed from another machine" have no bar and say that their old number isn't used.
16. On Laptop, "Try the new checkout" is on Auto at 960K: the bar is nearly full and not red, and nothing says that it is about to compact.
17. Move "Tidy the reading list" to Codex and open the tab again: the 150,000 is "still saved from before", with no bar.
