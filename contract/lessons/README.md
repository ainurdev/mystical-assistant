# Lessons on the phone (AUTO-08): where they are

With the desktop at `89bc66d1` the phone asks for **no lesson: not its text, not its name, not of one project and not of all**. A panel in the chat's details says which project the chat belongs to, whether lessons are on, and where to read them on that desktop.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/lessons/` | The three requests, one visit, the words. No React, nothing stored | yes |
| `mobile/src/lessons/` | `Lessons`, for the shell's detail slot. It uses `../sidebar` of #62 | yes |
| `contract/lessons/` | The real handlers' answers, the mock, the checks | **never** |

## Why the lessons stay on the desktop

A lesson is a file in `.mystical/learn/` of the project's folder. The file, a folder above it or the project itself can be a link to something else, also inside the same checkout. To be safe the phone would have to know that **before** it asks, because an answer it throws away was already read there and sent. No route at `89bc66d1` says it:

| Route | A link is known before it is followed | What else it does |
| --- | --- | --- |
| `learn` | No, and not after either (`learn.py` `_head`, `read`) | Opens every listed file, also for the list |
| `files/tree?dir=` | No. A link stands among the `leaves` as a file does (`git.list_dir`) | Sends every name in that folder, and the names git ignores in the whole project (`git.ignored_paths`) |
| `files/read` | No. It resolves all links, opens the target and names it beside its text (`git.read_file`). It doesn't name the project folder it started from | Opens each `.editorconfig` from the project down to the lesson, links too, and nothing switches that off (`fmt.indent_for`) |
| `files/grep?paths=` | The source doesn't say how a link is treated: that is up to the git there. It names no project folder | At most 200 characters of a line, and 20 or 50 lines of a file |
| `files/head`, `git/diff` | They go by git, and `.mystical/` ignores itself | Nothing for an ordinary lesson |
| `mystical-dir`, `mystical-dir/read` | No. The list doesn't mark a link, and the last one is followed (`mystical_dir._safe`) | Behind Experimental |
| `sync/*` | It leaves links out | Skips `.mystical` altogether |

So reading and listing are both on the desktop. An earlier version of this folder read one project's lessons through `files/read` and dropped what came from another path; that is gone.

### The one thing the desktop would have to add

A `GET` for one project's lessons, at `admin`, that:

1. opens the project's folder, `.mystical`, `learn` and the file **each without following a link**, from the project's own place on (`O_NOFOLLOW` at every step, or the same check on what was opened, not on its name), and refuses instead of following;
2. takes only an ordinary file with one name (`st_nlink` 1), so that a hard link is refused as well;
3. lists only `*.md` files that pass this, with no other name, and says how many didn't;
4. opens nothing else: no `.editorconfig`, no formatter;
5. says so in `features` of `/node/info`, so that the phone asks no desktop that can't.

One project at a time is enough. It is no work of this slice, and nothing here waits for it.

## What the phone does ask

Three `GET`s, for one press on **See where its lessons are**, and never by itself:

| Request | Level | What is used |
| --- | --- | --- |
| `/node/info` | paired | Who it is, and this phone's level |
| `/node/api/aifeatures` | `admin` | The LESSONS switch |
| `/node/api/session/brief?session=` | `admin` | The chat's project, origin, node and worktree. Nothing said in it |

- Less than `admin`, LESSONS off, another machine or a removed phone: the panel says that, and no place is shown. Silence is told apart from all of them.
- Putting away, closing, leaving the app, unpairing and pairing anew end the visit. A late answer or a stale press brings nothing back.
- **Opt-out:** it stops new lessons only (`learn.enabled`, asked once, before one is written). The panel says that old ones stay there to read.
- A chat in a worktree has its lessons in that worktree, and the Learn tab doesn't show them. The panel says so.
- `POST learn/toggle` is never sent.

There is no preview with invented lessons: it would show what the app can't do. The mock has the switch and the briefs, and no lesson.

## In the app

`App.tsx` makes one book over the app's guarded connection. `mobile/src/shell/Lessons.tsx` is the tab.

- **Lost access stays lost.** `mobile/src/shell/latch.ts` remembers that a desktop shut this phone out, or that another machine answered for it, until that desktop itself answers with full access again. The next silence takes `trouble` away and opens nothing. Once it is back, a press asks anew.
- `lessons.forget` goes with every unpairing and pairing, `lessons.suspend` with leaving the app.
- The panel names the project and shows no path.
- **Parity:** `missing`, `needs: desktop`, with the reason. No `proof`: the phone has no lessons.
- **Other mocks:** `addLessons(world)` goes last. With `contract/settings` there, its LESSONS switch counts.
- **In a release:** nothing in `shared/lessons` or `mobile/src/lessons` imports `contract/`. `"MockLessons"` is in `MOCK` of `check-production.mjs`.

## Checks

```sh
node --test contract/lessons/lessons.check.ts
tsc -p contract/lessons/tsconfig.json
python3 -B contract/lessons/real_answers.py <a checkout of 89bc66d1>       # [--write]
```

`mobile/src/shell/lessons.check.ts` holds the wiring. The panel was never drawn: neither emulator nor preview.

## On Arda's emulator, with the mock (#62)

1. Studio ▸ "Split the basket rules" ▸ details ▸ Lessons. Wait 20 seconds: nothing is asked.
2. **See where its lessons are**: shop, the steps on Studio, and why no lesson is shown. There is no list, no search and no lesson anywhere.
3. Home screen and back: it is put away, and nothing is asked.
4. Tools: Studio's lessons off, then press: it says they are off. Let another machine answer for Laptop with its panel open (Laptop at full access): the panel says so, and stays empty once Laptop is only silent.
5. Text at 200%, 320 dp wide, a light theme, TalkBack: every line is read and the buttons can be reached.
