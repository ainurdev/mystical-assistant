# Provider accounts on the phone

The "Providers and accounts" page of one paired desktop: `mobile/src/providers` (screens),
`shared/providers` (client, memory, words), `contract/providers` (the desktop's recorded answers,
mock, checks). No dependency was added. In the app it opens from a desktop's settings
(`mobile/src/shell/Agents.tsx`), and `mobile/src/shell/providers.check.ts` runs it with the rest.

It covers AGT-01, the status part of AGT-03, and what AGT-04 can say of an account. Chats still run
on the desktop, and every sign-in stays there.

## What it asks

Everything takes the access "Everything" (`admin`). Paths are under `/node/api/`.

| Route | Used for | Reaches a provider |
|---|---|---|
| GET `council/settings` | Every account, whether it can work, and why not | no |
| POST `accounts` `{action: "enable" \| "disable", slot}` | One added Claude login on or off | no |

`council/settings` is the review council's list, and the only route that names every account without
anything secret. It answers from what the desktop knows already.

**It isn't a pure read.** Until a desktop has saved its reviewers once, asking for them writes the
starting ones to its database for good (`council.py settings()`, `first_read` in `answers.json`): the
login new chats start on, and the first Codex account. Nothing at the desktop's start does it, and no
route tells whether it was done. So opening the page, looking again and coming back to the app ask
only `/node/info`. The accounts are read after a person has seen what it can save, and that the
accounts' names come along, and agreed. That yes is for one desktop and ends when the page or the app
is left, the pairing ends or the desktop shuts the phone out; what was read goes with it. Nothing else
reads them: not opening the page, coming back to the app or a change that was refused. Reads after the
first save nothing. If the desktop's data is put back to before that, a later one can save again.

**What arrives, and what the app keeps.** Traced at `89bc66d1`:

| | Reaches the phone | Reaches a screen or the app's memory |
|---|---|---|
| POST `accounts`, on or off | `{ok: true}`, a fixed sentence, or a failure's text | `{ok: true}` or nothing |
| GET `council/settings` | Review settings with project names; per account its key, state and name. A login's own email comes up to its @. **A name somebody typed comes as it was typed**, so it can be an email | Key, state, whether reviews use it, and a name that is no more than a name |
| Either, on an unexpected failure | The type and text of the exception (`_safe500`), which can name a path there | That it failed |

