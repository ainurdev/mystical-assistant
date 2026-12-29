# Agent profiles, and a chat moved to another agent

The client is [`shared/profiles/`](../../shared/profiles/index.ts), the screens are `mobile/src/profiles/`. This folder has the mock desktops and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`: `real_answers.py` runs the real gate and handlers in a temporary folder and writes `answers.json`, and the mock and client are held to that file.

```sh
node --test contract/profiles/profiles.check.ts                       # Node 24, or 22 with type stripping
tsc -p contract/profiles/tsconfig.json
python3 -B contract/profiles/real_answers.py <checkout of 89bc66d1>   # compares; --write records again
```

## Wiring

One client for each desktop, kept, not made in a render. It takes #68's desktop client, so controls and profiles share one door.

```tsx
const profiles = controls.holding(createProfilesClient(link, app.desktop(nodeId)));
const desktop = tellApart(pairedNodes, nodeId);     // "Studio", or "Studio (192.168.1.20)" where two are called that

// Settings, and a desktop's own panel. Mount it once beside the slots, not inside a sheet.
<ProfilesPage client={profiles} desktop={desktop} open={open} onClose={close} />

// A chat's options, and #69's onReviewAgent: "Change agent or login".
<AgentPage client={profiles} desktop={desktop} chatId={ref.id} open={open} onClose={close} start={chosen}
  onNewChat={startOne} onProfiles={openProfiles} />
