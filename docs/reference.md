# Synapse.rs interface reference

The inputs and outputs of the application: command line, files, configuration, and the local MCP server.
For network connections and their privacy implications, see the
[README](../README.md#-what-leaves-your-machine).

## Command line

```
synapsers [OPTIONS] [path]
```

| Argument | Meaning |
|---|---|
| `path` | A folder (opened as a vault) or a file (opened on its own) |
| `-v`, `--vault <folder>` | Open a folder as a vault |
| `-f`, `--file <file>` | Open a single file, without a vault |
| `--mcp` | Do not open a window: serve MCP over stdio for the vault given with `--vault`, or the current folder |
| `--mcp-proxy <url>` | Forward MCP over stdio to a running instance (used by the integrated agents) |
| `-h`, `--help` | Show help |
| `-V`, `--version` | Show the version |

With `--mcp` and `--mcp-proxy`, standard input and output carry JSON-RPC messages, one per line; diagnostics go to
standard error.

| Environment variable | Effect |
|---|---|
| `SYNAPSE_CONFIG_DIR` | Use this folder instead of `~/.config/synapsers` |
| `SYNAPSE_DMABUF=0` | Linux: disable the fast WebKitGTK renderer if the window is blank or flickers |
| `SYNAPSE_OKF_INDEX=0` | Do not generate the OKF `index.md` files |
| `SYNAPSE_ACP_REGISTRY_URL` | Use another ACP agent registry |
| `AZURE_DEVOPS_PAT`, `ADO_PAT` | Azure DevOps token for task boards, if none is set in Synapse |
| `SYNAPSE_OP_PATH` | 1Password CLI to use instead of `op` from the `PATH` |

## Files

The authoritative list of extensions is [`config.jsonc`](../config.jsonc).

| Kind | Examples | Access |
|---|---|---|
| Markdown notes | `.md`, `.markdown` | Read and edit |
| Diagrams | `.mmd`, `.mermaid`, `.d2`, `.puml`, `.plantuml` | Read and edit |
| Excalidraw drawings | `.excalidraw`, `.excalidraw.md` | Read and edit |
| Canvases ([JSON Canvas](https://jsoncanvas.org)) | `.canvas` | Read and edit |
| draw.io diagrams | `.drawio` | Read and edit, with the embedded draw.io editor |
| Code and text | `.yaml`, `.json`, `.sql`, … | Read and edit as text |
| Images | `.png`, `.jpg`, `.svg`, `.webp`, … | Read |
| PDF, Word and spreadsheets | `.pdf`, `.docx`, `.xlsx`, … | Read |
| 3D models | `.glb`, `.gltf`, `.stl`, `.obj`, `.3mf` | Read |
| Video and audio | `.mp4`, `.webm`, `.mp3`, `.wav`, `.ogg` | Play |
| Jupyter notebooks | `.ipynb` | Read |

The interface can only read and write inside the open vault and the files the user chooses. A file opened on its own
may also show the images in its folder and subfolders.

Synapse writes to the vault:

- the files the user edits, creates, moves or deletes;
- `.synapse/`: indexes, interface state, plugins, MCP settings and agent conversations;
- `index.md` files with the OKF index, in folders that qualify (can be disabled).

## Configuration

Stored in `~/.config/synapsers/`. Files ending in `.jsonc` accept comments.

| File | Contents |
|---|---|
| `config.jsonc` | Global settings, such as `git.path`, `appearance.theme_dirs` and `issues.connections` |
| `shortcuts.jsonc` | Keyboard shortcuts |
| `themes/*.css` | Custom themes ([guide, in Spanish](temas.md)) |
| `workspaces.json` | Recent and pinned vaults |
| `agents.json` | Custom ACP agents |
| `mcp-ports.json` | MCP port assigned to each vault |
| `wallpapers.json` | Wallpapers chosen by the user |

### Issue provider connections

Task boards sync through connections: any number of them, also several of the same provider. Each one has its own
server, and its token is only sent there (HTTPS, or HTTP to this computer); changing the server discards the token.

```jsonc
{
  "issues": {
    "connections": [
      { "id": "work", "provider": "azure_devops", "name": "Work",
        "server": "https://dev.azure.com/organization", "secret": "op://vault/item/field" },
      { "id": "local", "provider": "azure_devops", "name": "Own server",
        "server": "https://tfs.example.com/tfs" } // token in the keyring, entry `issues-local`
    ]
  }
}
```

`secret` only holds a [1Password secret reference](https://developer.1password.com/docs/cli/secret-references/), never
the token itself; a pasted token is saved in the system keyring (service `synapsers`, entry `issues-<id>`). A board uses
the connection whose server contains its project URL.

Connections are managed in Settings → Connections. «Test» asks the server which account the token signs in with
(`_apis/connectionData`).

With no connections, boards use Azure DevOps (`dev.azure.com` and `*.visualstudio.com` only) with the single token
set in Settings → Connections: a pasted token (keyring) or an `op://` reference in `azure_devops.token`, else
`AZURE_DEVOPS_PAT` / `ADO_PAT`. Synapse reads references with `op read` when a board is synced.

### Which tasks a board brings

Set per board, from the settings button of the board; when a board is created and there is something to sync with,
Synapse asks right away (cancelling keeps the board local). The settings open as a panel on the right of the board
(covering it when there is little room, for example with the chat open), so the rest of the window stays usable; «Pull»
and «Push» wait until it is closed. A board takes a connection (or the one whose server covers
the project), a project URL and one of:

- **Mine** (default): open issues assigned to, changed or created by you.
- **By criteria**: type, state, assignee (`@me`, people already seen or typed), iteration (also the current one,
  resolved by dates when pulling), area and tag. Any value of a criterion is enough and every criterion has to match;
  with no state chosen, only open issues.
- **Own query** (WIQL for Azure DevOps).

Criteria are saved in the board together with the query compiled from them; editing the query by hand makes it win.
Linked tasks the query no longer returns stay on the board, marked as outside the filter. Changing the project or the
connection of a board with linked tasks unlinks them, after confirmation. A remote state goes to the column that lists
it in `states` of the board, else to the column of the category the provider declares, else by its usual name. The
panel edits `states` per column, comma separated (the first one is sent); an empty column uses the provider defaults.

### Asking the agent to configure a board

While the settings panel is open, an agent opened by Synapse in the chat can help with it, through four MCP tools that
only those sessions see:

| Tool | Purpose |
|---|---|
| `config_get_context` | The open settings: connection (name, provider and server), project, mode, query or filter, and states per column |
| `config_describe_source` | Query language and accepted values: types, states, people, iterations, areas and tags (up to 200 each) |
| `config_test_query` | Run a query or filter read-only: total count and up to 20 items (reference, type, title, state, assignee), or the error of the provider |
| `config_update_draft` | Change the query, filter or states on screen |

- The agent never receives the credential of the connection, and cannot change the connection or the project.
- Nothing is saved, pulled or pushed by these tools: what the agent changes is marked in the panel, and only «Save»
  writes it to the board.
- A tested query returns titles and assignees to the agent. A query that does not limit the project can reach others of
  the same organization, as far as the token allows.
- Each session gets its own token (an HTTP header, or the environment of the stdio bridge): other MCP clients and web
  pages neither see nor can call these tools. The `claude-acp` adapter passes its MCP servers to the Claude CLI as an
  argument, so the token shows in the command line of that process.

### Folder boards (`format: 2`)

A board marked `format: 2` keeps one file per task in the folder next to it. `Name.board.md` only holds the board:
`default_view`, `columns`, `column_widths`, `source`, `fields` and the order of the tasks under `## Order` (`- <id>`).
`fields: { card: [key, type, assignee], table: [key, type, assignee] }` chooses which of those three Kanban cards and
the table show; without it cards show them all and the table those that some task has. Each `Name.board/<id>.md` holds a task:

```markdown
# Title

- status: doing
- type: Bug
- assignee: Ana
- key: AB#123
- start: 2026-11-20
- duration: 2d
- depends: -
- progress: 0%

## Description

> Quoted, so nothing in it looks like part of the format.

## Activity

- `2026-11-26T10:00:00` comment · Ana · id:987
  Text of the comment.
```

Unknown keys and sections are kept. The folder can be read but only the board changes it; changes made by other
applications are read again. New boards are created in this format, without tasks.

### Converting a table board

Boards that keep their tasks in a Markdown table still work, and offer to convert. Nothing changes without
confirmation. Converting saves pending changes, writes one file per row with its comments and its link to the provider,
and rewrites the board file with columns, order and source (`azure_devops` becomes `source`; its connection and query
stay as they were). Own columns become data of each task under the column name, and other text stays in the board file.

The original is kept next to it as `Name.board.md.bak`. To go back, delete the board in Synapse choosing to delete its
task folder too, and rename the copy to `Name.board.md` (changes made after converting are lost; while the board file
exists Synapse does not let you delete the folder alone). Nothing is converted if a task id is not a valid
file name (ASCII letters, digits, `-` and `_`, all different ignoring case) or the folder already has files.

Editing a board while it is still a table rewrites it with the seven columns Synapse writes: own columns and other text
are lost then, so convert before editing if they matter. Versions of Synapse without this format show a converted
board without tasks.

### Reading mode

A board opens in edit mode. In reading mode (chosen with the view button, and remembered for that board in the vault) or
when the file is locked, it can only be viewed: nothing is moved, added, edited, deleted or commented, and it is not
pulled, pushed, configured or converted from the board. Switching views, sorting the table and opening a task still work.

### Description, comments and history

On a folder board, «Pull» also saves in each task file its description and activity (comments and history changes,
each with author and date, in UTC). Table boards do not get them: convert first.

- The description is the main text of the issue (in Azure DevOps, «Repro Steps» for a Bug, else «Description») as
  sanitized Markdown: no HTML or scripts, and images become links so that nothing is loaded from the network.
- Activity is requested only for tasks whose revision or number of comments changed, so a comment edited in the
  provider arrives the next time the issue itself changes. A task that cannot be read is tried again on the next pull;
  the first pull after converting reads every linked task and can take a while.
- Nothing local is overwritten: if the description changed on both sides, the local one is kept and the task is
  reported. Comments already sent are not repeated, and pulled ones are never sent back.
- The board keeps the date of the last pull in `source.synced_at`.

### Editing a task

In the table, assignee, priority, due date and estimate are edited in the row; select rows with the checkboxes to change status or assignee, or delete them, for all at once. «Group by» folds rows by column, assignee, type or priority, and «Export CSV» saves what is visible (semicolon-separated, opens in Excel). In the Kanban, «Lanes by» adds one row of columns per assignee, type or priority; a card can only be dropped into columns of its own lane, so changing lane is an edit of the field and is not done by dragging. Double-clicking a task in Kanban, table or Gantt opens its detail (in the Gantt, Enter on a selected bar does the same). In the dependency column, `A, B:SS+2` means: this task follows A (finish to start), and it also starts 2 working days after B starts. A dependency created from the Gantt is shown as an arrow; moving a predecessor pushes its successors forward. Azure DevOps Predecessor links are synchronized only for finish-to-start without lag; other kinds stay in the board. The Gantt calendar panel hides weekends per board; holiday dates are shared by every board, and with weekends hidden they are hidden too and durations count working days only. On a folder board everything is edited there:
title, state, type, assignee, planning, description, comments and history. Table boards edit only title, state,
planning and comments, and keep each comment on one line. Own columns of a converted board are only seen in the file.

- A history entry is edited after a warning, because the provider keeps its record. It is marked `edited`, as are
  edited comments that are also in the provider, and pulling does not overwrite them. A comment sent without a known id
  can be edited after the next pull.
- A pull keeps a description, type or assignee changed here and reports the tasks that changed on both sides (the
  description is reported once, when the new one is read). For the type and assignee, `sync` keeps the previous value;
  setting it back follows the provider again. «Use the provider's description» replaces yours on the next pull.

### Sending changes

«Push» shows what it would send and writes only what stays ticked. Besides title, state and new comments, it sends the
type, assignee and description changed in a task, and creates new issues with theirs.

- What changed on both sides starts unticked.
- A description that would lose formatting in the provider (styles, images, mentions…) and edited comments have their
  own box, unticked. Azure DevOps text usually carries styles, so the description is normally one to tick. After
  sending, the board keeps the description as the provider saved it.
- Only comments sent from this board are rewritten; other edited comments stay local. History is never sent.
- What the provider does not allow is listed and not sent: in Azure DevOps the type changes only in the cloud service,
  together with a state the new type accepts. A change the provider rejects is reported and stays pending.
- The assignee is sent by name: Azure DevOps rejects it if the name matches nobody or several people.

### Showing boards in notes

A note can show folder boards, in reading and live view. Notes only read the board files: opening one never contacts a
provider.

A task, inside a sentence — it shows its reference, title and state (or your own text and the state) and opens the
board at that task:

```markdown
The release depends on [[Team.board/ado-123]] and on [[Team.board/t1|the cleanup]].
```

A whole board, or part of it:

````markdown
```board
board: Team.board          # path or unique name
view: summary              # summary | list (default) | table | kanban
filter:                    # all must match; any value of a list is enough
  state: [doing, todo]     # category (todo, doing, done, cancelled), column or provider state
  type: [Bug]
  assignee: Ana
  key: [AB#123, AB#124]    # provider reference or task id
group_by: assignee         # state | type | assignee
sort: updated desc         # a field, then asc (default) or desc
limit: 20
fields: [key, title, state, assignee]   # also type, progress, start, duration, updated
```
````

`summary` counts tasks by category and shows the share done (cancelled ones do not count). The category comes from the
column or state name; if neither says it, the first column is «to do», the last «done» and the rest «in progress».
Each block shows the date of the data (`synced_at`, UTC) and, if the board has a source, «Refresh», which is the «Pull»
of the board and only runs when clicked. In live view, click inside a block to edit its text. Table boards must be
converted first.

## MCP server

When enabled for a vault, Synapse serves the [Model Context Protocol](https://modelcontextprotocol.io) (version
`2024-11-05`) as JSON-RPC 2.0, at `http://127.0.0.1:<port>/mcp` with `POST`. The port is 27182 if it is free, or the next
free one up to 28000. The server listens on the loopback interface only and **does not require authentication**.

Methods: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list` and
`prompts/get`. Resources are the notes of the vault, as `synapse://vault/<path>`. The full input schema of every tool
is returned by `tools/list`.

| Tool | Purpose |
|---|---|
| `search_notes` | Find notes by name, path or title |
| `full_text_search` | Search the contents of the indexed documents: alternatives (`a\|b`, `OR`), matching lines with their location — line, PDF page, Word section and paragraph, spreadsheet cell, draw.io page, model element — (`lines`) and literal texts (`exact`) |
| `search_in_note` | Find one or several texts (`a\|b`) inside one or more notes, with counts |
| `search_folders` | Find folders by name or path |
| `list_folder_contents` (alias `list_vault_tree`) | List the contents of a folder |
| `list_sibling_notes` | List the notes in the same folder |
| `read_note` | Read a note, a section, or its outline |
| `write_note` | Create or replace a note, checking its hash |
| `patch_note` | Replace a fragment of a note |
| `append_to_note` | Add content to a note |
| `update_note_metadata` | Update the frontmatter of a note |
| `move_notes`, `move_folder_contents` | Move notes |
| `delete_note` | Permanently delete a note |
| `get_backlinks_and_relations` | Links to and from a note |
| `get_vault_git_status` | Git status of the vault |
| `git_file_history` | Commits that changed a file |
| `git_diff_revisions` | Changes in a file between two commits |
| `git_read_revision` | Contents of a file in a commit |
| `read_pdf_document` | Read or search a PDF |
| `render_diagram` | A diagram or image of the vault, as an image |
| `extract_note_diagrams` | Extract the diagrams of a note |
| `inspect_archimate_element` | Query an ArchiMate model |
| `list_vaults` | Other vaults that can be read, with the user's permission |
| `list_conversations`, `send_to_conversation`, `read_replies` | Talk to other agent conversations |

Prompts: `resumir_nota` (summarize a note) and `vincular_conceptos` (suggest links).

## Releases

Each release publishes signed packages for Linux, Windows and macOS, `latest.json` for the updater,
`SHA256SUMS.txt` and CycloneDX SBOMs. [SECURITY.md](../SECURITY.md) explains how to verify them.
