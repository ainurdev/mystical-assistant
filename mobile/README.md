# Mystical for Android and iPhone

One React Native app (Expo, TypeScript) for both systems. It shows and drives the chats on your paired desktops; no agent and no provider login ever runs on the phone. The Telegram bot and Mini App stay as they are.

**State:** you can pair a desktop, read and search its chats, start one in the checkout you pick, send, attach, queue, steer, answer cards and stop, choose how a chat runs, manage agent profiles, read a desktop's notices, run and change its automations, change its everyday settings, answer a usage limit, see what its accounts have used and turn an added login off or on, follow and start flows and reviews, steer a chat's agents, change what agents share, and make a Butler. Built and driven on an Android emulator, over the sample desktops and, for pairing and one chat, over the native link against a stand-in desktop on the same computer. Never against a real desktop or on a real phone. The iPhone build has only been bundled, never built or run.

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
- **`src/controls/`**: queue, attachments, search and how a chat runs. `src/projects/`: projects, checkouts and workspaces. `src/profiles/`: agent profiles and moving a chat to another agent or login. Their rules are in `../contract/README.md`, `../contract/projects/README.md` and `../contract/profiles/README.md`.
- **`src/data/quiet.ts`** and **`pinWorktrees`** wrap the connection in `App.tsx`, before any client is made. The first refuses five routes that carry keys, sign-in links or connection tokens, every answer to a Rivendell job and change of a task, and marking the bell read without a list of numbers, and takes profiles' deny rules out of what comes back; only the profile review sees those. The second holds each chat to the folder it was last seen in. Between them, **`withholdReceived`** (`shared/node/received.ts`) keeps teammates' chats closed at every level: their pages, search, queue and settings are never asked for, and nothing is sent to them. A client made on the bare connection has none of it.
- **A Butler** (`src/butler`, `shared/butler`) reads its board every 4 seconds while it is open and keeps nothing on the phone. Whatever would start work there goes through `controls.starting` first. What it did stands in its chat as cards (`src/butlerActivity`); its quiet check-ins aren't drawn. `contract/butler/README.md` and `contract/butlerActivity/README.md` have what stays on the desktop.
- **Automations** (`src/automations`, `shared/automations`) are a tab beside the open chat, only with full access. `src/shell/autos.ts` holds them to what the app last heard of that desktop. A schedule for a chat in a worktree can't be turned on here, because the desktop doesn't hold it to that folder. `contract/automations/README.md` has the rules.
- **Flows, reviews, goals and work lists** (`src/flows`, `shared/flows`) are the Work tab beside the open chat, only with full access. `src/shell/flowHub.ts` holds them to what the app last heard of that desktop, and `src/shell/latch.ts` keeps a lost access lost until the desktop lets the phone in again and you ask for it. A flow or an offered review leaves through `controls.begin`, which stores that the chat is held before anything is sent. If no answer comes, that chat's messages wait, also over a restart, until you say that you looked. `contract/flows/README.md` has the rules.
- **Lessons** (`src/lessons`, `shared/lessons`) stay on the desktop. The tab says where to read them, and asks for that only when pressed: who the desktop is, whether lessons are on, and the chat's brief. `contract/lessons/README.md` says why.
- **Rivendell jobs** (`src/rivendellJobs`, `shared/rivendellJobs`) open from Plugins, for one desktop at a time, and are only read. With "Work" access only jobs that have a chat are listed. `src/shell/rivendell.ts` ends the view when that access is lost or changes. A yes or a no is given on the desktop: `contract/rivendellJobs/README.md` says why.
- **Rivendell tasks** (`src/rivendellTasks`, `shared/rivendellTasks`) are the Rivendell tab beside the open chat, only with full access. Nothing is asked without a press, and each press that reads the list says first that the desktop may fetch every project's tasks when nothing links this repository. Work on it only fills an empty message box (`agreedInto` in `src/shell/docs.ts`). `contract/rivendellTasks/README.md` has the rules.
- **The bell** (`src/notices`, `shared/notices`) is the only place that shows a desktop's notices or marks them read, and only the ones you looked at. Settings of what goes where are under Automations. `contract/notices/README.md` has the rules.
- **What a chat shows of old commands** is decided in `shared/eventRows` (`withoutRunCommands`), before a row is made: an old start of a dev server, its approval and work in the background keep their outcome and lose their command, since it can hold a password. A card that waits still shows all of it, and Allow waits until all was seen (`contract/cardDetails/README.md`). An ACP agent's own title for a call names no tool, so a dev server started under one still shows its command: `contract/eventRows/README.md`.
- **Settings** (`src/settings`) hold this phone's theme and a page for each desktop. What is shown of a desktop there, on the Git access page (`src/gitLevels`) or in its release notes (`src/releaseNotes`) goes when the lists hear that it removed this phone, lowered its access or that another machine answers (`src/shell/standing.ts`), and comes back on a press only. Git levels are never written: the connection refuses it.
- **Agent Tools and Plugins** (`src/tools`) open from a desktop's settings, and Agent Tools also from a chat's Session tab at full access. Before a change leaves, the phone keeps one time for that desktop, and no name: until when a change without an answer may still arrive. While the app runs, only that setting waits until then. After a restart, an unpairing or a lockout the phone no longer knows which setting it was, so no change of Agent Tools is sent to that desktop until then, at most four minutes. If it can't be kept, nothing is sent. Nothing here reads by itself after a lockout. Plugins only says why they stay on the desktop: it asks for nothing.
- **Providers and accounts** (`src/providers`) opens from a desktop's settings. The accounts are read only on a press, after a page that says what comes along: names as somebody typed them, and that the first read can save a setting there. Leaving the page or the app ends that. A name that looks like an email, a link or a key isn't kept, and its login has no switch. The one change is an added Claude login off or on, after a review and a second yes; the connection (`src/data/quiet.ts`) lets that one request through once, and still refuses everything else on that route, reading included. Signing in, tokens, automatic switching and its order stay on the desktop. What accounts have left isn't here.
- **Making a Butler** (`src/butlerSetup`): a new one from a new chat's options, and a chat made one or an ordinary chat again from its Session tab or board, at full access. Each is one yes after a look, and one write. A teammate's, another device's or a helper's chat, one with open tasks, a queue or a turn, and anything that can't be read for certain stay as they are, also where the desktop would allow it. Git levels, tasks and approvals aren't touched.
- **Aurora's effects** (`src/themeEffects`) are off on pages with codes, access or reviews. A new one belongs in `plain` in `App.tsx`, or draws a `<Plain>` itself.
- **`src/sessions/`**: a chat on screen, over `shared/sessions` (its README has the rules). `src/pairing/`: pairing, moving and forgetting.
- **`src/shell/App.tsx`**: makes each of those once and gives `SidebarShell` its slots. The app disconnects in the background and when the network changes.
- **`../shared/`** and **`../contract/`** are read as source by relative path. Production code never imports `contract/`.
- **`modules/<name>/`** with an `expo-module.config.json` is linked by Expo on the next build, with nothing to register.

