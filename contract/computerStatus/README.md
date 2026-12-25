# Computer use on the phone

`mobile/src/computerStatus` (screen), `shared/computerStatus` (reader, one look, words), `contract/computerStatus` (what the
desktop's own code answers and does, mock, checks). Base: #68 at d256b929. Nothing outside these folders was changed.
Desktop behaviour is that of 89bc66d1. VIS-11 and DESK-09.

The one request is `GET /node/api/sessions/<id>/computer`. The phone shows whether this chat drives its desktop, whether another
one does, how many apps the chat may use, how many actions it did, whether Mystical.app was heard, who says so and how old
that is. **It shows no picture, asks for none, and has no Stop.** It gives steps for stopping at the desktop.

## Why no Stop

`POST sessions/<id>/computer {"stop": true}` exists, at admin. It names a chat and nothing else. `real_answers.py` ran the desktop's
own code with stand-in turns and wrote down what it does (`stops.json`):

| Between the look and the request | What Stop did |
|---|---|
| The drive ended, and another turn of the chat began to drive | Interrupted the **new** turn and dropped the chat's apps |
| The drive ended, and a turn runs that doesn't drive | Dropped the chat's apps. That turn goes on |
| Everything ended | Nothing |

The answer is the same in all three. The status has no turn and no start time, and two drives with the same count read the
same, so a second look just before the request closes nothing.

**What the desktop would need:** the drive's id (`_holder["job"]` is there already) in the status, the same id in the Stop, a refusal
under `_lock` when another one drives, and an answer that says what was ended.

`POST run/<turn>/interrupt`, the chat's own Stop that the app has already, is bound to its turn: after another turn began it answers 409
and touches nothing. It ends the drive with the turn, and the apps stay allowed. The screen says so while the chat drives. It
sends nothing itself.

## What each way at the desktop ends

| Where | Whose drive | Turn | Allowed apps |
|---|---|---|---|
| Esc at the Mac, or Stop Computer Use in the menu bar | The one that drives at that moment | Interrupted | Dropped |
| Stop beside Driving in the chat | That chat's | Interrupted | Dropped |
| Tools & MCP, Computer use off | That chat's, if it drives | Interrupted, if it drives | Dropped, and it can't ask again |

The first two are read in `ComputerUse.swift`, `ComputerPill.tsx` and `computer.py`; no Mac was used.

## Access

- **Level:** `work` or `admin`, for any chat there. At `run` the desktop refuses, also for a chat this phone made, so nothing is asked.
- **Experimental** isn't involved: the recorded answers are with it off.
- **A chat of another machine:** the desktop answers for itself, not for that machine, so nothing is asked.
- **A teammate's chat, or their run hosted there,** is a closed page in #62, so nothing is asked. #62's `withholdReceived` covers `sessions/<id>` and not this route: `received` in the target is what keeps it.
- **Older desktops:** the route came before pairing did, so a paired desktop has it. A 404 says "gone or too old".
- The ask to allow apps is a question card and stays with #86. Nothing here answers one.

## What is kept

| The desktop sends | Kept and shown |
|---|---|
| `busy_with`, the other chat's title | that another chat drives |
| `apps`, names an agent wrote | how many |
| `app.signed`, a name on a certificate, and the Mac's permissions | nothing |
| its error text | nothing |

In memory only, for one chat. It is wiped when the app leaves the front, and when the desktop, chat or access changes, the phone is unpaired
or the screen closes. A new turn makes it the past. An answer that comes after that is dropped. When contact is lost, the last answer stays as the past ("At 10:02 this
chat was driving Studio. It may still be."). After a refusal nothing stays. An answer that contradicts itself shows nothing.

It asks once on opening, on a new turn or access and on coming back to the front, and else on a press. **No polling.** The age counts up, and after
30 seconds the screen says that it may have changed.

## Wiring it into the app

`wiring.patch` is for #62 at cf376d05, not applied: `git apply contract/computerStatus/wiring.patch`. It type-checks there. It adds a Computer tab,
one `createComputerLooks(link)` for the app, `looks.forget` where a desktop is forgotten, the mock with three switches, its marks in `check-production.mjs`, and the lines of VIS-11 and DESK-09 in #84's `parity.json`.

```tsx
<ComputerStatusPanel looks={looks} target={target} desktop={machine.name} chat={title} />
const target: ComputerTarget = {
  nodeId, chatId,
  level,                              // desktops.level(id). Null until the chat's page is read: where it runs isn't known before
  turn: runningTurnId ?? null,
  elsewhere: runsElsewhere(chat),
  received: receivedChat(chat) !== null,      // #62's, in shared/node
};
```

- **`desktop`** has to be the name from `tellApart()`, as #62's machines have. It is what sets two desktops of one name apart.
- **`ComputerStatusSheet`** is the same over a chat, with `onClose`. **From #89:** its `computer_state` rows stay history. One may open this sheet for its chat, and hands over nothing else.
- **#96** is the shared browser, which is something else: a browser there isn't a drive here.
- **Release:** the patch adds `"MockComputer"`, `"addComputers"` and `"Pretend Sheets"` to `MOCK` in `scripts/check-production.mjs`. That script wasn't run here.

## Limits

- The desktop frees itself up to a second after a turn ends, so a look in that second still says "driving".
- "Not heard for 30 seconds" is the desktop's own measure. Whether the pointer still moves then isn't known.
- The count is of what the chat asked for. It doesn't say that it worked.
- Not tried: a Mac, a real drive, a real desktop, an emulator, TalkBack or VoiceOver.

## Checks

```sh
tsc -p contract/computerStatus/tsconfig.json              # the code and the mock. Add it to the app's "check"
tsc -p contract/computerStatus/tsconfig.check.json --typeRoots mobile/node_modules/@types
node --test contract/computerStatus/computer.check.ts
python3 -B contract/computerStatus/real_answers.py <checkout of 89bc66d1>    # compares; drives and reaches nothing
```

On the emulator, with the patch and the mock (Studio at Everything):

1. The basket rules chat, details, Computer: "This chat is driving Studio", 2 apps, 12 actions, three ways to stop. No app name anywhere, and no Stop button.
2. Wait 30 seconds: the age says to check again. "Check again" twice, fast: one answer, and "Writes that left this phone" doesn't grow.
3. The reading list on Studio: "Another chat is driving Studio", without its title. On Laptop, the chat with the same id: "Chats can't drive Laptop".
4. "Mystical.app on Studio is quiet": contact with the app is lost, and the Esc step says it may not get through.
5. "Press Esc at Studio", then check again: no chat is driving. Turn "The basket rules drive Studio" on and off: free, with 1 app still allowed and one way to take it away.
6. With "driving" on screen, "Studio doesn't answer", then check again: it says the time and that it may still be driving. Back on, check again: driving.
7. Home and back: one new answer. Send a prompt, and let it end: the status is asked anew each time.
8. Lower Studio to Work: still shown. To Run: it says that Work access is needed. Remove the phone: nothing stays.
9. The chat listed from another machine, and the sample chat of a teammate: nothing is asked, and it says why.
10. Largest text and display size, 320 wide, light and dark, hardware keyboard, TalkBack: a way to stop reads as one thing, the answer is announced, the age isn't. Android back goes from the tab to the chat.
