# Guía para Agentes de IA (AGENTS.md) 🧠

Este documento establece las **reglas de oro, principios arquitectónicos y estándares de diseño** que cualquier agente de inteligencia artificial (o desarrollador) **DEBE cumplir estrictamente** al crear, modificar o refactorizar código en **Synapse.rs**.

---

## 🎯 Preferencias del Desarrollador (Developer Mandates)

1. **Scripts y Automatización**: Priorizar **Nushell** (`nu`) para cualquier script o comando de automatización.
2. **Programación Backend**: **Rust** como lenguaje principal del backend (Tauri v2), con pruebas exhaustivas (`cargo test`).
3. **Programación Frontend**: **Svelte 5 (Runes)** y **TypeScript** ejecutados con **Bun**.
4. **Arquitecturas Mandatarias**:
   - **Backend**: **Arquitectura Cebolla (Onion Architecture)**.
   - **Frontend**: **Feature-Sliced Design (FSD)**.
5. **Soluciones Mínimas y Cambios Quirúrgicos (KISS / YAGNI)**:
   - Modificar únicamente las líneas estrictamente necesarias para resolver la petición; preferir ediciones mínimas sobre refactorizaciones no solicitadas.
   - Prohibido agregar wrappers, funciones helpers intermedias o validaciones defensivas redundantes si la plataforma (DOM, Svelte 5, Rust) ya garantiza el comportamiento.
   - Reutilizar el estado reactivo existente en lugar de recrear lógica de búsqueda o captura de nodos.
6. **Registro en CHANGELOG.md**:
   - Antes de hacer commit, si los cambios son relevantes para el usuario o el proyecto (nuevas funcionalidades, correcciones visibles o cambios de arquitectura/infraestructura importantes), **DEBE actualizarse la sección sin publicar en las dos versiones, con las mismas notas: `CHANGELOG.md` (inglés, la versión por defecto, `## [Unreleased]`) y `CHANGELOG.es.md` (español, `## [Sin publicar] (Unreleased)`)** siguiendo el formato establecido (Keep a Changelog).

---

## 🧅 1. Backend Rust: Principios de Arquitectura Cebolla

El backend reside en `src-tauri/src` y se organiza en capas concéntricas. La regla fundamental es la **Inversión de Dependencias**: las dependencias siempre apuntan hacia el centro (Dominio).

```
┌────────────────────────────────────────────────────────┐
│ INFRASTRUCTURE (src-tauri/src/infrastructure/)         │
│   ├── tauri/ (commands.rs, AppState)                   │
│   ├── repositories/ (FileNoteRepository)               │
│   ├── services/ (GitService, FileSystemService)        │
│   ├── search/ (TantivyIndex, FtsIndexer)               │
│   └── navigation/ (DashMap, storage, watcher, nucleo)  │
│   ┌──────────────────────────────────────────────┐     │
│   │ APPLICATION (src-tauri/src/application/)     │     │
│   │   └── use_cases/ (NoteUseCases, etc.)        │     │
│   │   ┌────────────────────────────────────┐     │     │
│   │   │ DOMAIN (src-tauri/src/domain/)     │     │     │
│   │   │   ├── models/ (Note, etc.)         │     │     │
│   │   │   ├── value_objects/ (NotePath)    │     │     │
│   │   │   ├── repositories/ (traits)       │     │     │
│   │   │   ├── services/ (Domain Services)  │     │     │
│   │   │   └── events/ (VaultEvents)        │     │     │
│   │   └────────────────────────────────────┘     │     │
│   └──────────────────────────────────────────────┘     │
└────────────────────────────────────────────────────────┘
```

### Reglas para cualquier nueva creación en Backend

1. **Capa `domain` (Núcleo Puro)**:
   - Debe contener únicamente entidades de negocio, value objects validados, traits/puertos de repositorios y servicios de pura lógica.
   - **PROHIBIDO**: Importar `application`, `infrastructure`, `navigation` o `tauri`.
   - **PROHIBIDO**: Realizar operaciones directas de Entrada/Salida (I/O), llamadas de red, comandos del sistema o acceso directo a disco dentro del dominio.

2. **Capa `application` (Casos de Uso)**:
   - Orquesta los flujos de la aplicación mediante casos de uso (`use_cases/`).
   - Solo depende de los traits y modelos definidos en `domain`.
   - **PROHIBIDO**: Importar implementaciones concretas de `infrastructure` o depender de `tauri`. Debe recibir los puertos mediante genéricos (`<R: NoteRepository>`) o inyección de dependencias (`Arc<dyn Trait>`).

