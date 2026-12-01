# Todo plan map

Product design draft for the macOS desktop dashboard.

## Reader and purpose

The reader is the engineer planning the next day or two of agent work. Some todos cannot start until others finish, so open work forms a directed acyclic graph: a forest of chains and merges rather than one tree. The status and project lists cannot show that shape. The **Map** lays the same todos out on a canvas. You see what blocks what, connect work by dragging, and gather todos into groups such as today and tomorrow. Selecting a node opens the same details as the list.

The map adds to the todo view and replaces nothing. Every list feature keeps working: quick add, priorities, notes, folders, keyboard shortcuts, undo, starting and linking sessions. Dependencies and groups also appear in the list and its details, so they can be managed without the canvas.

## Where it lives

The **By todo** sidebar gets a third section between **Status** and **Projects**:

```
STATUS
  ○ Open            8
  ◐ In progress     1
  ✓ Done            1
PLAN
  ⌗ Map             3 ready
  ▣ Today           2
  ▣ Tomorrow        2
  ▣ Release 0.2     4
PROJECTS
  ● agent_log_viewer 6
```

- **Map** opens the canvas at `#plan`. Its count is the number of open todos that are ready to start.
- Each group opens as a list, like a project does, at `#plan/group/<id>`. The heading has **Show on map**. Open counts are shown beside each group. A past-dated group with unfinished work uses the warning tone.
- A selected node keeps its address at `#plan/<todo-id>`.

## Dependencies

An edge from A to B means **A blocks B**: B depends on A and should wait until A is done. Edges point left to right on the map.

- **Blocked and ready are derived.** An open todo with any unfinished blocker is **blocked**. An open todo whose blockers are all done is **ready**. Neither is stored. Dependencies are advisory: a blocked todo can still be started, edited or finished.
- **No cycles.** Self-edges, duplicates and any edge that would close a loop are refused, with live feedback while dragging and a check on the server.
- **In the list,** a blocked row shows a lock and “Blocked by Title”, or “Blocked by 2”. Sorting does not change.
- **In the details,** a **Dependencies** field lists **Blocked by** and **Blocks** as chips. Click a chip to open that todo, or remove it with ×. **Add blocker** searches open todos and leaves out any that would create a cycle.
- Finishing a todo that unblocks others shows “Canvas view is ready to start” in a toast.
- Deleting a todo removes its edges. **Undo** restores the todo with its edges and group.

## Groups

A group is a frame of todos you plan to do together. Most groups are days, but you can name them anything.

- **Dated groups roll over.** A group may carry a date. Without a name, its label comes from the date: **Today**, **Tomorrow**, **Yesterday**, or a weekday and date. Tomorrow's **Today** group reads **Yesterday · 2 unfinished**, with **Move unfinished to today**. That action moves open members into today's group and creates the group if it does not exist yet.
- **Named groups** such as “Release 0.2” or “Waiting on review” work the same way, with or without a date.
- A todo belongs to at most one group. Drop a node inside a frame to join it, or drag it out to leave. The details have a **Group** field for the same choice.
- A frame fits its members until you drag its right edge, bottom edge or corner to make room for more. A resized frame keeps that rectangle and stretches only while a todo reaches past it. Double-clicking the corner, **Fit to its todos** in the ⋯ menu, or **Tidy** fits it to its members again. Todos a frame is stretched over join only when dragged in. Its header shows the label, a date chip and progress such as 1 of 3 done. Drag the header to move the whole group. Double-click the label to rename it. The ⋯ menu sets or clears the date and deletes the group. Deleting a group keeps its todos and offers **Undo**.
- Create a group with **New group** in the toolbar, which offers **Today**, **Tomorrow** and **Named…**, or select several nodes and press ⌘G.
- List rows show their group as a small chip next to the project.

## The map

