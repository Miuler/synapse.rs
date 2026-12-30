# Synapse.rs 🧠⚡

[![CI](https://github.com/Miuler/synapse.rs/actions/workflows/ci.yml/badge.svg)](https://github.com/Miuler/synapse.rs/actions/workflows/ci.yml)
[![Security](https://github.com/Miuler/synapse.rs/actions/workflows/security.yml/badge.svg)](https://github.com/Miuler/synapse.rs/actions/workflows/security.yml)
[![CodeQL](https://github.com/Miuler/synapse.rs/actions/workflows/codeql.yml/badge.svg)](https://github.com/Miuler/synapse.rs/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Miuler/synapse.rs/badge)](https://scorecard.dev/viewer/?uri=github.com/Miuler/synapse.rs)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17082/badge)](https://www.bestpractices.dev/projects/17082)

**English** · [Español](README.es.md)

> **A local-first, batteries-included workspace for thinking, documenting architecture and collaborating with AI agents.**  
> Built with **Rust (Tauri v2)** and **Svelte 5**.  
> *Open standards (ACP · MCP · OKF), zero telemetry and native performance.*

---

![Synapse.rs interface](docs/synapsers.png)

---

## 💡 What is Synapse?

Synapse is an **all-in-one (batteries-included)** workspace for thinking, taking notes, reading technical documents and modelling software architecture, with no middlemen and no dependence on the cloud. It is aimed at **developers, architects and technical teams**: architecture is written as code (D2, Mermaid, PlantUML, Excalidraw, draw.io, BPMN, ArchiMate, OpenAPI and ADRs in Markdown), lives in Git next to the project, and **your AI agents understand it, navigate it and edit it with you**.

Most modern tools share the same problem: they use hundreds of megabytes of RAM because of Electron, depend on dozens of fragile plugins, or lock your data into proprietary formats and cloud subscriptions. Synapse starts from a simple premise: **your files are yours, everything comes built in, and the tool must feel instant.**

It combines a **Rust** backend (Onion Architecture) with a **Svelte 5** interface (Feature-Sliced Design). It starts in milliseconds, uses a small fraction of the memory and is built from the core for the agent ecosystem through **ACP**, **MCP** and **OKF (Open Knowledge Format)**.

---

## 🚀 Getting started

1. **Download** the package for your system from the [latest release](https://github.com/Miuler/synapse.rs/releases/latest): Linux (x86_64), Windows (x86_64) or macOS (Apple Silicon).
2. **Verify** the download, as explained in [SECURITY.md](SECURITY.md) (in Spanish).
3. **Unpack** it (on Linux, check the [system requirements](#-distribution)) and run `synapsers` (`synapsers.exe` on Windows). On macOS, open the app.
4. **Open a vault:** on the welcome screen, choose the folder where your notes are or will be. Synapse asks for confirmation and creates a `.synapse/` folder inside it; your files stay ordinary files.
5. **Create a note** from the command palette (`Ctrl+P` → “Create new Markdown file”) and search with `Ctrl+O`. `F1` shows all shortcuts.

Command line, formats, configuration and MCP server: [interface reference](docs/reference.md).

### 🔐 Manual signature verification (`minisign`)

Project public key:

```text
RWQeDPNOAk7T8jjbacJhPsEyhwduR5/JtD0E8FhlmuHeL0M7MKj+1DzJ
```

To verify a downloaded package together with its `.sig` file:

```bash
base64 -d synapsers-linux-x86_64.tar.gz.sig > synapsers.minisig
minisign -Vm synapsers-linux-x86_64.tar.gz -x synapsers.minisig -P RWQeDPNOAk7T8jjbacJhPsEyhwduR5/JtD0E8FhlmuHeL0M7MKj+1DzJ
```

More verification options (`sha256sum`, `gh attestation verify`) are in [SECURITY.md](SECURITY.md).

---

## ⚡ Main features

### 1. 🏎️ Lightweight architecture and performance
- **Optimised startup:** tabs are mounted on demand, the explorer tree is virtualised and read commands run asynchronously off the UI thread.
- **Efficient memory use:** built on Tauri v2 instead of bundling a full Chromium browser per window. After opening and browsing large vaults, the backend returns freed heap memory to the operating system (`malloc_trim`).
- **Native parallel indexing:** indexes tens of thousands of files with native threads (`rayon` + `jwalk`) without freezing the interface or blocking the editor.

### 2. 🛡️ Data sovereignty (local-first)
- **Your files stay on your disk:** notes are standard files (`.md`, `.excalidraw.md`, `.d2`, `.puml`, `.mmd`). No opaque databases, no mandatory sync.
- **Works offline:** notes, Markdown, Mermaid, D2, Excalidraw, ArchiMate, search, Git and the MCP server need neither internet nor third-party accounts.
- **Zero telemetry:** Synapse sends no usage statistics and has no accounts of its own.
- **What does use the network, and when:** a few features depend on external services, always because you use them. See [What leaves your machine](#-what-leaves-your-machine).

### 3. 🔍 Fast search and deep indexing
- **Quick Open (`Ctrl+O`):** in-memory fuzzy search with Nucleo Matcher (< 2 ms response).
- **Category filters (`kind:`):** narrow searches by resource type: `kind:pdf`, `kind:markdown`, `kind:d2`, `kind:mermaid`, `kind:excalidraw`, `kind:bpmn`, `kind:word`, `kind:excel`, `kind:model`, `kind:video`, `kind:audio`, `kind:notebook`, `kind:canvas` or `kind:code`.
- **Heading filter (`hs:` / `headings:`):** find sections and subheadings straight from `Ctrl+O` or global search (`Ctrl+Shift+F`), showing the indexed heading and the text right after it.
- **Full-text search (Tantivy):** a Lucene-style full-text engine in Rust that understands identifiers (`camelCase`, `snake_case`, `kebab-case`) and searches inside `.pdf`, Word (`.docx`), spreadsheets (by sheet and row), XML/BPMN/ArchiMate (without coordinate noise) and YAML/JSON key paths.

### 4. 🔋 Batteries included: notes, tables, documents and diagrams
Everything comes built in, with no plugins needed to work with real technical documentation:
- **Fluid Markdown and better tables:** hybrid editor (CodeMirror 6), quick reading/editing toggle (`F2` or `Alt+E`), **callouts** (`> [!NOTE]`, `> [!WARNING]`, etc.), links to headings (`[[note#Heading]]`) and transclusion (`![[note#Heading]]`). **Tables in Live mode** remain real document text, with columns aligned to the actual text width, row-by-row navigation (`↑`/`↓`) without misaligned lines, **merged cells** (`||` horizontal and `^` vertical) and a visual editor on demand. Also `Ctrl+Enter` for tasks, and copying lists as `☐` / `✅` for email or Teams.
- **All architecture diagrams built in:**
  - **D2 Lang** (ELK/TALA engines), **Mermaid & Merman** (with laser pointer), **PlantUML** (`.puml`, `.plantuml`) and **DBML** (`.dbml` files and `dbml` blocks).
  - **Excalidraw** (`.excalidraw.md`) and **draw.io** (`.drawio`, `.drawio.png`, `.drawio.svg`).
  - **BPMN** (`.bpmn`, indexed by steps and annotations) and **ArchiMate** models (`.archimate`).
  - Diagram export to **PNG** or **SVG**, and optimised rendering with a status bar monitor.
- **OpenAPI / Swagger viewer (Scalar) + YAML/JSON editor:** `openapi` / `swagger` files open in Reading mode as embedded interactive documentation (no CDN, no “Ask AI”, no telemetry), follow `$ref` across vault files (also in Git history) and adopt the active theme. Editing mode adds YAML/JSON highlighting, `$ref` navigation and a key index (`Ctrl+F12`).
- **Fast Word and Excel / spreadsheet readers:**
  - **Word (`.docx`, `.docm`, `.dotx`):** native read-only viewer with pages, tables, images, headers and proportional full-page zoom (`50 %–300 %`) with “Fit to width”.
  - **Spreadsheets (`.xlsx`, `.xlsm`, `.xltx`, `.xltm`, `.xls`, `.xlsb`, `.ods`):** very fast virtualised viewer that paints only visible rows/columns and loads large workbooks in chunks, with styles, merged cells, formula bar, formula view (`` Ctrl+` ``), sheet tabs and proportional zoom.

![Markdown with callouts and tables with merged cells in Synapse.rs](docs/docs_markdown_tablas_y_callouts.png)

![Interactive DBML diagram in Synapse.rs](docs/docs_dbml_esquema.png)

![Native Word viewer in Synapse.rs](docs/docs_word_visor.png)

![Virtualised Excel/ODS spreadsheet viewer in Synapse.rs](docs/docs_excel_visor.png)

![Native PDF viewer in Synapse.rs](docs/docs_pdf_visor.png)

![Interactive OpenAPI/Swagger viewer with Scalar in Synapse.rs](docs/docs_openapi_visor.png)

### 5. 🐙 Git version control and visual comparison (multi-modal diff)
- **Multi-repository Git + JetBrains-style Git Log:** several Git repositories in one vault, a **Git Log dialog for all branches** with a coloured graph, tags, checkout, **fast-forward** (`↓N / ↑N`) without extra commits, tree view of commit files and push with `Ctrl+Shift+K`.
- **Compare any two files:** select two files in the explorer and compare them instantly (even across types, such as Mermaid vs Excalidraw, or `.drawio` vs `.drawio`).
- **Binary image diff:**
  - *2 panes:* side-by-side view (before on the left, after on the right) with independent zoom.
  - *Pixel by pixel:* every changed pixel highlighted in magenta, with the percentage and exact count of differences.
- **Multi-mode diff for diagrams (Excalidraw, D2, Mermaid, PlantUML, draw.io):**
  - *As diagram:* both states side by side, with local editing on the fly.
  - *Pixel by pixel:* renders both versions to images to spot any changed stroke, box or text.
  - *As text:* line-by-line differences in the source or JSON/XML structure (collapsed to changes by default).

### 6. 🤖 Ready for agents: open standards (OKF + MCP)
Synapse is designed from the ground up so AI agents can work with your knowledge using open standards:
- **OKF index (Open Knowledge Format v0.3):** Synapse automatically maintains an `index.md` in each folder with its subfolders, concepts (`type` + `description`) and other files (with `okf_version: "0.3"` at the root). Meant to be committed to Git so that **any agent can walk the vault from disk without getting lost or burning tokens**.
- **Built-in MCP server (Model Context Protocol):** connect Claude Code, Google Antigravity, Cursor, Windsurf or Roo Code to your local vault. `read_note` returns the `index.md` of the root and of the note's folder.
- **Specialised architecture tools:** `render_diagram` (the agent sees your diagrams and images rendered), `extract_note_diagrams` (containers and connections in draw.io), `inspect_archimate_element` (queries in ~0.3 ms with caching), Git history and resolution of ambiguous links.
- **Optimistic concurrency (OCC) and token savings:** safe writes with `expected_hash`, hierarchical tag search (`#linux/cachyos`), heading outline (`outline_only: true`) and surgical reading by section (`section`).

### 7. ⌨️ Workflow and keyboard
- **Vim mode:** instant toggle with commands, search (`/`), redo (`Ctrl+R`) and folding by level (`zc`, `zo`, `za`, `zM`, `zR`).
- **In-document autocomplete:** suggestions based on words already written in the active note or diagram.
- **Text zoom:** `Ctrl+Wheel`, `Ctrl++`, `Ctrl+-` and `Ctrl+0`.
- **Configurable shortcuts:** customise key bindings in `shortcuts.jsonc` (comments are preserved).
- **Single-file mode:** open and edit individual `.md`, `.d2` or `.excalidraw` files without creating a workspace.
- **Obsidian plugins:** compatibility with verified community extensions through a facade of its API. To write your own, see the [example with a TypeScript UI and Rust logic](examples/plugins/hello-world).

### 8. 🎨 Default themes
Synapse ships with built-in themes in light and dark variants. With `` Ctrl+` `` you pick one from a list without opening Settings:

#### Neon
Cyberpunk inspiration with glowing accents on a dark background:

![Neon theme](docs/synapsers_neon.png)

#### Neon Islands
A variant with floating panels and rounded corners:

![Neon Islands theme](docs/synapsers_neon_island.png)

#### Rose
Raspberry tones in light mode and soft plum in dark mode:

![Rose Dark theme](docs/synapsers_rosa_dark.png)

![Rose Light theme](docs/synapsers_rosa_light.png)

### 9. 🏗️ Architecture as code (for developers)
Architecture documentation is versionable text files, not pasted images that nobody updates:

- **Declarative diagrams with live preview:** edit D2 (ELK/TALA engines), Mermaid or PlantUML code on the left and watch the diagram on the right, with zoom, laser pointer and PNG/SVG export.
- **Decisions (ADRs) as notes:** Markdown with properties (`estado`, hierarchical `tags` such as `#arquitectura/adr`), links to exact sections (`[[adr-0001#Decision]]`) and transclusion (`![[adr-0001#Decision]]`) to reuse one decision inside another.
- **Everything in the repository:** diagrams, ADRs and code live together; with the built-in Git, history and visual diff show **how the architecture evolved** commit by commit.
- **Searchable:** `kind:d2`, `kind:mermaid` and `hs:` find a container, a decision or a heading among thousands of files.

![D2 code on the left and the rendered container diagram on the right](docs/docs_d2_editor_y_diagrama.png)

Mermaid sequence diagrams, as part of the same vault:

![Mermaid sequence diagram](docs/docs_mermaid_secuencia.png)

ADRs link to diagrams and reuse sections of other decisions through transclusion:

![ADR with properties, links and transclusion](docs/docs_adr_enlaces_y_transclusion.png)

### 10. 🧠 Built-in AI agents (ACP)
A side panel (`Alt+2`, pinned or floating over the editor) to chat with AI agents **about your vault**, without leaving Synapse:

- **ACP (Agent Client Protocol) compatible agents:** Claude (sha256-verified download from the public ACP registry), Google Antigravity and **GitHub Copilot** (`copilot --acp`); you can also register any agent of your own (command, arguments and environment variables) in *Settings → AI Agents*.
- **They work with your files through MCP + OKF:** each session receives the open vault as `synapse_instance`. The agent walks the OKF indexes, searches, reads by section, edits with optimistic control (`expected_hash`) and can **see the diagrams drawn** (`render_diagram`), inspect ArchiMate models or read Git history.
- **Rich conversation and message queue:** streaming Markdown responses (with copyable task boxes as `☐` / `✅`), automatic message queue while the agent works, auto-growing input box, own zoom, images in a dedicated tab with “Save to vault” and one-click **permission requests**.
- **Context your way:** attach notes with `@`, the open note with `@this`, the editor selection with `Ctrl+Alt+A`, pasted images with `Ctrl+V` and agent commands with `/` (`/compact`, `/usage`…). `/btw` asks a side question without interrupting the agent, and `/fork` opens another conversation with the same context.
- **Several conversations at once** in an accordion, with history saved in the vault (`.synapse/agent-sessions/`), resumable with the original agent and context.
- **Agents talk to each other 🐙:** across conversations (`#2`) and **across vaults open in other windows** (`@Vault#`). An agent can consult another vault's documentation (read-only, with your permission), for example to validate your diagrams against another system's architecture.
- **Full control:** reads are allowed, writes need confirmation, and you get an attention notice when the agent is waiting for your answer.

![Agent panel editing a D2 diagram with the Synapse MCP](docs/docs_agente_conversacion.png)

> *A real example of the interface: the agent reads the diagram, checks it rendered, edits it with `patch_note` and records the decision in the ADR.*

---

## 📊 Comparison

| Aspect | **Synapse.rs** 🧠 | **Obsidian** 💎 | **Notion** ☁️ | **VS Code** 💻 |
| :--- | :---: | :---: | :---: | :---: |
| **Runtime architecture** | **Rust + Tauri v2 (native webview)** | Electron (bundled Chromium) | Web / Electron | Electron (bundled Chromium) |
| **File sovereignty** | **100% local / open formats** | 100% local | Cloud (proprietary) | 100% local |
| **Search in PDF / DOCX / Excel / XML** | **Native in Rust (Tantivy)** | Needs plugins | In the cloud | Needs extensions |
| **Native viewers (Word, Excel, OpenAPI)** | **Built in (Scalar + virtualisation)** | Plugins / external app | Cloud / basic | Extensions |
| **Filters (`kind:`, `hs:`)** | **Native in Quick Open and FTS** | Third-party plugins | No | Extensions |
| **D2, Mermaid, PlantUML, BPMN, ArchiMate diagrams** | **Native + draw.io and PNG/SVG export** | Third-party plugins | Basic | Extensions |
| **Excalidraw canvas** | **Native (.excalidraw.md)** | Via plugin | No | Extensions |
| **Git version control** | **Multi-repo + visual Git Log (`gix` + Git)** | Requires Git CLI | No | Requires Git CLI |
| **Visual diff of diagrams and images** | **Native (side by side, pixel by pixel)** | No | No | Extensions |
| **AI standards (MCP + OKF)** | **Native MCP (OCC, diagrams, ArchiMate) + OKF indexes** | Third-party plugins | No | Extensions |
| **AI agents (ACP) in the app** | **Built-in panel (Claude, Antigravity, Copilot), queue and permissions** | Third-party plugins | Proprietary cloud assistant | Extensions |
| **Architecture as code** | **D2 + Mermaid + PlantUML + ADR, with preview and Git** | Plugins | No | Extensions |
| **Portability** | **Single binary, no installation** | Installer / AppImage | Installer | Installer |

---

## 🔍 Visual comparison in action

### Image diff (side by side vs. pixel by pixel)

Pane by pane, with framing and zoom controls:

![Two-pane binary image diff](docs/arquitectura_diff__binario_2_paneles.png)

Automatic change detection, highlighting modified pixels in magenta:

![Pixel-by-pixel binary diff](docs/arquitectura_diff__binario_pixel_x_pixel.png)

---

### Diagram diff (as diagram vs. pixel by pixel vs. as text)

Interactive two-pane visual comparison with local editing mode:

![Excalidraw diff as diagram](docs/arquitectura_diff__excalidraw_as_diagram.png)

Temporary render to a bitmap to easily locate any graphic change with pixel-by-pixel highlighting:

![Pixel-by-pixel Excalidraw diff](docs/arquitectura_diff__excalidraw_pixel_x_pixel.png)

Code view to audit changes at text or JSON structure level:

![Excalidraw diff as text](docs/arquitectura_diff__excalidraw_as_text.png)

---

## 🏛️ Technical architecture

Synapse follows a strict separation of responsibilities to keep it maintainable, fast and stable in the long term:

- **Frontend (Svelte 5 + Bun):** designed with **Feature-Sliced Design (FSD)** in one-way layers (`app` ➔ `pages` ➔ `widgets` ➔ `features` ➔ `entities` ➔ `shared`).
- **Backend (Rust + Tauri v2):** built with **Onion Architecture**. The core (`domain/`) has no frameworks or I/O; the orchestration layer (`application/`) holds 48 atomic use cases, and the technical adapters (`infrastructure/`) implement the contracts (disk persistence, Tantivy, Nucleo, Gix, MCP server).

![Global architecture map of Synapse.rs](docs/arquitectura.png)

---

## 🔌 What leaves your machine

Synapse is local-first, not “100% local”: a few features need an external service. All of them depend on you using that feature, except the update check at startup, which can be turned off.

| Feature | Connects to | What is sent |
|---|---|---|
| **draw.io editor** | `embed.diagrams.net` (configurable: you can use your own draw.io) | The editor is downloaded from that site and runs inside Synapse. The diagram is passed to it inside the app, but third-party code handles it. It cannot be edited offline (`.drawio.png`/`.svg` files can still be viewed). |
| **PlantUML preview** | `www.plantuml.com` (configurable: you can use your own server, e.g. in Docker) | **The diagram text is sent** to that server to draw it. |
| **AI agents (ACP)**: Claude, GitHub Copilot, Antigravity… | Each agent's provider, with your own account | **Your messages and whatever the agent reads from the vault** go to that provider, under its terms. Synapse only launches them and gives them access to the vault. The list of verified agents is fetched from `cdn.agentclientprotocol.com`, and the agent is downloaded from its official site when you install it. |
| **Community plugins** | GitHub (Obsidian catalogue and each plugin's repository) | Only when you open the catalogue or install or update a plugin. |
| **Git** (`push`, `clone`) | The remote you configure | Your repository, when you push or clone it. |
| **Updates** | GitHub (`latest.json` of the latest release) | At startup (can be turned off in *Settings → Updates*) or with “Check for updates”: only the request, no data from your notes. If you accept an update, the package is downloaded and its signature verified before installing. |
| **MCP server** | `localhost` only | Nothing leaves the machine: it is for your local agents. |

If you work with sensitive information, set up your own draw.io and PlantUML servers, and choose AI agents bearing in mind which provider they send data to.

---

## 🔒 Security and privacy

What the table above doesn't say and is worth knowing (checked in the code of `src/` and `src-tauri/src/`; bundled third-party libraries have not been audited one by one):

- **MCP server:** it listens only on `127.0.0.1`, but the `/mcp` endpoint requires no authentication and responds with `Access-Control-Allow-Origin: *`. While it is on, any local process (or a web page open in your browser) can send it requests. Turn it off if you don't use it.
- **Community plugins:** `manifest.json`, `main.js`, `styles.css` and any declared `.wasm` are downloaded from the latest GitHub release of the plugin and checked against the SHA-256 GitHub publishes for each file (it has none for files uploaded before June 2025). That proves the file is the published one, not that it is safe: `main.js` runs inside the app **with its same access**. A vault cannot run a plugin until you allow it on your computer, and Synapse asks again if its files change. Only allow plugins you trust.
- **ACP agents:** binaries are checked against the registry's `sha256` when it provides one.
- **YouTube:** if a note links to a video, its thumbnail is requested from `img.youtube.com`.
- **Remote resources:** the WebView CSP is disabled (`csp: null`), so Synapse does not block a note from loading content from the network.
- **File access:** the interface only reads and writes in the open vault and in the files you choose. A standalone file also shows images from its folder and subfolders.
- **Updates:** at startup, Synapse checks the latest release's `latest.json` (can be turned off in *Settings → Updates*) and tells you if there is a new version. It is installed only if you accept, and the package is verified with the minisign signature and the public key in `tauri.conf.json` before replacing the executable.
- **Telemetry:** no telemetry or error-reporting code was found. Embedded viewers that offer it have it turned off (Scalar with `telemetry: false`, the PDF viewer without CDN). Community plugins and agents are third-party code.

Each release includes `SHA256SUMS.txt`, the SBOM (CycloneDX) and a provenance attestation signed with Sigstore: how to verify them and how to report a vulnerability is in [SECURITY.md](SECURITY.md).

---

## 📦 Distribution

- **Portable binary:** a single executable (`synapsers` on Linux / `synapsers.exe` on Windows).
- **No installer:** unpack and run; running it needs no administrator rights.
- **System requirements:** it uses the system's webview, so that has to be present:
  - **Linux:** WebKitGTK 4.1 (with GTK 3 and libsoup 3) and glibc 2.39 or later, e.g. Ubuntu 24.04+.
    - Ubuntu / Debian: `sudo apt install libwebkit2gtk-4.1-0`
    - Fedora: `sudo dnf install webkit2gtk4.1`
    - Arch: `sudo pacman -S webkit2gtk-4.1`
  - **Windows:** WebView2 runtime (already included in Windows 11 and most Windows 10 installs).

---

## 💬 Bugs, ideas and contributions

- **Bugs and ideas:** open a [GitHub issue](https://github.com/Miuler/synapse.rs/issues), in English or Spanish.
- **Vulnerabilities:** privately, as described in [SECURITY.md](SECURITY.md).
- **Code:** pull requests are not accepted for now; the reason is in [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 🛠️ Development

Code architecture, requirements and how to build: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## ⚖️ License

Copyright © 2026 Hector Miuler Malpica Gallegos.

Synapse.rs is free software under the [GNU GPL 3.0 or later](LICENSE) (`GPL-3.0-or-later`): you may use, study, modify and share it, including at your company. If you distribute a modified version, you must publish its code under the same license. It is provided **without any warranty**. Your notes and documents are yours: the license does not affect them.

- **Server:** the `synapse-server/` folder is only a **proof of concept**, not an available product or service, and is **not** covered by this license; all rights reserved.
- **Name and logos:** the code license grants no rights to the name “Synapse.rs”, its logo or the octopus. A fork must use a different name and image.
- **Third parties:** dependencies keep their own licenses. Agent icons (`src/shared/assets/agents/`) mostly come from the [ACP registry](https://github.com/agentclientprotocol/registry) and are trademarks of their respective owners: they only identify each agent, and the code license grants no rights to them.
- **Contributions:** code pull requests are not accepted for now; see [CONTRIBUTING.md](CONTRIBUTING.md).
