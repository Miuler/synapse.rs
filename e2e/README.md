# Pruebas de interfaz (WebDriver)

Manejan la app de escritorio real con `tauri-driver` y WebKitWebDriver. Cada prueba arranca la app
con un `HOME` temporal y una bóveda de ejemplo: nunca toca tu bóveda ni tu configuración.

Requisitos (una vez):

```bash
cargo install tauri-driver --locked
```

`WebKitWebDriver` viene con el paquete `webkitgtk` del sistema.

Ejecutar:

```bash
bun run build:e2e   # el binario de desarrollo (src-tauri/target/debug); carga la interfaz desde el 5173,
                    # el mismo de `tauri dev` (si ya hay un Vite de Synapse ahí, se reutiliza)
bun run test:e2e         # la suite completa
bun run test:e2e:quick   # smoke + las e2e tocadas (sin commitear o en el último commit), en un proceso
bun run test:e2e:quick drawio compare   # … y las que contengan esos nombres
```

Entre archivos compatibles del mismo proceso de `bun test`, el arnés reutiliza una única
ventana de `synapsers` + `tauri-driver` (reiniciando estado y navegando a `/?vault=...`) y sirve
un bundle precompilado cacheado (`vite preview` sobre `node_modules/.cache/synapse-e2e-dist`).
Las pruebas que tocan variables de entorno o usan `{ isolated: true }` arrancan su propia
instancia limpia; con `E2E_DEV=1` se usa `vite dev` y con `E2E_NO_REUSE=1` se desactiva la
reutilización. Un vigilante cierra la app y el servidor al terminar el proceso.

Con `E2E_SHOTS=/ruta/carpeta` las pruebas guardan capturas de pantalla en esa carpeta.

- `smoke.test.ts`: la app arranca con la bóveda de prueba.
- `vault-items.test.ts`: explorador, Quick Open, pestañas, título editable y notas nuevas.
- `perf-ipc.test.ts`: tiempo real por IPC de las dos listas de la bóveda con 6 000 notas.
