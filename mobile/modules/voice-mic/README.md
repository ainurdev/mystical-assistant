# voice-mic

The phone's microphone for voice input: PCM16, mono, 16 kHz, in pieces of a tenth of a second, plus what a recording in another app needs. `src/adapter.ts` gives it the shape `shared/dictation` records with. It knows nothing of ElevenLabs, desktops or drafts.

**Why a module of our own.** `expo-audio` (SDK 58) can stream samples, but its stream has no microphone foreground service on Android, doesn't say that a call took the microphone, and brings a media player along. Those two are the point here. This is about 300 lines of system calls and adds no package.

| | Android | iPhone |
|---|---|---|
| Sound | `AudioRecord`, `VOICE_RECOGNITION`, already at 16 kHz | `AVAudioEngine`, converted with `AVAudioConverter` |
| In another app | `keep()` starts `VoiceMicService`, a foreground service of type microphone, with a notification that says so and has Finish | The "audio" background mode in `app.json`. iOS shows its orange mark. After the end it asks for 20 s to get the last words |
| A call | The recording is silenced, which ends it (`taken`). Before Android 10: the call state of the phone's audio | An interruption ends it (`taken`). It isn't taken up again by itself |
| Swiped away | `closed`: it ends | iOS ends the app |
| Another app plays sound | Nothing. Your music pauses while you talk | Your music pauses while you talk |
| Bluetooth headset | The phone's own microphone goes on, also when one connects | The same |

`delay` is a timer that runs off the screen, where JavaScript's own ones stop.

Permissions: `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE` and `POST_NOTIFICATIONS` (asked with the first use; without it recording works and the notification stays away). The text of the iPhone's question is the image picker's `microphonePermission` in `app.json`, because that plugin owns the key and would else remove it.

`checks/adapter.check.ts` runs with `npm run check`. The Kotlin was run on an emulator. The Swift has only been parsed: it needs a Mac to compile and an iPhone to hear anything.
