# Mystical for Android and iPhone

One React Native app (Expo, TypeScript) for both systems. It shows and drives the chats on your paired desktops; no agent and no provider login ever runs on the phone. The Telegram bot and Mini App stay as they are.

**State:** you can pair a desktop, read its chats, start one, send, steer, answer cards and stop. Built and driven on an Android emulator, over the sample desktops and, for pairing and one chat, over the native link against a stand-in desktop on the same computer. Never against a real desktop or on a real phone. The iPhone build has only been bundled, never built or run.

## Versions

Expo SDK 58.1.5, React Native 0.88.2, React 19.3.0, TypeScript 6.0.3, pinned exactly in `package.json` and the lock file. They are what Expo's own SDK 58 template names. Add a native package with `npx expo install <name>`, which picks the version for this SDK, then remove the `~` it writes. Android: JDK 17, compile SDK 37, target SDK 36, build-tools 37.0.0, NDK 27.1.12297006.

`android/` and `ios/` are generated from `app.json` on every build and ignored by git. Change `app.json` or a config plugin, never the generated files.

## Run it on the emulator

```sh
cd mobile
npm ci
npm run android:sdk          # lists missing SDK packages; installs nothing
npm run android:emulator     # its own headless Android 16 device, made on first use
npm run android:build -- mock      # the sample desktops, inside the app: needs no server
npm run android:install -- mock
npm run android:smoke -- ../.mystical/screenshots/smoke      # drives the app; start it fresh, it counts what left the phone
npm run android:stop
```

`-- release` builds what a person gets (no sample data, the native link). `-- debug` needs Metro: `EXPO_PUBLIC_MYSTICAL_MOCK=1 npm run metro`; in a Mystical chat, start that with Run, not as a background command.

`scripts/android.sh adb …` is adb for this emulator alone. The device, its APKs and logs live in `../.mystical/android`; the script never touches your other virtual devices, a real phone or the usual adb server. It builds for x86_64; `MYSTICAL_ABI=arm64-v8a` builds for a phone. A release here is signed with the template's public debug key, so it is for testing only.

## Where things plug in

- **`src/parts.ts`**: the two things the app is made of, the connection and the phone's storage. `production` is the native `modules/node-link` and AsyncStorage. Everything shares that one connection, so whatever wraps it goes here.
- **`src/data/desktops.ts`**: one record per desktop for the lists, over `shared/sessions`, and `start`. A silent desktop changes nothing of another. `clear(id)` wipes a desktop after a forget or before a new pairing; what comes back late for an old pairing is thrown away.
- **`src/sessions/`**: a chat on screen, over `shared/sessions` (its README has the rules). `src/pairing/`: pairing, moving and forgetting.
- **`src/shell/App.tsx`**: makes each of those once and gives `SidebarShell` its slots. `detail` has only the Session tab; `notifications`, `machine` and `runOptions` are free. The app disconnects in the background and when the network changes.
- **`../shared/`** and **`../contract/`** are read as source by relative path. Production code never imports `contract/`.
- **`modules/<name>/`** with an `expo-module.config.json` is linked by Expo on the next build, with nothing to register.

## Before a message leaves

The app makes the empty chat first, because only then does the desktop say which permission mode it has. It shows the desktop, the project and that mode, and sends after a yes. A no opens the chat with the text as its draft. The app never picks or changes a mode.

Every message, steer and queued prompt carries what was on screen: agent, login, profile, model and mode (`mode.key`). They are read again right before it leaves, and when one is different, or can't be read, nothing is sent. What can't be known is said:

- With "Run" access a desktop tells the mode and the model only, so a changed login under the same mode shows nowhere.
- A chat that only an editor or a terminal ran has no known mode: its first message gives it the desktop's own, usually Bypass. That message asks for its own yes.
- Between that last read and the message, the desktop can still change it. Closing that needs the desktop to check.

A lost reply is never sent again. The draft stays with the doubt on it until a read shows what became of it.

## Not there yet

- `contract/` has no route for workspaces, so all of a desktop's chats are under "Default".
- A new chat can't get its own worktree from the phone.
- Lists are read again after a restart, not kept. Drafts are.
- Changing the phone's text size restarts the screen, so an open chat goes back to the sidebar.
- Pictures: the native link carries them, no screen shows them.

## Sample data

Only `index.ts` may load `src/dev/`, and with it `contract/`, and only when the build is a development build **and** `EXPO_PUBLIC_MYSTICAL_MOCK=1` is set. A release drops the code, not just the switch. Settings then has switches for what can go wrong (a desktop that doesn't answer, a lost reply) and lists what left the phone.

## Checks

```sh
npm run check                # types, and the tests of the app, the themes and the client
npm run check:production     # no sample data in a release, Android and iOS bundles
```

The tests run on plain Node and have their own `tsconfig.checks.json`, so Node's types never reach the app's code. Neither command runs in the pre-push hook yet.
