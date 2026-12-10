# Right rail rework: PROJECT pane, Git ▸ Review, Automations

Approved by the user on 2026-12-11 after five rounds on the design boards
`sidebar-panes-r2` … `sidebar-panes-r5`. The mockups are HTML files in the main
checkout's `.mystical/drafts/sidebar-panes/` (git-ignored):

| What | Mockup |
|---|---|
| PROJECT overview, This chat plan page, Project tasks page, Branches | `5a-project-work.html` |
| Docs, Docs text search, Design, Views | `5b-project-pages.html` |
| Git ▸ Review section | `2-git-review.html` |
| Automations pane, New (prompt-first) tab, editor tab | `3-automations.html` |

The mockups are drawn in the amroth theme with stand-in data. Build with the
dashboard's own theme tokens and components so every theme still works. Copy the
layout and the behaviour, not the hex values.

## Rail

Order: `HOME | SESSION FILES TERMINALS GIT PROJECT | AUTO (LEARN, RIVENDELL when on) | USAGE`.

- **Removed tiles:** COUNCIL (it moves into GIT), BRANCH, DOCS, WORK, DESIGN and VIEWS (these move into PROJECT).
- **PROJECT:** the badge is what needs you (open work items plus branches ready to land). Its tooltip names each count. Scope is `project`.
- **GIT** takes over COUNCIL's tile tone: ok when passed, ask when it stopped and waits on you, accent while a run goes.
- A saved rail order that names removed ids must still load; drop unknown ids.

These stay as they are: HOME, SESSION, FILES, TERMINALS, USAGE, and the GIT pane's existing content.

## Git ▸ Review (was COUNCIL)

The Git pane is unchanged except for a **Review** section placed directly under **To push**. Everything COUNCIL does today stays reachable.