3. **Capa `infrastructure` (Adaptadores y Framework)**:
   - Implementa los traits de `domain` interactuando con el sistema operativo (sistema de archivos, Git con `gix`, Tantivy, persistencia `postcard`, eventos con `notify`).
   - Contiene la capa de presentación/IPC de Tauri en `infrastructure/tauri/commands.rs`.
   - Los comandos de Tauri deben delegar la lógica de negocio en los casos de uso de `application` y orquestar llamadas de infraestructura.

4. **Flujo para agregar una nueva funcionalidad en Rust**:
   1. ¿Hay nuevas entidades o reglas de negocio? → Definir modelos o value objects en `domain/models/` o `domain/value_objects/`.
   2. ¿Se requiere persistencia o servicio externo? → Definir el trait/puerto en `domain/repositories/` o `domain/services/`.
   3. Crear el caso de uso en `application/use_cases/` que coordine la acción.
   4. Implementar el adaptador técnico en `infrastructure/`.
   5. Exponer el comando `#[tauri::command]` en `infrastructure/tauri/commands.rs` y registrarlo en `src-tauri/src/lib.rs`.
   6. Escribir pruebas unitarias e integración en el módulo correspondiente.

---

## 🏛️ 2. Frontend Svelte/TypeScript: Principios de Feature-Sliced Design (FSD)

El código frontend reside en `src/` y sigue estrictamente **Feature-Sliced Design**.

### Jerarquía de Capas (de arriba hacia abajo)

$$\text{app} \longrightarrow \text{pages} \longrightarrow \text{widgets} \longrightarrow \text{features} \longrightarrow \text{entities} \longrightarrow \text{shared}$$

```
src/
├── app/          # Inicialización global, estilos base (app.css), montaje raíz (App.svelte)
├── pages/        # Vistas de página completa (workspace)
├── widgets/      # Bloques visuales compuestos autónomos (ribbon, status-bar, editor-header, etc.)
├── features/     # Casos de uso e interacciones del usuario (vault-explorer, markdown-editor, etc.)
├── entities/     # Entidades de negocio, sus tipos, stores y UI específica (vault-item, file-type, etc.)
└── shared/       # Código genérico reutilizable sin lógica de negocio (ui kit, api IPC base, lib)
```

### Reglas de Oro FSD

#### 1. Jerarquía Unidireccional de Importaciones (NUNCA hacia arriba)

- Una capa solo puede importar elementos de capas situadas **estrictamente por debajo** en la jerarquía:
  - `pages` puede importar de `widgets`, `features`, `entities`, `shared`.
  - `widgets` puede importar de `features`, `entities`, `shared`.
  - `features` puede importar de `entities`, `shared`.
  - `entities` **SOLO** puede importar de `shared`.
  - `shared` **NUNCA** puede importar de ninguna otra capa (`entities`, `features`, `widgets`, etc.).

#### 2. Cero Importaciones Horizontales (Cross-slice imports)

- **PROHIBIDO**: Una `feature` **NO** puede importar de otra `feature` (`features/A` ❌ `features/B`).
- **PROHIBIDO**: Un `widget` **NO** puede importar de otro `widget` (`widgets/A` ❌ `widgets/B`).
- **PROHIBIDO**: Una `entity` **NO** puede importar de otra `entity` (`entities/A` ❌ `entities/B`).
- **Solución ante código compartido**:
  - Si dos widgets o features comparten un tipo o estado de negocio → Mover a `entities`.
  - Si dos features comparten un servicio o lógica de renderizado headless (ej. diagramas Mermaid/Merman) → Mover a `shared/lib/`.
  - Si se comparten componentes de UI genéricos (botones, diálogos, iconos neutros) → Mover a `shared/ui/`.

#### 3. Estructura Interna Canónica de cada Slice

Cada slice dentro de `features/`, `widgets/` o `entities/` debe organizarse en los siguientes segmentos estándar:

- `ui/`: Componentes Svelte de la slice.
- `model/`: Tipos, estados reactivos, stores (`.svelte.ts`, `.ts`).
- `api/`: Repositorios o llamadas IPC Tauri específicas del slice.
- `lib/`: Utilidades internas y algoritmos propios del slice.
- `index.ts`: **Punto de entrada público obligatorio**.
  - **Solo se debe importar a través del `index.ts`** utilizando los alias de capa (`@entities/vault-item`, `@features/markdown-editor`, etc.).
  - **PROHIBIDO** importar archivos internos profundos de otro slice (ej. ❌ `@features/markdown-editor/ui/MarkdownViewer.svelte`).

