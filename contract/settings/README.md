# Settings on the phone

The app's settings sheet: `mobile/src/settings` (screens), `shared/settings` (client, memory,
words), `contract/settings` (the desktop's recorded answers, mock, checks). No dependency was added.

The sheet keeps two things apart. **This phone** holds the theme, kept by the app on the phone.
**Settings of a desktop** opens a page for one paired desktop; what is changed there is changed on
that machine, for every project and everybody who uses it.

## What a phone can change on a desktop

Every route is under `/node/api/`. All of it takes the access "Everything" (`admin`).

| Setting | Route | Starts as |
|---|---|---|
| Quiet hours on or off | `notices` `{op:"prefs", patch:{quiet:{on}}}` (recorded in `contract/automations/answers.json`) | off |
| Quiet hours: from, until, let through what needs you | `notices` `{op:"prefs", patch:{quiet}}` | 22:00 to 09:00, yes |
| Minutes before you count as away (1 to 120) | `notices` `{op:"prefs", patch:{away_min}}` | 5 |
| 20 AI extras, on or off | `aifeatures` `{key, enabled}` | per switch, `EXTRAS` in words.ts |
| 2 savers: off, on trial, on | `savers` `{key, mode}` | off |
| Agents and Git, the desktop's own level | `git-level`, **read only**, see below | ask |
| Experimental | `experimental`, read only | |

A tap never changes anything. It reads who answers, this phone's access and the setting, then opens
a review. The review's button reads those three again and sends one request that names one setting.
A review can be sent once, by the pairing and access it was made under, and only as it was made. A lost answer is shown as not known: nothing is
sent again, and that one setting is blocked until the person looks or says they'll check there.

## What stays on the desktop, and why

The app says this too, under "Only on the desktop".

- **System settings** (`envsettings`, 58 rows). Its answer holds the last four characters of the bot
  token and of the dashboard token, to a read and to a save. `answers.json` has the proof, made with
  invented tokens (`envsettings_tells`). A route that returns named rows without the secret ones
  would let time limits and the like come to the phone.
- **What happens at a usage limit.** `accounts` is the only read. It also asks each login's provider
  for its usage and can carry a sign-in link.
- **The desktop's own Git level.** On that desktop it is only inherited: levels of chats, projects and tasks stay. But a chat
  that follows it and runs its turns on another machine takes it along with its next turn. There it replaces that chat's own
  level, and if the chat is a Butler there, the level of every one of its tasks, set by somebody or not, looser or stricter.
  The phone can't bound that: an archived chat isn't listed, the row here doesn't show a role there, and the role is asked
  when the turn arrives, which can be days later. So no level can be sent from here, a stricter one included. A change at the
  desktop has the same effect; the page says so. `git_scope.py` shows each step on the real functions. The levels of one chat
  and one project are `shared/gitLevels` (#117). To bring this back, the desktop would have to leave tasks' own levels alone
  for a level that only travelled, or say whom a change reaches and take a version with it.
- **Flows** (7 switches of `aifeatures`). Turning them on can start waiting ticket work at once.
- **Experimental** gives agents new tools and rewrites their files.
- Logins, MCP servers and other connections, restart, update, move, storage, workspaces, project
  settings, weather and the desktop's own look.

What each event does is in the Automations panel, under "What it sends", profiles in Profiles, limits in Usage, pairing and access in Connection. This sheet links to them.

## How the app uses it

`mobile/src/shell/App.tsx` makes one book over the guarded link and draws `SettingsHub` as its settings sheet. The
development mock adds `addSettings(world)`, after the parts whose routes it leaves alone; `check-production.mjs` looks for it in a release.

- **Another part's rows** go in the hub's `desktops` slot, above "This phone": archived chats and release notes are there. The
  slot is on the sheet itself, so what a row opens may be a page of its own.
- **`links`** are for one desktop, on its page. That page is a `Modal`, and iOS shows one at a time: the hub closes it, waits
  until it is gone, and calls the link if that desktop is still paired. `more` takes `{ key, label, sub, onOpen }`.
- **`start`** opens the sheet at a desktop's Git level, for #117's page. That page closes first.
- **What the lists hear goes for this too.** `mobile/src/shell/standing.ts` watches them, and `book.deny` drops what was read, the
  open review, and answers still on their way, when a desktop removed this phone, lowered its access, or another machine
  answers at its address. Silence afterwards, or access given back, brings nothing back: a person presses "Look again".
- The book is in memory only. A desktop's page goes with its pairing (`fresh`).

## Checks

```sh
node --test contract/settings/settings.check.ts
tsc -p contract/settings/tsconfig.json
python3 -B contract/settings/real_answers.py <a checkout of 89bc66d1>
python3 -B contract/settings/git_scope.py <a checkout of 89bc66d1> <an empty folder>
```

The third runs the real gate and handlers in a temporary home with the network and processes cut
off, and compares them with `answers.json`; `--write` records them again. The last asks how far the desktop's Git level
reaches, with invented chats on two machines, and leaves its folder behind.

## Limits

- No route takes a version. A change made on the desktop between the last read and the write is
  overwritten, for that one setting. Others are never sent along.
- The desktop doesn't say when writing its settings file failed: a switch then holds until it restarts.
- A Git level is no lock. Claude and Codex are checked before each command, any other agent by Git's own hooks, which refuse
  on Never only and can be skipped.
- Every extra's text is this app's own. A switch from a newer desktop is shown, not changed.
- The signature and certificate checks are the native module's: neither the mock nor the recorded
  answers prove them.

## On an emulator

1. Settings: change the theme, turn "Follow the phone's day and night" off and on, restart the app.
2. Studio, AI extras, Chat titles: review, change, Done. The row says Off.
3. Agents and Git: the level, whether somebody picked it, and why it is only shown. Nothing there can be pressed but Back. With
   #117, `onDesktopLevel` can open this page.
4. Lose the next reply, change a saver: "No answer came". Look. "Writes that left this phone" has one.
5. Set Studio to "work" while a review is open and press the button: nothing is sent and the page empties.
6. Turn the network off on a desktop's page: the values stay with their time and can't be changed.
7. Unpair a desktop while its page is open: the page closes.
8. TalkBack and VoiceOver: the title is read on each page, and the result is announced. Android's Back
   goes one page at a time. Largest text on a 320-point screen. The keyboard on Quiet hours.
9. A hardware keyboard, on both systems: on a review and on "Only on the desktop" the whole text can be
   read and the buttons after it reached, also at the largest text.
10. Type new quiet hours, change them on the desktop, press Review: nothing is sent, the page says what
    they are now, and Review waits for "Start from what it is now".