```
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ [+ Add a todo                 N]          [New group ▾] [Tidy] [Show done]  [− 100% +] [Fit]│
│                                                                                       │
│  ┌ Today · Tue Dec 1 ────────── 1/3 ┐   ┌ Tomorrow ──────────────── 0/2 ┐             │
│  │ ◐ P1 Store edges and groups    ●─┼──▶│ ○ Canvas rendering            │             │
│  │ ○ Cycle check on the server    ●─┼──▶│ 🔒 Automatic layout            │             │
│  │ ✓ Read the todo view             │   └────────────────────────────────┘             │
│  └───────────────────────────────────┘                                                │
│                                                                                       │
│    ○ Support Sakana ─────────▶ 🔒 Sakana in daily reports ─────▶ 🔒 Report types     │
│                                                                                       │
│    ○ Loose todo        ○ Another loose todo                                           │
│                                                                                       │
│ Drag ● to connect · Double-click to add · Scroll to pan    3 ready · 4 blocked · 1 in progress │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

The map has no page heading, so the canvas starts right under the top bar, which reads **Todos · Map**. The counts of ready, blocked and in-progress todos sit in the canvas's bottom-right corner. The canvas fills the rest of the window. Toolbars float over the canvas edges and do not scroll with it. Selecting a node opens a details panel docked to the right edge. The canvas stays usable beside the panel, so clicking another node switches the panel to that todo. Esc closes the panel.

### Nodes

A node is a card about 232 pixels wide. It shows the same status circle, priority badge, title and metadata line as a list row: project dot and name, session count, last activity, and “Waiting for session” while a launch is pending. Titles wrap to three lines. The project tone colors a thin top edge.

| State | Look |
| --- | --- |
| To do, ready | Default card |
| In progress | Half-filled amber circle and amber edge |
| Blocked | Lock, “Blocked by …” in the metadata and slightly muted text |
| Done | Faded, struck-through title and green check |
| Search match | Topbar search dims nodes that do not match. Return pans to the next match. |

Each node has a connection handle on its right edge that appears on hover.

### Edges

Edges are curves with an arrowhead, from the blocker's right side to the dependent's left side. An edge whose blocker is unfinished is solid. Once the blocker is done, the edge turns dashed and faint. Selecting a node highlights its edges and fades unrelated edges. Hovering an edge shows × at its midpoint. You can also click the edge and press Delete.

### Done todos

**Show done** is off by default. Todos finished while the map is open stay faded in place until you leave the map, as they do in the lists. Edges from hidden done todos are not drawn.

## Working on the map

| Action | Pointer | Keyboard |
| --- | --- | --- |
| Add a todo | Double-click empty canvas and type a title, or use **Add a todo**. P0–P2 set the priority, as in quick add. | N |
| Add a dependent | Drag the handle onto empty canvas and type a title. The new todo is blocked by the source and joins the frame it lands in. | ⇧N on a selected node. Tab still moves focus out of the canvas. |
| Connect | Drag from A's handle onto B. Invalid targets show a not-allowed cursor. | **Add blocker** in the details |
| Disconnect | Hover the edge and click ×, or click the edge and press Delete | Remove a chip in the details |
| Select | Click a node. Shift-click adds to the selection. Drag on empty canvas to select a box. | Arrow keys move to the nearest node in that direction. Esc clears. ⌘A selects all. |
| Open details | Click a node | Return |
| Move | Drag a node or the selection. Dropping inside a frame joins that group. | — |
| Group | **New group**, or drag into a frame | ⌘G groups the selection. ⇧⌘G removes it from its group. |
| Status, priority, delete | Status circle on the node | X, S, 0–2, Delete, as in the list |
| Pan and zoom | Scroll or Space-drag to pan, pinch or ⌘-scroll to zoom | ⇧1 fits everything. ⇧2 fits the selection. |

Browser zoom shortcuts are left alone. Zoom ranges from 40% to 160%.

## Layout

Positions are yours. Worklog only moves a node when you ask it to.

- **Placing new todos.** A todo without a position gets one the next time the map opens, without moving anything already placed. It goes to the right of its rightmost blocker or the left of its leftmost dependent. Otherwise it goes in the first free spot under the existing content. A todo added on the canvas stays where you created it.
- **Tidy** recomputes positions automatically. It acts on the selection if there is one, otherwise on everything. It always offers **Undo**.
  1. Each group, and each connected set of ungrouped todos, is laid out as a block. Inside a block, a todo's column is the length of the longest chain of blockers before it. Rows within a column are ordered to reduce crossings, starting from priority and manual order.
  2. Dated groups go along the top in date order, followed by undated groups. Connected ungrouped work goes below, largest first. Work waiting on a grouped todo starts to the right of that todo, so edges keep pointing right. Loose todos with no edges are packed into a grid at the end.
- **Fit** resets the view, not the layout. On the first visit, before any todo has a position, the map runs Tidy once and fits the result.

## Details panel

The panel shows the existing todo card and sessions card: status, priority, project, notes, **Start session**, **Link session**, pending launches and linked sessions by day. It adds the **Group** field and the **Dependencies** field described above. The list view's details get the same two fields.

## Data and API

`todos.json` moves to version 2. Version 1 files load unchanged. New fields default to empty.

```
{ "version": 2,
  "todos":  [{ …existing fields, "dependsOn": ["<todo-id>"], "group": "<group-id>" | null, "place": { "x": 0, "y": 0 } | null }],
  "groups": [{ "id", "name", "date": "YYYY-MM-DD" | null, "place": { "x", "y" }, "size": { "w", "h" } | null, "created" }] }
```

- `POST /api/todos/:id/blockers` with `{ id }` adds an edge, and `DELETE /api/todos/:id/blockers/:blockerId` removes one. Separate add and remove requests avoid overwriting edits from another tab. The server rejects unknown todos, self-edges, duplicates and cycles, and caps the number of edges per todo.
- `PATCH /api/todos/:id` also accepts `group`.
- `POST /api/todos/layout` saves many positions for todos and groups in one write. A drag saves when it ends, and Tidy saves everything it moved at once.
- `POST`, `PATCH` and `DELETE /api/todos/groups[/:id]` manage groups. Deleting a group clears membership and returns what **Undo** needs.
- `DELETE /api/todos/:id` also returns the IDs of todos that depended on it. Restoring with that list puts the edges back, skipping any that now point to missing todos or would form a cycle.

The canvas is plain DOM with no new dependencies. Nodes are buttons inside one transformed layer, and edges are drawn in an SVG in the same layer. Pan and zoom are a single CSS transform. Node DOM order follows the layout, so Tab and VoiceOver reach every node. Each node's label names its blockers and the todos it blocks. It targets a few hundred todos.

## Out of scope for the first release

Multiple maps, a minimap, edge kinds other than “blocks”, a calendar of day columns, enforcing dependencies and touch input.

## First-release review

Build a real plan of about 15 todos with two chains that merge, one isolated todo and groups for today and tomorrow. Check that each step works with the pointer and the keyboard. Confirm that a cycle cannot be created by dragging or from the details panel, and that Tidy and its Undo are exact. The next day, check that **Today** reads **Yesterday** and that moving unfinished work forward works. Delete a todo in the middle of a chain, undo, and confirm its edges and group return. Finally, confirm every list feature still behaves as it did before, in light and dark mode at desktop window sizes.
