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
const profiles = createProfilesClient(link, app.desktop(nodeId));
const desktop = tellApart(pairedNodes, nodeId);     // "Studio", or "Studio (192.168.1.20)" where two are called that

// Settings, and a desktop's own panel. Mount it once beside the slots, not inside a sheet.
<ProfilesPage client={profiles} desktop={desktop} open={open} onClose={close}
  onTouched={({ nodeId, chatIds }) => chatIds.forEach((id) => readChatAgain(nodeId, id))} />

// A chat's options: "Change agent".
<AgentPage client={profiles} desktop={desktop} chatId={ref.id} open={open} onClose={close}
  onMoved={({ nodeId, chatId, chat, modeSeen }) => { readChatAgain(nodeId, chatId); if (!modeSeen) askBeforeNextPrompt(nodeId, chatId); }}
  onNewChat={startOne} onProfiles={openProfiles} />
```

- `onTouched` and `onMoved` also fire after a lost answer, and after the page was closed. They don't fire when nothing was written.
- After either one, #69's permission check has to run again before a prompt leaves: the mode shown in the composer may be the old one. `modeSeen` is true only when the mode read back is the one the person said yes to.
- Another profile of the **same agent and login** stays the composer's (#69). Another agent, or another login of an agent that isn't Claude, belongs to `AgentPage`: it starts a new session. The composer's list has to send those there, "None" included when the chat isn't on Claude.

## What it does and doesn't

| Change | Takes effect | Said before the yes |
|---|---|---|
| New profile | On that desktop. No chat uses it yet | The first one becomes the default for all projects by itself |
| Edit | In every chat on it, from its next turn | Which chats, the mode before and after, prompts that wait and will use it |
| Remove | Chats on it lose it | A chat of another agent drops to Claude, which hasn't read it |
| Default, project default | New chats only | The mode they start in |
| Move a chat | From its next turn | What the other agent is told, what it costs, where the words go, the mode after |

- Every change is read, reviewed, read again, written once, and read back. A desktop that moved in between gives a new review, not a write. Nothing is sent twice.
- Reading the list works at `run`. The rest needs `admin`, which is full access. The page says so and offers no way around it.
- "Not set" and modes this phone doesn't know are shown as such, never as safe.
- The desktop has no compare-and-set. Somebody who saves between the second read and the write is overwritten. The read back catches a different result, not that.
- Not called, on purpose: `GET accounts` (it can start the agent) and `POST provider/profile` (it makes a profile as a side effect). So logins offered are those that a profile already uses.
- A chat that began in VS Code or a terminal and never ran in Mystical is refused: the desktop would move it and lose what was said.
- Chats older than the desktop's 30 day list, and helpers, aren't counted in "which chats".

## Not checked here

The screens were typed and driven without a browser or a device. How they look, the keyboard, TalkBack and VoiceOver are for the emulator:

1. Font size at the largest, display size large, 360 dp wide. Open the profiles, a new profile, a review with warnings. Nothing is cut or runs off the side, and the last button can be reached.
2. New profile, focus Name: the keyboard doesn't cover it. Review, then Android's back: the form still has what was typed.
3. TalkBack: a new step reads its title, a warning starts with "Careful", an outcome is read by itself.
4. Move a chat, turn on flight mode as you confirm: it says that it doesn't know, and sends nothing again.
5. Pair two desktops with one name: each page says which address it is on.