An account's **key** is its place in a list, no credential: `claude:` and its number, or an agent's name and the id the
desktop made up for it (`a_` and eight random characters, `acp_agents.py add_account`; nothing after the colon for the
agent's own login). A saved API key and its masked ends stay out: `council.py _who` takes an account's label only.

No email the desktop keeps, sign-in, link, key or command is put in either answer, and by reading the
source none of the failures on these two paths carries one. That is a reading, not a proof for every
failure there can be. A name that looks like an email, a link, a key or a command, or that hides or
turns text around, is dropped where it arrives (`shared/providers/guard.ts`). It has crossed the
network then, which is why the page says so before the first read. Nothing of either is stored or logged.

## Never asked, and why

`answers.json` has the proof under `tells`, made with an invented link and key.

- **GET `accounts`** holds the link of a sign-in that is under way and whole emails, and makes the
  desktop ask each login's provider for its usage.
- **GET `acp/agents`** holds the first and last characters of saved API keys, and commands. The app's
  older `controls().agents()` in `shared/node/controls.ts` does ask it. That isn't this part's to change.
- **GET `profiles`** can hold deny rules, which are free text and may be commands. So a review says
  what happens to every profile on a login, and links to Profiles instead of listing them.
- `acp/test`, `acp/login`, `acp/accounts`, and every other `accounts` action start something, carry a
  secret, delete a login or can't be reviewed.

## What a phone can't change, and why

**Automatic switching** (Ask, Auto, Wait), **the fallback order** and **which logins take part** can
be written, but only GET `accounts` shows what they are. `switching_is_unseen` records that nothing
else a phone reads changes with them. A review couldn't show what they are now, and `order` replaces
the whole list. So the page says so and gives the steps on the desktop. A desktop route with only
`slot`, `auto_switch`, `order` and `default_policy` would be enough to add them.

Other agents' accounts have no on/off switch in Mystical. The machine's own login (number 1) can't be
turned off there either.

## A change

1. A tap reads who answers, the access and every account, then opens the review.
2. The review names the desktop with the start of its id, the login with its number, before and after,
   whom it holds for, and what happens to chats, queued prompts, limits, reviews and conversations.
   Every change takes a second yes, because messages can go to another account than the person thinks of.
3. The button reads all of it again. A difference in any Claude login stops it: nothing is sent.
4. One request goes. Then the accounts are read back, because the desktop also says yes when saving failed.

A lost answer is "not known". Nothing is sent again, and nothing else on that desktop can be changed
from here until the person looks, or says they will check there. Leaving the app or closing the page
ends a review and holds back a request that hasn't gone out yet. So does losing access, also when it
comes back. Unpairing closes the client.

What off does, from the bridge's own functions (`rests_on`):

| | While login 2 is off |
|---|---|
| New message in a chat, project or profile set to it | Refused |
| New chat where nobody picked a default | The first profile on a login that is on, signed in or not |
| Queued prompt set to it by hand | Its chat's own login, else the machine's own. Refused if the chat is set to login 2 |
| Turn cut off by a restart | The same |
| Chat waiting for login 2's limit to reset | **Still goes on with login 2**, unless the chat was moved |
| At a usage limit | No chat is moved to it or offered it |
| Conversations, its sign-in, running turns, other desktops | Not touched |

The phone can't see which prompts wait, or what each would go to, so it says that it can't.

A login that has neither an email nor a given name can't be turned off or on from the phone. Nor can one
whose name isn't shown, or that shares its name with another login there.

## Wiring it into the app

One book for the app, beside `createDesktops`:

```tsx
import { createProvidersBook } from "../../shared/providers/index.ts";
import { ProvidersPage } from "./providers";

const providers = createProvidersBook(node.link);
// In `fresh`, where desktops.clear(id) is called:
if (id === null) providers.forgetAll(); else providers.forget(id);
// In `watchStanding`: the lists heard first that this phone may not see that desktop now.
providers.deny(id, problem);
```

It opens from the settings sheet (`HubLinks.more` of `mobile/src/settings`):

```tsx
more: [{ key: "providers", label: "Providers and accounts", sub: "Logins, and turning one off", onOpen: openProviders }]

{at && <ProvidersPage machine={at} book={providers} links={{ profiles, usage }} onClose={() => setAt(null)} />}
```

- The page is a `Modal`. A link that opens a sheet has to be drawn above it: close this page first.
- `links.profiles` and `links.usage` get the desktop's id. Leave one out and its row isn't drawn.
- Key it by the desktop's id if the machine can change while it is open.
- The app's `quietLink` refuses `accounts`. It lets one request through, once: the body that `commit` permits
  right before it sends (`shared/providers/guard.ts`). Of both answers it hands on only what the client reads.
- `links.usage` is there in the app only while a chat of that desktop is open: what accounts have left stands in that chat's
  Usage tab, which asks the providers only from its own button.
- A change without an answer holds "wait" and the next limit of the chats there (#132) and a new Butler (#118), until it is
  settled on this page and can't arrive any more: 4 minutes, kept through a restart in #74's holds, without the login
  (`mobile/src/shell/waits.ts`). No other login change goes there either. Keeping a chat stopped stays free.
- The accounts are in memory only. It drops a desktop's accounts when that desktop refuses the phone, lowers
  its access, or another machine answers.

## Development mock

In `src/dev/mock.tsx` only, after the world is made, in any order with the others: `addProviders(world)`.
Add `"addProviders"`, `"MockProviders"` and `"build key"` to `MOCK` in `scripts/check-production.mjs`,
so a release holding the mock fails.

## Checks

```sh
node --test contract/providers/providers.check.ts
tsc -p contract/providers/tsconfig.json
python3 -B contract/providers/real_answers.py <a checkout of 89bc66d1>
```

The last one runs the real gate and handlers in a temporary home with invented accounts, and compares
them with `answers.json`; `--write` records them again. Processes and connections raise and are counted.

## Limits

- No route takes a version. A change made there between the last read and the write isn't noticed.
- **Which account a login is can't be known here.** The desktop sends its given name, else its email up
  to the @. Another account signed in under the same number (RE-LOGIN, or a removal and a new login)
  looks the same when those words are the same, and always when it has a given name. That can happen
  before or during a review. Each review says it, and its second yes is about it.
- "Signed in" on a Claude login means the desktop holds a sign-in and no chat was refused on it. It
  isn't tested. For other agents it is how the last test or turn ended.
- An account the desktop never tried reads "Not signed in", as there.
- What an agent can do in a chat has no route per provider. The page points to the chat.
- The states are read from the desktop's own sentences. One this app doesn't know is "Not known",
  is never shown as it came, and can't be switched.
- The signature and certificate checks are the native module's: neither the mock nor the recorded
  answers prove them.

## On an emulator

0. Settings, Studio, Providers and accounts: it asks before reading. Close, open, press Home and return:
   it still asks.
1. The page says that names come along. Agree: thirteen accounts. Login 5 has no name shown and no switch, and 6 and 7, both "team", have none.
   Close it or press Home and return: it asks again, and nothing was read meanwhile. "Writes that left this phone" stays empty.
2. work (login 2), review, Cancel; again. The button stays off until the second yes. Turn it off. It says Off. Turn it on again.
3. Lose the next reply, turn login 2 off: "No answer came". Look. One write is listed.
4. With a review open press Home and return: the review is gone and the page says nothing was sent.
5. With a review open set Studio to Work, then press the button: nothing is sent and the accounts go.
6. "Studio doesn't answer", Look again: the accounts stay with their time, and the review button is off.
7. Laptop at Everything also has a "work (login 2)": its review names Laptop, and says that no other login is ready. Its login 3 is off and has no name: no switch.
8. "Another machine answers for Laptop": its accounts go. Studio's stay.
9. Take the phone off Studio's list, or unpair: the accounts go, with the reason.
10. Automatic switching and fallback order: the reason and the desktop steps, and nothing to press.
11. TalkBack and VoiceOver: each account is one stop with its state; the result is announced; Android's
    Back goes one page at a time. Largest text on a 320-point screen, light and dark. On a hardware
    keyboard the buttons after a review's text can be reached.
