# Hello World plugin

Example of a Synapse plugin with its UI in TypeScript and its logic in Rust, compiled to WebAssembly.

| File | What it is |
|---|---|
| `backend/src/lib.rs` | Rust logic; `#[wasm_bindgen]` exposes a function to TypeScript |
| `main.ts` | Plugin class and UI: a command and a sidebar icon that open a dialog |
| `styles.css` | Styles of the dialog's content; Synapse already styles the dialog, inputs and buttons |
| `build.ts` | Builds the WASM and the UI into `dist/` |

## Build and install

You need [Bun](https://bun.sh), Rust and [wasm-pack](https://github.com/drager/wasm-pack). Run `bun install` once at the root of the repository, then, in this folder:

```bash
bun build.ts /path/to/your/vault
```

It copies the plugin to `.synapse/plugins/hello-world` in that vault. Turn it on in the plugins dialog of Synapse and click its icon in the sidebar, or run «Hello World» from the command palette.

While you develop, turn on «Reload on change» in the «Installed» tab: Synapse reloads the plugin when you rebuild it.

The Rust tests run without the app: `cargo test --manifest-path backend/Cargo.toml`.

From the root of the repository, `bun test ./examples/plugins/hello-world` loads the built plugin with the real loader of Synapse.

## Synapse extras in `manifest.json`

```json
"synapse": {
  "files": ["hello_backend.wasm"],
  "extensions": ["csv"]
}
```

- `files`: `.wasm` files installed next to `main.js`. Attach them to the GitHub release like the others.
- `extensions` (optional): file types the plugin opens with `registerView` and `registerExtensions`. Synapse then loads the plugin only when one of those files is opened. This example does not use it.

## Permissions

- A vault cannot run a plugin until you allow it on your computer. If the plugin's files change, Synapse asks again.
- Plugins are not sandboxed: their JavaScript has the same access as the app. The Rust side can only do what `main.ts` passes to it.
