# The Butler on the phone

`shared/butler` holds the calls, the rules and the state. `mobile/src/butler` draws them.
`contract/butler` is a pretend Butler for development and checks, and never goes in a release.

## Hook it up

Nothing here edits the app. These are the changes its owner makes. They type-check together
against the sidebar at `84ccdf2e`, the chat at `c80bbf19` and the client at `7c414c68`.

1. **The link.** `createMystical` doesn't hand out its `NodeLink`, and the Butler's routes need it.
   Give `Parts` a `link: NodeLink | null` next to `app`: the same object for both.
2. **The engine**, once, outside render:

   ```ts
   const butlers = createButlers({ app, link, madeHere: (nodeId, chatId) => !!desktops.own({ machine: nodeId, id: chatId }) });
   ```

   `madeHere` matters at `run` only: there the desktop won't say whose chat it is, so a chat this
   phone doesn't remember is never asked about.
3. **The provider** above the shell: `<ButlersProvider butlers={butlers}>`. It pauses with the app
   and reads again when it is back.
4. **Tabs.** `useButlerTabs(nav.state.chat, base)` puts the Butler tab first, only while the open
   chat is a Butler. It must run under the provider, so in a component below it. `<SidebarShell details={tabs} …>`.
5. **`slots.chat`**: the strip above the chat. It draws nothing on an ordinary chat.

   ```tsx
   <ButlerStrip nodeId={at.ref.machine} chatId={at.ref.id}
     onOpenBoard={() => nav.openDetail(BUTLER_TAB.key)} onOpenChat={nav.openChat} />
   ```
6. **`slots.detail`**, for `tab === BUTLER_TAB.key`:

   ```tsx
   <ButlerPanel nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name}
     onOpenChat={nav.openChat} markdown={(text) => <Markdown text={text} />} />
   ```

   `markdown` is optional: without it an agent's text shows as it was written. Import `Markdown`
   from `../sessions/Markdown` (its index doesn't export it).
7. **Pins.** Where a desktop's lists are read: `const f = await butlers.find(id)`, then
   `f.state === "listed" ? sidebarPins(id, f.pins, workspaceOf) : []` into `SidebarData.butlers`.
   `not_granted` (below `admin`) sent nothing but `/node/info`. On `failed`, keep the last list only
   when the problem is `unreachable`, and show no error in the sidebar: Experimental is off on most desktops.
8. **Unpairing**: `butlers.forget(id)`.

The panel takes over Android's Back while it is one step in, then leaves it to the shell.

### The mock

```ts
import { createButlerDemo } from "../../../contract/butler/index.ts";
const { world, studio } = createButlerDemo({ paired: ["studio", "laptop", "attic"] }); // where createDemoWorld() stood
```

Same options, desktops, codes and chats as `createDemoWorld`, and the world is the same type.
Studio gets the Butler "Harbor release", Laptop a read-only one, "Checkout". To add a Butler to a
world you made yourself, put its chats in the specs and call `attachButlers(world, id, seeds, clock)`.
For switches under Settings: `studio.start(seq, prompt)`, `studio.change(seq, {…})`, `studio.away`,
`world.desktop(IDS.studio).experimental`, and `world.lose("reply", (r) => r.path.endsWith("/respond"))`.

Add `createButlerDemo`, `attachButlers`, `MockButler`, `Harbor release` and `the-desktop-itself` to
`MOCK` in `mobile/scripts/check-production.mjs`.

## Checks

```sh
tsc -p contract/butler/tsconfig.json      # strict, noUncheckedIndexedAccess
node --test contract/butler/butler.check.ts
```

## On an emulator

The mock forgets on a reload, so each of these starts from a fresh one.

1. **Pin and board.** "Harbor release" is on top of the sidebar with 2 waiting. Open it, tap the
   strip: Needs you 2, In progress 1, Waiting 1, Finished 2.
2. **Approve.** Task #1, Read and answer. The buttons are dead for a moment. Allow once. "Writes that
   left this phone" shows one `run/…/respond`. A second request comes a second later, as a new card.
3. **Question.** Task #2: Send answer is off until an option is picked.
4. **Stale.** Open #1's card, then have the desktop answer it: `world.desktop(IDS.studio).answerThere(BUTLER_IDS.publish, "deny")`. The card goes within four seconds, and no write leaves.
5. **Lost reply.** Lose the next `/respond`, then Allow once. The line says it isn't known, then what
   the chat shows. One write, never two.
6. **Background.** Open a card, press Home, come back. The card is gone, and nothing was sent.
7. **Chat and back.** Task #3, Open its chat, then "Task #3 of Harbor release" leads back.
8. **Task.** Cancel #3: a confirmation first, then Finished. Run #6 again: it waits as Not started.
9. **The rest.** Save an update as a follow-up, resolve one, note and start a recommendation (off
   while the note is unsaved), keep a Retro answer. The Retro's "Task #1 waits" has no buttons.
10. **Access.** Set Studio to `work`: read only, no follow-ups, no overlaps, no pin. Open "Checkout"
    on Laptop from its chat list: the same. Turn Experimental off: the tab says where to turn it on.
11. **Layout.** Largest text size, 320 dp wide, keyboard open on a card's text field, TalkBack through
    step 2, and Back from a card, a task and the panel.

## What it covers

| | Route | Needs |
|---|---|---|
| Pinned Butlers | `GET butlers`, `POST butler/pin` | admin |
| Board, updates, recommendations, Retro, limits | `GET butler`, `/updates`, `/recs`, `/retro` | the chat itself: work, or made here |
| Follow-ups, overlaps | `GET butler/followups`, `/overlap` | admin, or made here |
| Done, cancel, run again | `POST butler/task` | admin, or made here |
| Mark read, start, dismiss, note | `POST butler/read`, `/recs/*` | same |
| Save, resolve, defer, reopen | `POST butler/followup/*` | same |
| Start, stop, draft a Retro | `POST butler/retro/start`, `/stop`, `/item` | same |
| Allow, deny, answer | `GET run/<turn>`, `POST run/<turn>/respond` | the task's chat: admin |

`run` in the bridge's own table is lower than this on several rows. The app is stricter on purpose.

## What the routes can't do yet

Left to the desktop, and said so on screen:

- **`butler/respond` names a task and a request, not the turn.** Request ids repeat between turns.
  It isn't used. So a card of a task on a third machine, or at `run`, can't be answered on the board. Wanted: `job_id`.
- **`butler/tell`** can turn into the answer to a question nobody saw. Wanted: a mode that only messages.
- **`butler/clear`** hides whatever is finished by then. Wanted: the task ids.
- **`butler/retro/submit` and `/dismiss`** name no Retro, and a submit answers live cards. Wanted: the Retro's id, and each card's turn.
- **`butler/locks`** takes no version; **`butler/add`** no key. Designs, `butler/dismiss` (hiding a shortcut) and icons aren't here either.

Open under what is here:

- `butler/task`, `recs/start`, `recs/dismiss`, `followup/*` and `retro/item` take no version. The app
  reads again right before it writes, which leaves a gap of one round trip.
- Most board routes don't check whose Butler it is (handbook BUT-F2). The app does, the desktop should.
- No route says that a chat is a Butler, so opening any chat costs one `GET butler`, and an unpinned
  Butler can't be found from a list. Wanted: `butler: true` in the chat's row.
- `createChat` can't make a Butler. A pin has no workspace.
- A Butler's own quiet turns and between-turn cards (`GET butler?cards=`) belong to its transcript, not here.
- Nothing is pushed. The board is read every 4 seconds while it is open, every 15 under a chat.
