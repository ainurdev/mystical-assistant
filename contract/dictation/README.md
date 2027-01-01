# Voice input on the phone

`shared/dictation` (the recording itself, shared with the dashboard), `mobile/src/voice` (the phone's part), `mobile/modules/voice-mic` (the microphone), `contract/dictation` (mock, checks). CORE-19. No package was added.

## Whose key

The phone never gets a key. It asks a paired desktop to be let in for one recording, at full access, and gets a pass good for that one; the sound then goes from the phone to ElevenLabs. With live transcription off, the sound goes to that desktop, which has it written out. `shared/dictation/keys.ts`:

1. The desktop the phone reaches the chat through. When the chat runs on another machine behind it, that desktop decides by its own rule (`bridge/dictation_node.py`).
2. Only when there is no key: the first of the other paired desktops, in the order of the app's lists, that has a key, lets this phone in fully and has voice input on.
3. None: it says on which computer to add one.

A refused key, no credit, a used-up limit and silence are answers and never go on to another key. With more than one desktop paired the strip says whose key it is. How it records and what a voice may do is always the chat's own desktop's word.

## What the phone does itself

| | |
|---|---|
| Words | In the draft from the moment they are heard, behind what is there (`SpokenBox`). Cancel takes out only that recording's words that nobody edited |
| Another app | The recording goes on, held or locked, and the connection stays until it is over (`VoiceDesk.whenIdle`). Finished there, nothing sends itself |
| Another chat | Listening stops. Live words stay in that chat's draft; a whole recording is written out and put behind it. One that failed waits in that chat with Try again, in memory only |
| A call, the app swiped away, a lost line | The words so far are kept and nothing is sent |
| The desktop can't be reached at the start, or answers after you said more than is left of a limit | In the message box what was said stays, with Try again, which asks for it by its length and has it written out whole. Nothing is cut, and one you had to try again never sends itself |
| Auto-send | A second to stop it, six with a screen reader. Typing, a card, or leaving the app stops it. It is the Send button's own way out, with all its looks |
| Cards | A microphone of their own, only with the desktop's two switches, both off at first. They stop when the app leaves the screen. A permission takes a whole phrase, once, and only when the button would do the same: seen to its end, nothing refused. None on plans, helpers, keys or questions that give permission |
| Killed in the middle | The desktop holds the recording's full length until it is told how long it was. The phone notes that each second (ids and seconds, no words) and reports it at the next start |

Push-to-talk keys don't apply: a phone has the button. Settings are read in Settings ▸ a desktop ▸ Voice input and changed only on the desktop.

An older desktop without the routes, one with voice input off, and a phone with less than full access have no microphone in the message box; that page says why.

## Checks

`keys.check.ts` (whose key), `mobile/src/voice/voice.check.ts` (press to draft), `shared/dictation/*.check.ts` (gesture, recorder, box, answers, fillers), `mobile/modules/voice-mic/checks` (the line to native). `tests/test_dictation*.py` hold the desktop's half, and `tests/test_phone_dictation.py` runs the phone's voice code (`real.ts`) against a real node port. ElevenLabs is always a stand-in: nothing here was tried with a real key.
