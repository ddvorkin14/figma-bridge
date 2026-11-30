# Figma Bridge: instructions for agents

Figma Bridge lets an agent read a Figma file and show its work.
Each agent has a cursor with its name. The user sees the cursor move in Figma desktop.
Notes go to a list in the plugin window, not to the canvas.

## Before you start

1. Make sure that the relay runs: `node ~/figma-bridge/server.js`.
2. Make sure that the user started the Figma Bridge plugin in Figma desktop.
3. If a command returns `plugin not connected`, stop. Tell the user to start the plugin.

## How to send a command

Send one JSON command with `curl`. Always include your `agent` name. Use the same name each time.

```
curl -s localhost:4949/cmd -d '{"agent":"spacing","op":"tree","depth":2}'
```

Each reply is JSON: `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`.

## Commands

| op | Fields | Result |
|---|---|---|
| `selection` | none | The nodes that the user selected. |
| `tree` | `id` (optional), `depth` (default 2) | A summary of the node and its children. Without `id`, the current page. |
| `node` | `id` | The full properties of one node: fills, layout, text, font. |
| `export` | `id` | A path to a PNG file. Read the file to see the node. |
| `cursor` | `id`, `text` (optional), `follow` (optional) | Moves your cursor to the node. `text` shows what you do. |
| `annotate` | `id`, `text`, `native` (optional) | Adds a note to the list in the plugin window. The note links to the node. |
| `clear` | `all` (optional) | Removes your cursor and your notes. `all: true` removes the cursors and notes of all agents. |

## Rules

- Before you examine a node, move your cursor to it. Then the user can follow your work.
- Examine the nodes one at a time. Call `tree` first, then `node` or `export` for each child.
- If `tree` returns `truncated`, call `tree` again with a child `id`.
- Write one finding in each note. Keep each note shorter than 200 characters.
- A person reads the notes. Write plain sentences. Say what is wrong and what to change.
- Do not set `follow` when other agents work at the same time. `follow` moves the viewport of the user.
- Do not set `native` unless the user asks. `native` writes into the file, and `clear` cannot remove it.
- Cursors are real layers in the file. Other people in the file see them. Notes are not in the file.
- When the user accepts your findings, call `clear`.
- The `cursor` and `annotate` commands work only on the page that is open in Figma.