#### 4. Terminología FSD

- **PROHIBIDO** crear carpetas `use-cases` en `shared/`. En FSD, la lógica de entidades va en `entities/<slice>/api` o `model`, y los flujos de usuario en `features`.

---

## 🎨 3. Estándares de Código y Calidad

### Svelte 5 (Runes)

- **OBLIGATORIO**: Usar siempre la sintaxis de **Runes**:
  - `$state(...)` para estado reactivo.
  - `$derived(...)` para valores calculados.
  - `$props()` para propiedades de componentes.
  - `$effect(...)` para efectos secundarios controlados.
  - `$bindable()` para props enlazables bidireccionalmente.
  - `{#snippet ...}` y `{@render ...}` para renderizado modular de bloques.
- **PROHIBIDO**: Usar sintaxis heredada de Svelte 3/4 (`export let`, `$: reactive`, `createEventDispatcher`).

### Tokens y Estilos Visuales

- Utilizar siempre las variables CSS del sistema para garantizar soporte dual de temas claro y oscuro:
  - `--bg-primary`, `--bg-secondary`, `--bg-tertiary`
  - `--text-primary`, `--text-secondary`, `--text-muted`
  - `--border-primary`, `--border-secondary`
  - `--accent`
- Componentes accesibles y modales mediante `bits-ui`.

---

## ✅ 4. Verificación Obligatoria de Cada Cambio

Antes de dar por completada cualquier tarea o modificación, el agente debe verificar de forma independiente los siguientes comandos:

```bash
# 1. Comprobación de tipos Svelte 5 y TypeScript (debe dar 0 errores y 0 warnings)
bun run check

# 2. Verificación de build de producción del Frontend
bun run build

# 3. Verificación de la suite de pruebas del Backend Rust y Clippy (todos deben pasar)
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml

# 4. Pruebas unitarias JS/TS
bun test src/

# 5. Cuando se pida «correr todos los tests» (suite completa), ejecutar también los E2E:
bun run test:e2e:embedded:run
```

Adicionalmente, antes de realizar cualquier commit, verificar si los cambios son relevantes e incluirlos en `CHANGELOG.md` (inglés, `## [Unreleased]`) y en `CHANGELOG.es.md` (español, `## [Sin publicar] (Unreleased)`), con las mismas notas.

### Idiomas

El inglés es el idioma base de la interfaz: los textos nuevos se añaden primero en inglés y luego en español (`src/shared/lib/i18n/locales`, `src/entities/command/lib`), nunca fijos en un componente. Los comentarios y los mensajes de commit siguen en español.

### Compilar el binario para el usuario

Cuando el usuario pida compilar o actualizar su app instalada (**solo si lo pide**), usar **siempre** este comando,
tal cual. Es Nushell: ejecutarlo con `nu` desde la raíz del repositorio.

```nu
bun tauri build --features develop; let base = (git describe --tags --always --first-parent --dirty | str trim); let ver = if ($base | str ends-with "-dirty") { $"($base)-(date now | format date '%H:%M:%S')" } else { $base }; let dest = ($"~/.local/bin/synapsers-($ver)" | path expand); let link = ("~/.local/bin/synapsers" | path expand); cp /home/miuler/src/github.com/Miuler/synapse.rs/src-tauri/target/release/synapsers $dest; ^ln -sf $dest $link; notify-send -a Synapse -i ("src-tauri/icons/notification-pulpo.png" | path expand) "Synapse" $"Compilación terminada: ($ver)"
```

Deja el binario en `~/.local/bin/synapsers-<versión>`, apunta a él el enlace `~/.local/bin/synapsers` y avisa con una
notificación. Las ventanas abiertas siguen con la versión anterior hasta reiniciarlas: no cerrarlas por la fuerza.

### Publicar una versión

`ci/release.py <versión>` prepara el commit y el tag. **Nunca subir `main` y el tag a la vez**:

1. Subir primero `main` (`git push origin main`), sin el tag.
2. Comprobar si ese push lanzó «Rust Release» en `main` (lo hace si cambian `src-tauri/Cargo.lock`,
   `src-tauri/Cargo.toml` o `.github/workflows/release.yml`): `gh run list --workflow "Rust Release" --branch main`.
3. Si se lanzó, **esperar a que termine entera, también macOS** (`gh run watch <id>`). Si falla o se cancela,
   resolverlo antes de seguir.
4. Solo entonces subir el tag: `git push origin refs/tags/<versión>` (no `--tags`).

