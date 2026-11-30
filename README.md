<p align="center">
  <img src="docs/banner.svg" alt="Figma Bridge: three named agent cursors examine a sign-up frame on a Figma canvas, with a note about button contrast" width="100%">
</p>

# Figma Bridge

A Figma plugin that lets AI agents work inside your open Figma file. Each agent gets a named cursor on the canvas, so you watch it move from node to node and leave notes as it goes.

Run one agent or ten. Each one picks a name, and the name sets its cursor colour.

> **Status: early.** Every command and a real one-agent review have run in a live Figma file. The Analyze button is new. Expect rough edges.

## What you need

- Figma desktop (Mac)
- Node 18 or newer
- The [Claude Code](https://claude.com/claude-code) CLI (`claude`), signed in — the Analyze button runs it
- Or bring your own: any agent that can run `curl` can drive the bridge

No `npm install`. There are no dependencies.

## Set it up

**1. Get the code and start the relay**

```sh
git clone git@github.com:ddvorkin14/figma-bridge.git
cd figma-bridge
node server.js
```

Leave that terminal open. The relay is the one thing that runs locally — it passes messages between your agents and Figma.

**2. Add the plugin to Figma**

In Figma desktop: **Plugins → Development → Import plugin from manifest…** and pick `manifest.json` from this folder. You do this once.

**3. Run it**

Open a design file, then **Plugins → Development → Figma Bridge**. A small window shows a green dot when it reaches the relay.

**4. Check it works**

```sh
curl -s localhost:4949/cmd -d '{"agent":"me","op":"tree","depth":1}'
```

You get back the layers on the open page.

## Analyze

Click **Analyze** in the plugin window. The bridge splits your selection into parts — or the whole page, if nothing is selected — and sends a pool of Claude agents at them, one part each. You watch the cursors work through the layers. Each agent leaves a note beside the frame for every real problem it finds: spacing, alignment, contrast, text size, wording, consistency.

- **Stop** ends the run. Notes already written stay.
- **Clear notes** removes every cursor and note on the page.
- Agents run 8 at a time, over at most 24 parts. Change the pool with `AGENTS=12 node server.js`.
- Pick the model with `MODEL=haiku node server.js`. Without it, agents use your Claude Code default.

Each agent is a full Claude Code run, so a big page uses real tokens. Start with a selection.

## Put your own agents to work

Point your agent at [`AGENTS.md`](AGENTS.md). It is the full brief: how to send a command, what each one does, and the rules for sharing a canvas.

With Claude Code, something like:

```
Read ~/figma-bridge/AGENTS.md. Then review the frame I have selected in Figma.
Use three agents: spacing, contrast, and copy. Leave a note on each problem.
```

## Commands

Every command is one JSON object sent to `localhost:4949/cmd`.

| Command | What it does |
|---|---|
| `selection` | Lists the layers you have selected |
| `tree` | Outlines a layer and its children. Without an `id`, the open page |
| `node` | Returns one layer in full: fills, layout, text, font |
| `export` | Saves a PNG of a layer and returns the file path, so the agent can look at it |
| `cursor` | Moves the agent's cursor to a layer, with a short line about what it is doing |
| `annotate` | Puts a note next to a layer |
| `clear` | Removes the agent's cursor and notes. `"all": true` removes everyone's |

```sh
curl -s localhost:4949/cmd -d '{"agent":"contrast","op":"cursor","id":"12:48","text":"button text"}'
curl -s localhost:4949/cmd -d '{"agent":"contrast","op":"annotate","id":"12:48","text":"White on #8DB8F2 is 2.0:1. Needs 4.5:1."}'
```

Layer ids come from `tree` or `selection`. Ids copied from a Figma URL (`12-48`) work too.

## How it works

```mermaid
flowchart LR
  B["Analyze button"] -. "starts" .-> A
  A["Agents<br/>(curl)"] -- "POST /cmd" --> R["Relay<br/>server.js · localhost:4949"]
  R -- "long-poll" --> U["Plugin window<br/>ui.html"]
  U -- "postMessage" --> S["Plugin code<br/>code.js"]
  S --> C["Your Figma file"]
```

A Figma plugin can change the file but cannot open a network port. So the plugin window asks the relay for work, hands each command to the plugin code, and sends the answer back. Commands run one at a time, so agents never trip over each other's edits.

## Good to know

- **Cursors and notes are real layers.** They live in one locked layer named `Figma Bridge (agents)`. Anyone else in the file sees them, and they show up in undo history. Run `clear` with `"all": true` when you are done.
- **Cursors leave when the plugin closes. Notes stay** until you clear them.
- **Agents see the open page only.** Switch pages in Figma to move them.
- **Plugins cannot create real multiplayer cursors.** These are drawn ones: an arrow, a name tag, and an outline around the layer.

## Safety

- The relay listens on your own machine only (`127.0.0.1`), never the network.
- It refuses commands that come from a web page, so a site you visit cannot drive your file.
- Analyze agents can do two things only: send commands to the relay, and read the PNG exports folder. Text inside a design cannot talk them into more.
- There is no password between the plugin and the relay. Fine on your own laptop. Do not run it on a shared machine.

## If something is off

| What you see | What to do |
|---|---|
| Red dot in the plugin window | Start the relay: `node server.js` |
| `plugin not connected` | Run the plugin in Figma desktop |
| `plugin did not answer in 30s` | Open **Plugins → Development → Show/Hide console** and look for an error |
| `node is on page "…"` | Open that page in Figma, then retry |
| `Could not start the claude CLI` | Install Claude Code and make sure `claude` runs in your terminal |
| Analyze finishes at once with no notes | Look at the relay terminal. Agent output and errors print there |
| Port 4949 is taken | Stop whatever is using it. The port is fixed in `manifest.json`, `ui.html`, and `server.js` |

## Develop

```sh
node test.js   # checks the relay against a fake plugin
```

| File | Job |
|---|---|
| `manifest.json` | What Figma imports |
| `code.js` | Reads layers, draws cursors and notes |
| `ui.html` | Plugin window. Talks to the relay |
| `server.js` | The relay, and the agent pool behind Analyze |
| `AGENTS.md` | Brief for agents |
