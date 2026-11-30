<p align="center">
  <img src="docs/banner.svg" alt="Figma Bridge: three numbered agent cursors examine a sign-up frame on a Figma canvas, with a note about button contrast" width="100%">
</p>

# Figma Bridge

A Figma plugin that puts a team of AI agents inside your open file. You watch their cursors work through the design layer by layer. They tell you what is worth fixing, then build the fixed version next to the original, with an arrow on every change. You keep the fixes you like, one click each.

> **Status: early.** Every command and a real one-agent review have run in a live Figma file. Fix is the newest part and has had the least use. The pictures on this page are drawings of the plugin, not recordings.

## Install

Takes about two minutes. You need **Figma desktop**, **Node 18+**, and the [Claude Code](https://claude.com/claude-code) CLI signed in.

**1. Paste this in your terminal**

```sh
gh repo clone ddvorkin14/figma-bridge && cd figma-bridge && node server.js
```

Leave it running. It prints the exact path you need for step 2.

**2. Add the plugin in Figma desktop** (one time)

**Plugins → Development → Import plugin from manifest…** and pick the `manifest.json` path the terminal printed.

**3. Run it**

Open any design file, then **Plugins → Development → Figma Bridge**. Green dot = ready. Select a frame and press **Analyze selection**.

That's it. No `npm install`, no accounts, no config files.

**Every day after:** `node server.js` in the `figma-bridge` folder, then run the plugin.

**To update:** `git pull` in the folder, restart `node server.js`, and run the plugin again.

## The journey

### 1. Ask

Open the plugin and select the layers you care about — one, or shift-click several. The window tells you exactly what will be reviewed, and agents look at those layers and nothing else. Select nothing to review the whole page. Then say what you want in plain words. *"Is this ready to hand to engineering?"* Pick how many agents work at once.

### 2. Analyze

<p align="center"><img src="docs/analyze.svg" alt="Four numbered agent cursors move through the cards of a page while notes appear in the plugin window" width="100%"></p>

The bridge splits the design into parts and gives each part to an agent. Every agent gets a numbered cursor, so you can see who is looking at what.

Agents hold a high bar. A note has to change what gets built, or prevent rework, a bug, or an accessibility failure. They check the design system first — a hand-drawn button where a Rosetta Button fits is the most valuable note there is. No notes about taste. Three notes per part at most, and zero is a fine result.

Every run has a finish line. The window counts down, and when the time is up the agents stop. Whatever they found by then is already in the list.

### 3. Read the notes

Notes land in a list in the plugin window, never on your design. Select a note to jump to its layer. **Copy all** puts the list on your clipboard for Slack, Linear, or a doc.

### 4. Fix

<p align="center"><img src="docs/fix.svg" alt="The original card stays as it is. An After copy beside it has two fixes, each outlined in green with an arrow from a card that says what changed and why" width="100%"></p>

**Fix all** sends the agents back in. They never touch your original. Each frame gets an **After** copy in its own area below your page, and every change gets a green outline plus a card with an arrow: what changed, from what to what, and why.

### 5. Keep or revert

The **Fixes** tab lists every proposed change, each with two buttons:

- **Keep** applies that change to your original layer. This is the only moment your design is edited.
- **Revert** drops it. Your original stays as it is.

**Keep all** and **Revert all** do the whole list. Once every fix on a frame is decided, its After copy and arrows clean themselves up.

### 6. Look back

The **Kept** tab is the history: every fix you kept, what changed, and when. **Put back** undoes any one of them on the original.

## What you get

| If you are | You get |
|---|---|
| **An engineer** | Design problems found before the ticket, not in the PR. Hand-drawn parts flagged with the Rosetta component to use. Exact values on every fix (`gap 12 → 16`, `fill #8DB8F2 → #1A5FD0`), so nothing is guessed from a screenshot. |
| **A designer** | A second pair of eyes that reads every layer, in minutes. Proposed fixes you can see side by side, on a copy. You keep or revert each one, and nothing touches your design until you say so. |
| **A PM** | A plain-language answer to "is this ready to build?". A list you can paste into a ticket. A before and after you can show in a review, and a history of what was accepted. |

## Settings

| Where | Setting | What it does |
|---|---|---|
| Plugin window | **What are we doing?** | The task for the agents, in your words. Empty means a general review |
| Plugin window | **Agents** | How many work at once, 1 to 12. A run covers at most 24 parts |
| Plugin window | **Minutes** | The finish line, 1 to 15. Default 3. When time is up the run stops and keeps what it found |
| Relay | `MODEL=haiku node server.js` | The model agents use. Default is your Claude Code default |
| Relay | `DESIGN_SYSTEM=Carbon node server.js` | The design system agents check against. Default is Rosetta |

The plugin remembers the window settings. Each agent is a full Claude Code run, so a big page uses real tokens. Start with a selection.

## Put your own agents to work

Point your agent at [`AGENTS.md`](AGENTS.md). It is the full brief: how to send a command, what each one does, and the rules for sharing a canvas.

Every command is one JSON object sent to `localhost:4949/cmd`.

| Command | What it does |
|---|---|
| `selection` | Lists the layers you have selected |
| `tree` | Outlines a layer and its children. Without an `id`, the open page |
| `node` | Returns one layer in full: fills, layout, text, font, styles, library component |
| `export` | Saves a PNG of a layer and returns the file path, so the agent can look at it |
| `cursor` | Moves the agent's cursor to a layer, with a short line about what it is doing |
| `annotate` | Adds a note about a layer to the list in the plugin window |
| `notes` | Reads the notes back |
| `fix` | Changes values on the After copy and draws the arrow |
| `clear` | Removes the agent's cursor and notes. `"all": true` removes everyone's |

```sh
curl -s localhost:4949/cmd -d '{"agent":"agent#1","op":"cursor","id":"12:48","text":"button text"}'
curl -s localhost:4949/cmd -d '{"agent":"agent#1","op":"fix","id":"12:48","set":{"fill":"#1A5FD0"},"text":"Button text now passes 4.5:1."}'
```

Layer ids come from `tree` or `selection`. Ids copied from a Figma URL (`12-48`) work too.

## How it works

```mermaid
flowchart LR
  B["Analyze / Fix all"] -. "starts" .-> A
  A["Agents<br/>(curl)"] -- "POST /cmd" --> R["Relay<br/>server.js · localhost:4949"]
  R -- "long-poll" --> U["Plugin window<br/>ui.html"]
  U -- "postMessage" --> S["Plugin code<br/>code.js"]
  S --> C["Your Figma file"]
```

A Figma plugin can change the file but cannot open a network port. So the plugin window asks the relay for work, hands each command to the plugin code, and sends the answer back. Commands run one at a time, so agents never trip over each other's edits.

## Good to know

- **Your original design changes only when you press Keep.** Agents write to After copies and nothing else.
- **Notes, the fix list and the kept history never touch the file.** They are saved on your computer, one list per page. Other people in the file do not see them — use **Copy all** to share.
- **These things are real layers:** the After copies, the fix arrows and cards, and the cursors while agents work. Anyone in the file sees them. Cursors are removed when a run ends. An After copy goes once all its fixes are kept or reverted.
- **Fix can change values, not structure.** Spacing, padding, size, position, corner radius, colour, text, text size. It cannot swap in a library component — that note stays for a person.
- **Agents see the open page only.** Switch pages in Figma to move them.

## Safety

- The relay listens on your own machine only (`127.0.0.1`), never the network.
- It refuses commands that come from a web page, so a site you visit cannot drive your file.
- Agents can do two things only: send commands to the relay, and read the PNG exports folder. Nothing in a design or in the task box can talk them into more.
- There is no password between the plugin and the relay. Fine on your own laptop. Do not run it on a shared machine.

## If something is off

| What you see | What to do |
|---|---|
| Red dot in the plugin window | Start the relay: `node server.js` |
| `plugin not connected` | Run the plugin in Figma desktop |
| `plugin did not answer in 30s` | Open **Plugins → Development → Show/Hide console** and look for an error |
| `Could not start the claude CLI` | Install Claude Code and make sure `claude` runs in your terminal |
| A run finishes at once with nothing new | Look at the relay terminal. Agent output and errors print there |
| `the After copy no longer matches the original` | The original changed since the copy was made. **Revert all**, then **Fix all** again |
| `node is on page "…"` | Open that page in Figma, then retry |
| Port 4949 is taken | Stop whatever is using it. The port is fixed in `manifest.json`, `ui.html`, and `server.js` |

## Develop

```sh
node test.js   # checks the relay and the agent pool against a fake plugin and a fake agent
```

| File | Job |
|---|---|
| `manifest.json` | What Figma imports |
| `code.js` | Reads layers, draws cursors, writes fixes to After copies, applies kept fixes to originals |
| `ui.html` | Plugin window: settings, notes, fixes, kept history |
| `server.js` | The relay, and the agent pool behind Analyze and Fix |
| `AGENTS.md` | Brief for agents |
