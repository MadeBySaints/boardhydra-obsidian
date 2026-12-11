# BoardHydra for Obsidian

Sync your [BoardHydra](https://boardhydra.com) boards with your vault, both ways. Each board, list and card becomes
a note, linked board → lists → cards, so the graph view shows your boards as trees. Labels become `#bh/…` tags.
Needs a paid BoardHydra plan: **Pro**, **Business** or **Enterprise**.

![A card as a note: properties, description and checklist, with its local graph showing the checklist, people, tags and notes around it](images/card-note.png)

![Two synced boards in the graph view, colored by board, with finished items highlighted](images/graph.png)

## Connect
1. Install the plugin and turn it on.
2. Settings → BoardHydra → **Connect**. Your browser opens BoardHydra. Sign in and choose **Connect**.
3. Obsidian opens again and finishes. If it doesn't, copy the code from the page into **Paste code**.
4. Choose the boards to sync.

![The plugin settings: account, boards to sync, folder, Kanban note and checklist notes](images/settings.png)

Disconnect any time in the plugin settings, or on the website under Account → Integrations.

## What you get
```
BoardHydra/
  My board.md            ← the board: links to its lists
  My board/
    Lists/
      To do.md           ← a list: links to its board and its cards
    Fix login.md         ← one note per card (links back to its list)
    Notes/
      Sam Lee – Fix login (2026-11-17 14.38).md   ← each note someone wrote on a card
    _Kanban.md           ← optional, for the Kanban plugin (Settings → Kanban note)
    _archive/            ← cards archived in BoardHydra
    _conflicts/          ← your version, when both sides changed a card at once
```

Board and list notes are rewritten by the plugin; edit cards, not them.

A card note:
```markdown
---
bh_id: 6f1c…            # don't edit
bh_board: 2a9e…
bh_updated: 2026-11-17T10:00:00Z
list: "[[BoardHydra/My board/Lists/To do|To do]]"
tags: [bh/Bug, idea]
members: ["[[Sam Lee]]"]
start: 
due: 2026-11-21T17:00:00Z
done: false
pinned: true            # only on a pinned card
Priority: High          # one property per custom field on the board
Estimate: 3
bh_fields: [Priority, Estimate]   # don't edit
waits_for: ["[[Design]]"]         # cards this one waits for
---
The description, in Markdown.

## Checklist: Steps
- [x] one
- [ ] two
  - [ ] a sub-item

## Links
- [Example](https://example.com)
```

- **Edit a note**: the card updates in BoardHydra about 2 seconds after you stop typing.
- **Custom fields** are properties named after the board's fields. Change a value to change the card; empty it to
  clear it. A choice takes the option's name, a date looks like `2026-11-30`, a tick box is `true` or `false`. A field
  named like one of the plugin's own properties (such as `due`) gets ` (field)` added. Make or rename fields in
  BoardHydra.
- **Dependencies**: `waits_for:` lists the cards a card waits for, as links, so they connect in the graph. Add or
  remove links to change it (`waits_for: []` clears it). BoardHydra refuses a loop.
- **Sign-offs**: a card that needs everyone's sign-off has `signoff: true` and `bh_signed_off:` with who has signed.
  Sign off in BoardHydra; you can turn the requirement on or off from the note.
- **Drive files and commits** pinned to a card show as `bh_drive:` and `bh_commits:` links (read-only).
- **Rename the file**: the card is renamed.
- **Change `list:`** (the list's name or a link to its note), or drag a card in the Kanban note: the card moves.
- **Labels are tags** starting with `bh/` (spaces become `-`, so "High priority" is `#bh/High-priority`).
  Add or remove them to change the card's labels. Your own tags, and any properties you add, are kept.
- **Members are links**, so each person shows up in the graph next to their cards.
- **Notes on cards** (the Notes section at the bottom of a card in BoardHydra) each get their own note in `Notes/`,
  linked to the card and to the person who wrote it. Edit or delete your own there and it syncs; other people's
  notes are read-only. To write one, open a card note and run **Add a note to this card**.
- **Graph colors**: boards, lists, checklists, notes and archived cards each get a color; checklist items are red
  until they're done, then green; cards take their first label's BoardHydra color (in board order), and gray-green
  without one. The groups update when labels change. Your own color groups are kept and come first. Turn it off
  under **Color the graph by label**.
- In the graph view, turn on **Tags** under Filters to see labels as nodes too.
- **Checklists in the graph**: each checklist, item and sub-item gets a small note in `Checklists/<card>/`, linked
  card → checklist → items → sub-items, so checklists sprout around their card in the graph. They're read-only (edit
  checklists in the card note) and have `done: true` once ticked, so a graph group like `[done:true]` can color
  finished items. Turn them off under **Checklist notes** in settings.
- **New note in a board folder**: a new card in the `list:` you give (or the first list).
- **Delete a note** (or move it to `_archive/`): the card is archived in BoardHydra, never deleted. Restore it from
  the board's archive. A pinned card is asked about first.
- **Archived cards** move to `_archive/` with `archived: true`, linked from the board's `Archived cards` note, so they
  leave their list but stay connected in the graph.
- **Changes in BoardHydra** show up live. Renaming a board there renames its folder and board note here too (turn this off under **Rename folders with boards**).
- **Both changed at once**: the note shows the BoardHydra version, and yours is saved in `_conflicts/`.
- **A change BoardHydra refuses** (your permissions don't allow it, the card is pinned, it's still waiting for
  sign-offs, or the board has no pin left) is undone in the note, with a notice saying why. The rest of your edit is
  still saved. If a name, description, checklist or link was refused, your version is saved in `_conflicts/`.

- **Pinned cards** stay at the top of their list, in the list note and the Kanban note:
  - Add `pinned: true` to pin a card, and set `pinned: false` to unpin it. Removing the line changes nothing.
  - A pinned card can't move to another list until it's unpinned. You can unpin and change `list:` in the same edit.
  - Deleting or archiving its note asks **Archive** or **Keep**. Archiving removes the pin.
  - How many cards a board can pin depends on the plan of whoever owns it: Free 1, Pro one for each team member,
    Business unlimited. Pinning, unpinning and archiving a pinned card need permission to pin on the board.
  - The `pinned` property belongs to the plugin. If you used a property with that name for something else, the plugin
    takes it over.

- **New lists and labels** come from notes too:
  - A new note in `Lists/` makes a list with the note's name (or its `name:` property). The note then becomes the
    list's note.
  - A card whose `list:` names a list the board doesn't have makes that list.
  - A card tagged `bh/…` with a label the board doesn't have makes that label, in a color the board isn't using yet.
    To choose the label's exact name and color, add `new_labels:` to the card:
    ```yaml
    tags: [bh/Needs-review]
    new_labels:
      - { name: Needs review, color: sky }
    ```
    Colors: green, yellow, orange, red, purple, blue, sky, lime, pink, black.
  - Turn this off with **Create lists and labels from notes** in the settings; then unknown lists and labels are
    skipped, with a notice. Making them needs permission to manage lists and labels on the board.

Members are added in BoardHydra. A member name in the note that isn't on the board is skipped, with a notice.

## Tidy up a board with AI
[prompt.md](prompt.md) is a ready-made prompt for Claude, Codex, Gemini or another AI. It turns a messy board into a
clean graph: every card linked to its list, short names, a label on every card, and big tasks broken into checklists
with sub-items. The AI shows you its plan first and only changes notes after you say yes.

| Before | After |
| --- | --- |
| ![Before: a messy board in the graph, a grey tangle of unlabeled cards](images/tidy-before-graph.png) | ![After: the same board tidied, cards in label colors with their checklists](images/tidy-after-graph.png) |

More before/after pictures, of the board, table, calendar, timeline, dashboard and map, are in [prompt.md](prompt.md).

## Requests
Sync uses your plan's API requests: one per board when Obsidian starts, one per change you make. Live updates are free.
Requests included each day: Pro 500, Business 2,500, Enterprise 20,000.

## Keys and limits
Each connected vault has its own key, and it counts toward your plan's API keys along with any keys you made yourself
(Pro 10, Business 25, Enterprise 100). If you're at the limit, connecting a vault says so: remove a key under
**Account → Plan, billing & API** on the website, then connect again. Reconnecting the same vault replaces its old key.

Sync pauses, with a message in the status bar, if your account is suspended, if your plan no longer includes Obsidian
sync, or if your organization requires two-factor sign-in and you haven't turned it on. Fix it in BoardHydra, then
choose **Sync now**.

## Disclosures
- **Account required:** you need a BoardHydra account ([boardhydra.com](https://boardhydra.com)).
- **Payment required:** syncing needs a paid BoardHydra plan, **Pro**, **Business** or **Enterprise**. The plugin itself is free and open source (MIT).
- **Network use:** the plugin connects only to your BoardHydra server (`boardhydra.com` unless you change **Server** in
  the settings), to read and update your boards and receive live updates. BoardHydra notes which of your boards the vault reads, to
  show it next to those boards. The plugin sends nothing anywhere else, and has no telemetry or ads.
- **Files:** it only reads and writes inside the BoardHydra folder of your vault (set in the settings), plus its own settings file
  and, while **Color the graph by label** is on, the color groups in the graph view's settings (`.obsidian/graph.json`;
  only groups whose query starts with `tag:#bh/` or `[bh_` are changed).

## Privacy
Its key is stored in this vault's plugin settings (`.obsidian/plugins/boardhydra/data.json`). Treat that file like a
password, and leave it out of public vault backups.

## Develop
This repository receives releases: the plugin is developed alongside BoardHydra and published here, so please open an
issue rather than a pull request.
```
npm install
npm run dev      # rebuilds main.js on change
npm test         # note format tests
npm run build    # type-check + production bundle
```
Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/boardhydra/` of a test vault to try it,
and set **Server** in the settings to a local BoardHydra.

## Release
A pushed version tag (no `v`) runs the workflow, which lints, tests, builds, attests and publishes `main.js`,
`manifest.json` and `styles.css`. Obsidian picks new releases up from GitHub.