```

```ts
const holds = openHolds({ storage, machines }); // shared/profiles; one for the app, into createPhoneControls
```

In the app `controls.holding(…)` is the only one that starts and ends a hold, round the client's `move` and `apply`, and `controls.app` the only one that asks `holds.blocked` before a message, one added to a turn, or anything that makes a queued prompt run. The pages' callbacks stay for an app that has no such wrapper; use one or the other. Stopping a turn is never held.

| What happens | Callbacks | The hold |
|---|---|---|
| A no, Back, or closing the page before the yes | None | None. Nothing left |
| The yes | `onMoving` or `onTouching`, before the write | `wait`: that chat, or every chat of that desktop |
| The page is closed while the write is on its way | The same as below. Closing doesn't take the write back | Goes on |
| Stale, or refused | `unchanged` | Ends |
| Done, exactly as agreed to (`modeSeen`) | `changed` | Ends for a move once a new read finds the reviewed agent, login, profile and mode. Anything else is asked |
| Done otherwise, or an edit or a removal | `changed` | `look`: read the chat, show agent, login and mode, and call `agreed(nodeId, chatId, readAt)` on a yes. `readAt` is when that read **began** |
| No answer | `unsure` | `wait` for `MAY_ARRIVE_MS`, then `look`. A yes to an earlier read doesn't count |
| The app is closed meanwhile | None any more | The next start takes it for `unsure` |
| What was stored can't be read | None | As `unsure`, from that start on, for the desktops whose entries are bad, or for all paired ones when that can't be told. Nothing is written by finding it out. Nothing stored holds nothing |

What to forget at `changed` and `unsure`: the chat's row, page, mode, agent and login (`session.recheck()`, `controls.moved(at)`), for an edit or a removal of **every** chat of that desktop. Drafts and files stay. Don't open either page while a message of that chat is on its way (`busy`): that one left before the hold.

### Together with the controls

`onReviewAgent({ nodeId, chatId, to })` opens `AgentPage` for that chat, with `to` already chosen (`start`). Every change of agent or login is reviewed there and nowhere else, "None" from another Claude login included; the composer's profile list only sets profiles of the same login.

- **The mode alone isn't enough.** "auto" is a mode of Claude and of Codex. A send that only compares the mode id passes when the chat has moved to another provider with the same id. Compare agent, login and profile as well, from `profiles.chat()`.
- No hold reaches a prompt that waits **on the desktop**, or one sent from another device. Those run in what the chat has when they start.
- Another profile on the same agent and login stays the composer's.

## Another Claude login

The agent stays, and the chat keeps its session, so a desktop treats it as a small thing: no switch, no look, no refusal while a turn runs, no word about it. But the next prompt sends the whole chat under another account, and going back doesn't undo that. So it is a move here: `AgentPage` lists it under "Another Claude login" and reviews it like the rest.

What a desktop tells of a login: its number in a profile's or a chat's `account`, where "" and "1" are the one Claude has there anyway. **Not whose it is.** Its name and address are only in `GET accounts`, which can start the agent, so it isn't asked, and the page says to look on the desktop. A profile's name is somebody's own words and no proof.

A desktop can also move a chat to another login by itself, when one is at its limit (`follow_account`). No callback tells of that. It shows in `profiles.chat()`.

## What a review knows, and what the write looks at

| | Known at the review | Looked at by the desktop when it writes |
|---|---|---|
| Edit | The profile, its mode, the chats the desktop lists and their queues | Level, that the profile exists, the name, the login of another agent's profile that ran. It sets the fields that were sent and leaves the others |
| Remove, a Claude one | The same | Level, that it exists |
| Default, project default | What new chats start on now | Level, that the profile exists |
| Move a chat to another agent | The chat, its history, its queue, the profile | Level, that both exist, the experimental switch, a running turn, a helper, a job. **Not** the mode or login that was reviewed |
| Move a chat to another Claude login | The same | Level, that both exist |

The client reads everything again right before the write, and doesn't send when that differs from the review. What changes after that read isn't stopped: a field somebody saved then is overwritten if the edit has it too, a prompt queued then goes along, a profile changed then is used as it is. Reading back shows some of it, as `other`. It can't show how much of a chat was handed over.

| Change | Takes effect | Said before the yes |
|---|---|---|
| New profile | No chat uses it yet | Its mode, which it must name. The first one becomes the default by itself |
| Edit | In every chat on it, from its next turn | At least which chats, that others change too, the mode before and after, the prompts that wait where they can be read. Another Claude login gets those chats with all that was said in them |
| Remove, a Claude one | The same | They keep history, model, mode and effort, and go to the default login. Refused for the default profile, see below |
| Default, project default | New chats only | The mode they start in |
| Move a chat | From its next turn | What the other agent is told, what it costs, who gets it, the file it can open, the mode after |

A move sends the prompts, the answers and which tools ran, with the start of each command or path. With "the last turns only" the prompt is shorter, but `.mystical/handoff/<chat>.md` in the project still has the whole chat with what the tools returned. When the desktop fails to prepare the history, the turn runs without it, and only its log says so.

## Refused here, though the desktop would do it

| | Why |
|---|---|
| Making or editing a profile to no mode, and making one without a mode the default, a project's default or a chat's | The desktop's own mode stands in then, and no route this app may use says which |
| Removing the default profile, or one whose chats would fall back to a default that is missing or names no mode | The desktop picks another by itself, and this phone can't say which |
| Removing a profile of another agent than Claude | All its chats go to Claude, which hasn't read them and isn't told, and lose their mode, model and effort. No route tells which chats those are |
| Moving a chat that began in VS Code or a terminal, also once it was carried on (`bridge`) | Before, nothing goes along. After, its earlier turns only if their file was still there. No route tells. Carrying it on also gives it Bypass, over the mode its profile has. For that reason it isn't moved to another Claude login either before that |
| Moving a chat whose history the desktop doesn't have, or that has run and shows none | The other agent would start without it |
| Moving a chat whose queue can't be read, or has a prompt with a mode or model of its own | It would leave for the other agent by itself, with settings of the old one |

- Reading the list works at `run`. The rest needs `admin`, which is full access. The page says so and offers no way around it.
- "Not set" and modes this phone doesn't know are shown as such, never as safe.
- Not called, on purpose: `GET accounts` (it can start the agent) and `POST provider/profile` (it makes a profile as a side effect). So logins offered are those that a profile already uses.
- `tellApart` shows an address only when it is an IP in the home network or Tailscale, else the start of the desktop's id. Never a hostname: a Cloudflare one is the way in.

## Not checked here

The screens were typed, driven without a device, and measured as a web page at 360 wide with 200% text. The native layout, the keyboard, TalkBack and VoiceOver are for the emulator:

1. Font size at the largest, display size large, 360 dp wide. Open the profiles, a new profile, a review with warnings. Nothing is cut or runs off the side, and the last button can be reached.
2. New profile, focus Name: the keyboard doesn't cover it. Review, then Android's back: the form still has what was typed.
3. TalkBack: a new step reads its title, a warning starts with "Careful", an outcome is read by itself.
4. Move a chat, turn on flight mode as you confirm: it says that it doesn't know, and sends nothing again. The chat takes no message until it has been read again.
5. Pair two desktops with one name, one of them over Cloudflare: each page says which one it is on, and no hostname is shown.
6. Move a chat between two profiles that are both in Auto, with its page open under it: the message typed there doesn't leave before a person has seen that the agent changed.
