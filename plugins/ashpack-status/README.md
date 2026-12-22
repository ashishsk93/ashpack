# ashpack-status

Status chips by the prompt, compact mode with a working popup, and an Activity page that keeps every turn's tool calls. Pages of the [AshPack](../ashpack) drawer.

<p align="center"><img src="../../docs/ashpack-status.webp" alt="ashpack-status: the status chips, compact mode's working popup, the Activity page keeping each turn, and an earlier turn brought back" width="880"></p>

## Status chips

One row:

```
◆ Opus 5.5 1M · ◕ high   ⎇ main ●1 ↑1   ctx ▰▰▱▱▱▱ 42%   session ▰▱▱▱▱▱ 23% ↻2h14m   week ▰▰▱▱▱▱ 41% ↻3d4h   app · $1.24 · 23m
```

| Mark | Meaning |
| --- | --- |
| `◆ Opus 5.5 1M · ◕ high` | model, context window, effort |
| `⎇ main ●1 ↑1 ↓2` | branch, changed files, ahead, behind |
| `ctx` `session` `week` | context used, and the usage windows, with `↻` time to reset |
| `app · $1.24 · 23m` | folder, session cost, session time |

Bars are green below 60%, amber below 85%, red from 85%. The chips refresh on a timer, on each prompt and turn, and when the model changes; a burst of these (a turn's end raises several) runs one refresh at a time, plus one more for what changed meanwhile, and git runs only while a chip that shows the repo is on.

When the context or a usage limit passes 85%, one message says so (with `/compact` for the context, the reset time for a limit). It comes once per limit in a session (again after a reload, or once the limit has dropped back under), with the chips on or off.

### Repo chips (off until you turn them on)

Four more chips show what is going on in the repo. Turn each on in the Status page.

| Chip | Shows | From |
| --- | --- | --- |
| Working tree | `rebasing · 2 staged · 3 changed · 1 new · 1 conflict · 1 stash`, or `clean` | `git status` (with `git stash list` before git 2.35), the git directory |
| Lines changed | `diff +120 −34`: the tree against `HEAD` (new files not counted) | `git diff --shortstat HEAD` |
| Last commit | `commit 2h ago · fix: login redirect` | `git log -1` |
| Pull request and checks | `PR #12 ✓ 5 checks · approved`; failing checks, running checks, draft, merged, changes asked | `gh pr view`, at most every 2 minutes; `no PR` without `gh` or a PR |

A chip that is off runs no command.

Where they sit: under the prompt in a fullscreen terminal; above it elsewhere, in a row of their own. The desktop app draws the bars as images, so the segments line up whatever its font does, and leaves out the model chip, since its own footer names the model. With a skin on, the chips and the working popup draw in the skin's palette: its green, amber and red for the bars and the repo, its accent for the model and the popup's outline.

## Compact mode

Hides tool calls, tool groups and progress pills. Replies and the spinner stay. While Claude works, a popup above the prompt, half the width, shows:

```
╭──────────────────────────────────────────────╮
│ ◆ AshPack Fix the chart labels    2/5 · 1m 4s│
│ ▸ Running npm test…          ▁▂▃▅▇▅▃▂▁▂▃▅    │
│ Tasks 2/5 ▾                                  │
│ ✓ Read the chart code                        │
│ ▸ Fix the chart labels                       │
│ ○ Run the tests                              │
╰──────────────────────────────────────────────╯
```

- The step running now, with a wave loader beside it (in the skin's accent when a skin is on); the task in hand, when Claude keeps a task list, heads the popup.
- When Claude keeps a task list, a **Tasks** card opens onto it: `✓` done, `▸` in hand, `○` to do. Click it again to fold it; on the terminal, ctrl+x tab focuses the popup and `t` opens it.
- The turn's tool calls are on the [Activity](#activity) page, which keeps them after the popup closes.

Above the prompt (the desktop app, and the terminal's main screen) the popup takes the chips' place while Claude works, so the two never stack; a fullscreen terminal keeps the chips under the prompt. When calls run side by side, the line shows the latest one still running.

Compact mode hides the tool rows of the ctrl+o transcript too: a mod sees the same rows there and cannot tell the two views apart. To read every call, turn compact mode off (`/ashstatus compact`), or open the Activity page.

## Activity

The popup closes when the turn ends; the **Activity** page of the drawer keeps it all. Open the drawer, pick Activity and leave it open beside the chat (`/ashstatus activity` opens it).

```
╭───────────────────────────────────────────────╮
│ ● TURN 6 · WORKING                     1m 35s │
│ Running npm test…                             │
│ “build the activity page”                     │
│ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ │
╰───────────────────────────────────────────────╯
l: All 9  r: Read 4  e: Edit 2  c: Command 3
✓ READ  src/auth.ts                         0.1s
✓ EDIT  src/auth.ts  +12 −3                 1.2s
✗ RUN   $ npm test                          8.4s

This session
SESSION          WORKING          TURNS
1h 02m           21m 22s          6
TOOL CALLS 3 failed  LINES 9 files  SPEND
31               +892 −60         $3.84
CONTEXT ▰▰▰▰▰▰▰▰▱▱▱▱▱▱▱▱▱▱▱▱ 41%
TIMELINE ▂▅▁▃█▄

▸ #6  build the activity page · working · 9
  #5  ship it · 10m 10s · 8
  #4  fix the clipping in the chart · 2m 10s · 4
```

That is the terminal. The desktop app draws the same page as cards: the turn in view with a coloured edge, a pulsing dot and the wave; its calls with a pill per kind; tiles for the session's numbers; the timeline as bars.

- **The turn in view**: running, what it does now with the prompt under it (the desktop adds the wave; the terminal ticks the time once a second); done, the prompt with its time, calls, time spent in tools, cost and tokens. A bar splits its calls by kind, in a hue per kind.
- **Copy summary** (`y` on the terminal) copies the turn in view as markdown: the prompt, how it ended, time, cost, calls by kind, and the files its edits changed.
- **Its calls**: the latest 12, each with how it went, its kind, the file, command, search or page it acted on (its first 200 characters), an edit's `+N −M`, and how long it took. **Show more** lists 12 more. The filters above narrow them to one kind; a filter, or another turn, starts the list at 12 again.
- **This session**: session time (from its first turn), time working, turns, tool calls (and how many failed), lines added and removed across the files edited, spend, and the context's fill.
- **Timeline**: a bar per turn, as tall as the turn was long, split by kind.
- **Turns**: the newest first. Click one to bring it into view; **← Back to now** follows the running turn again. Each is titled by your prompt; a turn Claude Code started itself by what started it: `$ cmd` for a `!` command, `/skin nord` for a slash command, a background task's summary, or *Subagent report*.

On the terminal, with the drawer focused, a filter's letter picks it (`l` for All, then the cards' `r` `e` `c` `s` `w` `a` `k` `o`) and `b` is **Back to now**.

The desktop app draws the cards as images, in the skin's colours when a skin is on, else light or dark as the app is. The page keeps the last 30 turns of the session, and the latest 500 calls of each; `/clear`, a resume and a new session start it over.

## Settings

The **Status** page of the drawer has the two switches. Under **Status chips**, a row per chip turns each one on or off, and its `↑` `↓` move it: model and effort, branch, context, session limit, weekly limits, folder, cost and time, then the four repo chips, which start off (the desktop app lists no model row, since it draws no model chip). The chips show in the rows' order, and the pick is kept across sessions. `/ashstatus` opens the page, in a pane of its own without the host, and `/ashstatus activity` the Activity page. `/ashstatus compact` and `/ashstatus chips` flip one.

## Install

```
/plugin install ashpack-status --marketplace ashishsk93/ashpack
```

Works alone; with [ashpack](../ashpack) installed first, its pages are tabs of the drawer.
