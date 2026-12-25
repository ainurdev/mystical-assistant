# Mystical for Android and iPhone

One React Native app (Expo, TypeScript) for both systems. It shows and drives the chats on your paired desktops; no agent and no provider login ever runs on the phone. The Telegram bot and Mini App stay as they are.

**State:** the sidebar is home, in the desktop's themes, over the shared client. A production build truthfully says "No desktop paired", because the native link and pairing aren't in it yet. A chat opens read only. Built and driven on an Android emulator; the iPhone build has only been bundled, never built or run.

## Versions

Expo SDK 58.1.5, React Native 0.88.2, React 19.3.0, TypeScript 6.0.3, pinned exactly in `package.json` and the lock file. They are what Expo's own SDK 58 template names. Add a native package with `npx expo install <name>`, which picks the version for this SDK, then remove the `~` it writes. Android: JDK 17, compile SDK 37, target SDK 36, build-tools 37.0.0, NDK 27.1.12297006.

`android/` and `ios/` are generated from `app.json` on every build and ignored by git. Change `app.json` or a config plugin, never the generated files.

## Run it on the emulator

```sh
cd mobile
npm ci
npm run android:sdk          # lists missing SDK packages; installs nothing
npm run android:emulator     # its own headless Android 16 device, made on first use
npm run android:build        # debug, about 5 minutes the first time; `-- release` for a release
EXPO_PUBLIC_MYSTICAL_MOCK=1 npm run metro        # leave running; without the flag you get the production app
npm run android:install      # in another shell; `-- release` needs no Metro
npm run android:smoke -- ../.mystical/screenshots/smoke      # drives the app over the sample desktops
npm run android:stop
```

In a Mystical chat, start Metro with Run, not as a background command.

`scripts/android.sh adb …` is adb for this emulator alone. The device, its APKs and logs live in `../.mystical/android`; the script never touches your other virtual devices, a real phone or the usual adb server. It builds for x86_64; `MYSTICAL_ABI=arm64-v8a` builds for a phone. A release here is signed with the template's public debug key, so it is for testing only.

## Where things plug in

- **`src/parts.ts`**: what the app is made of. `production.app` is null until the native link exists; then it is `createMystical({ link, pairing })`. Nothing else has to change for the lists to fill.
- **`src/data/desktops.ts`**: reads every desktop and starts chats. Each desktop is its own record, so one that is silent or refuses changes nothing of another.
- **`src/shell/App.tsx`**: gives `SidebarShell` its data and its slots. `chat` (now `ChatView`, read only), `pairing` and `settings` are filled; `detail`, `notifications`, `machine` and `runOptions` are free. The sidebar owns navigation, Android's Back and focus.
- **`../shared/`** and **`../contract/`** are read as source by relative path. Production code never imports `contract/`.
- **`modules/<name>/`** with an `expo-module.config.json` is linked by Expo on the next build, with nothing to register.

## Starting a chat

The app makes the empty chat first, because only then does the desktop say which permission mode it has. It shows the desktop, the project and that mode, and sends the message after a yes. A mode the desktop didn't give, or this app doesn't know, is said to be unknown; where the phone may read the chat you can check again. A no keeps the draft, and the next try uses the same empty chat. The app never picks or changes a mode.

A lost reply is never sent again. The draft stays, the message says which desktop to look at, and the chat is listed as "May not have been sent" until a read shows it arrived.

## Not there yet

- `contract/` has no route for workspaces, so all of a desktop's chats are under "Default".
- A new chat can't get its own worktree from the phone.
- Lists are read again after a restart, not kept.

## Sample data

Only `index.ts` may load `src/dev/`, and with it `contract/`, and only when the build is a development build **and** `EXPO_PUBLIC_MYSTICAL_MOCK=1` is set. A release drops the code, not just the switch. Settings then has switches for what can go wrong (a desktop that doesn't answer, a lost reply) and lists what left the phone.

## Checks

```sh
npm run check                # types, and the tests of the app, the themes and the client
npm run check:production     # no sample data in a release, Android and iOS bundles
```

The tests run on plain Node and have their own `tsconfig.checks.json`, so Node's types never reach the app's code. Neither command runs in the pre-push hook yet.