**Not run:**
- One line on what Review does (reviewers read this branch's diff and score it; the session fixes what they find, up to N rounds, until it clears the bar).
- What it will review (N commits · N files).
- A **Run review** button.
- A ⚙ that opens the council settings.

**After a run:**
- The score out of 10, the round (r/N), each reviewer's mark and score, and the bar.
- Findings grouped as **Blocks** and **Advice**. Each has **Send**; there is also **Send all to the session**.
- **Full report ↗**, which opens today's full CouncilPanel (the round chart and everything else) as a main-area tab.
- If a finding blocks the push, the push card shows one warning line: "⚠ Review: N finding(s) block this push".

Rename COUNCIL to **Review** in user-facing words. Internal names (council.py, endpoints) may stay.

## PROJECT pane

**Top:** a small mono label `PROJECT` and a `+ Task` button. No project title, no branch chip, no search icon.

**Overview, in order:**

1. **This chat**, folded, in the accent tint. It shows:
   - the plan's title and `done / total`
   - a progress bar
   - the current step and the next one
   - counts: now / to do / done
   - chips for what this chat made: `N boards · N views`. The chips open those pages scrolled to "In this chat".
   - **All N ›**, which opens the plan page.

   Data comes from the chat plan (bridge/chatplan.py).
2. **Project tasks**, folded. It shows:
   - only the items that need you or are building, as rows with their question/part and Answer
   - counts: need you / building / next / done
   - **All N ›**, which opens the tasks page.

   Data comes from the worklist (bridge/worklist.py).
3. **In this project**: rows for Branches (`N ready to land`), Docs (count), Design (count · N unsent) and Views (count). Each opens its page.

**Every page** has a back bar, `← Project`, with the page's name and its actions on the right.

### This chat's plan page

The page must stay usable with hundreds of steps:
- search ("Find a step") and a `done/total` chip
- filter chips: Open / Done / All
- groups: NOW, UP NEXT, DONE
- long runs folded into one expandable line (by phase when steps have phases, else "N more steps")
- sub-steps shown under a step
- footer: "Change the plan"

Everything today's plan UI in WorkPanel does stays (marking, editing, its menu).

### Project tasks page

Everything today's WorkPanel does stays: Start (flow and branch picking), Answer, refine, edit, add, Bring in, Bring in many, Ask the agent. On top of that:
- search ("Find a task")
- filter chips: Open / Needs you / Mine (added from this chat) / Done
- groups with counts; long groups fold to "N more …"
- rows say "added from this chat" where that's true

### Branches page

Today's BranchesPanel, **unchanged**, under the back bar. The only addition is a **?** in its header. It toggles a "How branches land" explainer:
1. Each branch hangs under the branch it goes into.
2. A row shows its one next step (commit, push, PR, resolve, Land).
3. Land merges it in, runs the checks, then removes its worktree and branch, in a fresh chat.
4. Land N on a parent lands every ready child. The rail's count is those.
5. The broom removes branches that landed and that nothing uses.

Below the steps, a "Read the full guide" link. Remember whether the explainer is open.

### Docs page

Everything DocsPanel does stays:
- the shelves as filter chips (All, Wiki, Guides, Specs, …, More ▾), and Notes on docs as a row at the end
- Generate (two-step outline, then pages)
- the per-doc "⚠ N files it's about changed since" flag, plus a banner "N wiki pages are out of date · Update N"
- comments, sending a doc to a teammate, and opening a doc in a main-area tab

Rows: an icon, the name, the path in mono, a shelf tag, then **the summary on its own full row**, then the date, the note count and the stale flag. Rules between rows.

**Search** has three modes, picked with a segmented control:
- **Titles**: today's search.
- **Paths**: substring match on folder and file names.
- **Text**: grep through the docs' contents. Reuse the bridge's existing `local/files/grep`, limited to the doc files' paths. Show "N matches in N docs", each doc's path with its match count, and its matching lines with line numbers and the match highlighted. Clicking a line opens the doc at that line.

### Design page

In order:
1. **In this chat**: a strip of the boards this chat made. Needs the board → chat link below.
2. **Design language**, everything DesignSystem shows today, reorganised:
   - the feel and avoid words from DESIGN.md (when there is one)
   - the colours found, as named swatches
   - type, radius, theme
   - counts of CSS variables and components (expand to see them, with the component finder)
   - the linked or found systems tagged by kind
   - actions: Open (DESIGN.md), Redraft from code, Link or import, and Create when there's no system
3. **Boards**: rows with a preview, the title, `N pages · N unsent · date`, a full-row description (when the board has one), and **From ‹chat title› ↗**, which opens that chat. A `THIS CHAT` tag goes on boards from this chat. Row ⋯ has Delete.
4. The "Open an address to point at" field.

### Views page

1. Search over names **and** descriptions, plus a kind filter.
2. **In this chat**: a strip of every view drawn in this chat (show_data events in its transcript), saved or not. Unsaved ones carry **SAVE**. Clicking one opens it.
3. **Saved in this project**: rows with a thumbnail, the name, the kind and the date. Below that, the description on its own full row, then "Saved from ‹chat› ↗", then the row's actions (Send to Telegram, Export, Remove). Rules between rows.
4. A view always opens in a **main-area tab** (zoom/pan for big diagrams). It never renders full-size in the pane. That fixes today's bug where one large diagram fills the pane and nothing scrolls.

### New bridge data

- `design_board.put`: record the session id that made the board (`session`), and return it, with the chat's title, from the boards listing.
- Saved views: record the session id they were saved from, and return it with the chat's title.
- Items made before this change have no link. Show nothing for them; don't guess.

## Automations

**AUTO** keeps its own tile below the separator. Automations aren't per-project.

**The pane:**
- a header label and **+ New**
- a "Next 24 h" strip: a time axis with a dot per upcoming run and a "now" marker
- groups **Needs you** / **On** / **Off**
- each row has:
  - the name
  - the trigger in words and the project as a chip
  - the **last 10 runs** as ticks (ok / asked / failed / none)
  - when it runs next (relative, plus the clock time), or `running` / `needs you` / `off`

  Clicking a row opens its editor tab.

**New**, and opening a row, use a **main-area tab**, never a dialog, so a draft survives leaving the tab. The tab shows a dot while unsaved.

**The New tab:**
- "What should run on its own?" with a big prompt box (@file, /skill)
- **Set it up ↵**, which turns the sentence into settings: when, project (default: the chat you came from), may (permission mode), and where runs go. Use an agent or model call, whichever the bridge already does for this kind of thing. If none fits, use a deterministic parser for the common phrasings and say what it couldn't parse.
- a **Preview · nothing saved yet**, which is the same preview the full form shows:
  - IT WILL: the sentence, with each part as a token you can edit
  - NEXT RUNS: the next three times
  - TEST RUN: Run it once now, plus the cost per run
  - **Open the full form** and **Create**
- "Or start from one of these": starter templates (Daily standup, Watch a folder, Nightly tests, Only if something changed, Bot command, Blank)

**The editor tab, for an existing automation:**
- the name, an on/off switch and **Run now**
- one sentence of editable tokens: when, model, project, may, chat (new each time / one that continues)
- the prompt box as the main element
- an **Only run if** gate (command or script, with today's "draft a script with an agent" and "Test the check")
- a right column:
  - this week's runs
  - the last runs (status, when, what it said, cost), with all ↗ opening their chats
  - cost per run and per month
  - Duplicate, Delete
- changes save as you go

The full form keeps everything today's Form supports: every trigger kind (timer with an optional check, times a day, once, path, telegram), mode, and chat new/same.

## Out of scope

- **The Mini App:** it keeps its own copies of these panes. The bridge changes must not break it.
- **The Telegram bot.**