## Before a message leaves

The app makes the empty chat first, because only then does the desktop say which permission mode it has. It shows the desktop, the project and that mode, and sends after a yes. A no opens the chat with the text as its draft. The app never picks a mode by itself.

**One guard** says whether a chat may take a message: `shared/profiles/hold.ts`, kept on the phone, so closing the app in the middle of a change doesn't lose it. A chat whose profile, agent, login or mode was being changed waits until the desktop has been read and you have said yes to what it answered. A change without a reply can arrive for some minutes yet, and is waited out. Stop and Deny never wait. A change made on the desktop is told once, before the next message goes.

A list of waiting cards that can't be read, or that has one card twice, is a failed look: nothing is answered and no mode that would allow cards is picked. A card that starts helpers can only be denied here. A chat in a worktree of its own can't queue from the phone, because a queued prompt doesn't carry its folder.

Every message, steer and queued prompt carries what was on screen: agent, login, profile, model and mode (`mode.key`). They are read again right before it leaves, and when one is different, or can't be read, nothing is sent. What can't be known is said:

- With "Run" access a desktop tells the mode and the model only, so a changed login under the same mode shows nowhere.
- A chat that only an editor or a terminal ran has no known mode: its first message gives it the desktop's own, usually Bypass. That message asks for its own yes.
- Between that last read and the message, the desktop can still change it. Closing that needs the desktop to check.

A lost reply is never sent again. The draft stays with the doubt on it until a read shows what became of it.

## Not there yet

- Nothing arrives while the app is closed: the bell is read when you open it, and there is no push.
- Below full access workspaces can't be read, so all of a desktop's chats are under "Default".
- Modes, models and efforts of other agents than Claude can't be chosen, and a profile without a mode can't be picked: the desktop doesn't say what stands in.
- Lists are read again after a restart, not kept. Drafts are.
- Changing the phone's text size keeps the open chat and its draft, not a half-filled profile form. Leaving that form asks first.
- A search hit opens the message in a sheet, not its place in the chat.

## Sample data

Only `index.ts` may load `src/dev/`, and with it `contract/`, and only when the build is a development build **and** `EXPO_PUBLIC_MYSTICAL_MOCK=1` is set. A release drops the code, not just the switch. Settings then has switches for what can go wrong (a desktop that doesn't answer, a lost reply) and lists what left the phone.

## Checks

```sh
npm run check                # what each surface can do against the source, types, and the tests of the app, the themes and the client
npm run check:production     # no sample data in a release, Android and iOS bundles
```

The tests run on plain Node and have their own `tsconfig.checks.json`, so Node's types never reach the app's code. Neither command runs in the pre-push hook yet.