Motivo: el tag aprovecha la caché que guarda `main`. Si corren a la vez compila desde cero y ambos compiten por
las máquinas de macOS; además, un fallo de compilación se ve en `main` antes de etiquetar.

### Pruebas E2E (siempre en la pantalla embebida)

1. **Durante el desarrollo**: siempre ejecutar los archivos E2E en `e2e/` afectados por los cambios (y añadir cobertura si se agrega comportamiento nuevo).
2. **Como último paso (cuando todo esté bien)**: antes de dar la tarea por terminada, ejecutar **todos los tests**, incluyendo la suite completa de pruebas E2E (`bun run test:e2e:embedded:run`).

Las e2e abren la app real; **nunca** se ejecutan en el escritorio del usuario, sino en la pantalla
embebida Xephyr `:100`:

```bash
# Suite completa (pruebas funcionales diarias)
bun run test:e2e:embedded:run

# Pruebas de rendimiento/perfilado (e2e/perf) y capturas de documentación (e2e/docs), bajo demanda
bun run test:e2e:perf
bun run test:e2e:docs

# Solo algunos archivos (mismo entorno)
GDK_BACKEND=x11 DISPLAY=:100 bun e2e/quick.ts <nombre-sin-.test.ts>
```

Si falla porque la pantalla `:100` no existe, ábrela **en segundo plano** y reintenta:

```bash
bun run test:e2e:embedded:x11
```

En **entornos virtuales/headless (VM o contenedor sin `Xephyr`)**, ejecutar con `xvfb-run` desactivando el renderizado DMA-BUF/compositing de WebKitGTK (requiere `tauri-driver` y `webkit2gtk-driver` / `WebKitWebDriver`):

```bash
# Limpiar procesos previos si el puerto 4444 quedó ocupado
pkill -x tauri-driver || true; pkill -x WebKitWebDriver || true

# Ejecutar un archivo E2E concreto
WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 GDK_BACKEND=x11 xvfb-run -a bun test --timeout 60000 e2e/<archivo>.test.ts

# O la suite completa
WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 bun run test:e2e:hiden
```

<!-- braid:agents:start v8 -->
## braid workflow

this repo uses braid (`brd`) for issue tracking. issues live in `.braid/issues/` as markdown files.

basic flow:

1. `brd start` — claim the next ready issue
2. do the work, commit as usual
3. `brd done <id>` — mark the issue complete
4. ship your work:
   - in a worktree: `brd agent merge` (rebase + ff-merge to main)
   - on main: just `git push` (you're already there)

useful commands:

- `brd ls` — list all issues
- `brd ready` — show issues with no unresolved dependencies
- `brd show <id>` — view issue details (shows deps and dependents)
- `brd show <id> --context` — view issue with full content of related issues
- `brd config` — show current workflow configuration
- `brd path <id>` — print the absolute file path of an issue (for hand-editing)

**tip:** before starting work, use `brd show <id> --context` to see the issue plus all its dependencies and dependents in one view.

## working on main vs in a worktree

**quick check — am i in a worktree?**

```bash
cat .braid/agent.toml 2>/dev/null && echo "yes, worktree" || echo "no, main"
```

**if you're in a worktree (feature branch):**

- `brd start` handles syncing automatically
- use `brd agent merge` to ship (rebase + ff-merge to main)
- if you see schema mismatch errors, rebase onto latest main

**if you're on main:**

- `brd start` syncs and claims
- after `brd done`, just `git push` your code commits
- no `brd agent merge` needed — you're already on main

## design and meta issues

**design issues** (`type: design`) require human collaboration:

- don't close autonomously — discuss with human first
- research options, write up trade-offs in the issue body
- produce output before closing (implementation issues or a plan)
- only mark done after human approves

**meta issues** (`type: meta`) are tracking issues:

- group related work under a parent issue
- show progress as "done/total" in `brd ls`
- typically not picked up directly — work on the child issues instead

## syncing issues (issues with code)

this repo stores issues **with code** — issues live in `.braid/issues/` and sync via git.

**how it works:**

- `brd start` auto-syncs: fetches, rebases, claims, commits, and pushes
- `brd done` marks complete and auto-pushes (if auto_push enabled)
- issue changes flow through your normal git workflow

**in a worktree (feature branch):**

```bash
brd done <id>        # marks done, auto-pushes issue state
brd agent merge      # ship code to main (rebase + ff-merge)
```

**on main:**

```bash
brd done <id>        # marks done, auto-pushes issue state
git push             # push your code commits
```

**changing settings:**

- `brd config` — show current config
- `brd config issues-branch <name>` — enable issues-branch for multi-agent setups
<!-- braid:agents:end -->
