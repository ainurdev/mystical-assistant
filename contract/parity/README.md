# What each surface can do

[`parity.json`](parity.json) has one line for each of Mystical's 226 capabilities: what the dashboard, the Mini App, the Telegram bot and the phone app offer of it. [`check.py`](check.py) holds it to the source, in about three seconds, with Python alone. **Development only: no release build may import this folder.**

```sh
python3 -B contract/parity/check.py [a checkout, default this one]     # check; exit 1 names what drifted
python3 -B contract/parity/check.py --gaps                             # all a phone lacks
python3 -B contract/parity/check.py --gaps slice:git                   # by words in the line: a slice, "phase 2", desktop, native
python3 -B contract/parity/check.py --routes                           # every route found, and whose it is
```

## A line

| Field | Says |
|---|---|
| `id`, `name` | The study's ID, never used again for something else, and a short name |
| `phase` | The proposed order for the phone, 1 to 5. `desktop`: the desktop does it by itself. `none`: no meaning on a phone. A proposal, and no decision to leave anything out |
| `dashboard`, `miniapp`, `bot`, `phone` | `works`, `reduced`, `missing` or `na`, then `: ` and why. `phone` is Android and iPhone at once |
| `iphone` | Only where iPhone differs from `phone` |
| `needs` | For what the phone lacks: `slice:<name>` (built on a branch, not in the app), `app` (a screen or shared code), `native`, or `desktop` (the desktop has to change first) |
| `proof` | For what the phone has: `at` is the code, `check` the check that covers it as `file :: part of its name`, `level` how it was shown |
| `source`, `test` | The desktop's code, and a test file to start from |
| `routes`, `events`, `cards` | What of the desktop belongs to it. Each is in exactly one line. `POST queue/*#bump` is one word of a route that takes many |

A bare `missing` for the dashboard, the Mini App or the bot means that no way to it was found. `na` is something that surface can't have, and needs a reason. It is never a way to drop a capability: that is the owner's decision.

**Levels.** `source`: read, not run. `check`: a Node check over the mock desktop covers it. `emulator`: `mobile/scripts/smoke.mjs` has a step for it, over the mock. `device`: seen on a real phone; nothing is. A client method without a screen, a proposed route of the mock, a web preview or a bundle is none of these, so such a line stays `missing`.

**iPhone** has nothing, whatever the shared code can do, until `systems.iphone.built` is true. `systems.<name>.shown` caps the level for all its lines.

## What it was read from

- **Desktop:** `75978168`. The pairing work, `89bc66d1`, adds five words to `POST nodes`. They are in `coming`, so the list fits a tree with it and one without.
- **Phone:** the app at `b40dc28b`, and each later step as it is wired. What was only driven by hand on the emulator stays at `check`. What later commits or other branches have is a slice in `slices`, by branch and commit, and not counted as available.
- **Dashboard, Mini App and bot:** by reading the source. Nothing was driven for this list, and `test` says where to look, not that a behaviour is tested.
- **Android's `emulator` lines:** the smoke run has the step, and `mobile/README.md` says that it was driven. It was run again at `c93e639b`, with the match for the sidebar button corrected, at `0b15bc79` with terminals, dev servers, computer use, load and the app's own check, at `fe5806e8` with the bell, quiet hours, Git level, compact point, limit review, automations and usage, at `56e68f69` with a desktop's logins, a flow's steps and a chat's agents, each only looked at. At `a4def892` only its three new steps were run: a board, the code map, the browser's tab and the actions, an answer's views, and a link. The whole walk wasn't run again there. At `8d47f258` the way to a found message, team shares, names, the editor's line and the hook warning were driven by hand, so those stay at `check`. At `c826be8c`, which has the app's code of `6c63db29`, the whole walk was run again, with a desktop's weather, a suggested command, and the reviews of the support summary and of a critique. Those two reviews aren't confirmed in the walk, so sharing and asking stay at `check`; both were driven by hand.

## Keeping it

| When | Do |
|---|---|
| The desktop gets a route, event or card | The check names it. Put it on the line it belongs to, and say on that line what each surface does with it |
| It is a new capability | Add a line with the next number of its group |
| A fix changes what a surface can do | Change that surface's words. A fix that changes no answer here needs nothing |
| A slice is used by the app | The check names its lines. For each: what the phone has, with its `proof`, and what it still lacks in `needs`. Then remove the slice |
| A slice lands and nothing imports it | Nothing: lying in the tree isn't being in the app |
| A smoke step or a check is renamed | The check names the line whose `proof` quoted it |

## In the existing tooling (#62)

Add it to the front of `check` in `mobile/package.json`, which already runs the checks of `contract/`:

```json
"check": "python3 -B ../contract/parity/check.py && tsc --noEmit && …"
```

It needs no package, no network, no Git and no other checkout. Without a `mobile/` folder it still checks the desktop's side, and says that the app wasn't looked at.

## What it can't see

- **Whether a sentence here is true.** It knows that a file and a check's name exist, not that the check still proves the line, or that a screen works.
- **A feature that adds no route, event or card:** a new button, field, setting or bot command on something that is there. That stays with the person who makes the change.
- **Routes written another way.** It finds `path ==`, `in`, `startswith` and `endswith`, and `op`, `action` and their like up to two functions further. It doesn't find words looked up in other tables, such as those below `worklist/plan/*` and `butler/followup/*`, nor `saved-views/delete`, which is only what is left after another path. The number is a floor, and `at_least` fails when it drops.
- **A body or an answer that changes shape.** `contract/**/answers.json` and `real_answers.py` hold some of those. The check takes such a file as `{"answers": […]}` or as the bare list, and fails on one it can't read. Entries without a path need their file's one route under `one_route` in `parity.json`; an entry of a name and a body alone is something seen, and asks no route. So is an event that a chat kept (`StoredEvent`: `type`, `seq`, `turn_id`, `at`), read with a GET, whose path is words and no address. Any other entry without a status fails.
- **A recorded 403 or 404.** Neither shows that the route exists: access is checked first, and some are proposals. So a route recorded only that way can go without a word here.
- **The Mini App's own `/api/` routes, the bot's commands and the node port's levels.** `contract/backend_check.py` has the levels for the client's routes.
- **Events built from parts.** It reads the literals in `bridge/*.py` and the dashboard's own list. One that is in neither is missed.
- **Platforms.** Keyboard, Back, screen readers, text size, suspension, networks and real desktops aren't shown by anything here.
