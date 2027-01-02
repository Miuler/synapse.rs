---
schema_version: 9
id: syna-5may
title: 'Rendimiento: calcular en Rust las posiciones iniciales del grafo global'
priority: P2
status: done
deps: []
tags:
- rendimiento
- grafo
- rust
- frontend
owner: null
created_at: 2027-01-02T17:40:59.842817925Z
completed_at: 2027-01-02T19:54:26.690109342Z
acceptance:
- Al abrir el grafo global en 2D la ventana no se bloquea calculando posiciones (menos de 100 ms seguidos de trabajo antes del primer dibujo con la bóveda de `e2e/perf/graph-render.test.ts`)
- Filtrar, cambiar de carpeta o de color no mueve los nodos ya colocados
- El grafo local y el 3D se comportan como antes
---

## Problema

Al abrir el grafo global, `force-graph` ejecuta 35 pasos de simulación seguidos (`warmupTicks`) en el hilo de la interfaz: 336 ms con 3.648 nodos enlazados, 717 ms con 8.300 y 1,9 s con 20.000.

El código de abajo usa las mismas fuerzas que `d3-force`. Comparado con d3 tras 60 pasos da el mismo resultado (8.300 nodos: radio 3.717 frente a 3.706, enlace medio 203 frente a 204) y tarda 0,1 s con 3.648 nodos y 0,6 s con 8.300 (4 núcleos), sin bloquear la interfaz.

## Pasos

1. Crea `src-tauri/src/infrastructure/navigation/graph_layout.rs` con este contenido (probado) y decláralo en `navigation/mod.rs`:

```rust
//! Posiciones iniciales del grafo de la bóveda: las mismas fuerzas que `d3-force` en la ventana
//! (enlaces, repulsión y centrado), calculadas aquí para no bloquear la interfaz al abrirlo.
use rayon::prelude::*;

const TICKS: usize = 60;
const ALPHA_DECAY: f32 = 0.05;
const VELOCITY_KEEP: f32 = 0.6;
const LINK_DISTANCE: f32 = 30.0;
const CHARGE: f32 = -30.0;

/// Posición `(x, y)` de cada uno de los `count` nodos unidos por `links` (índices `origen, destino`).
pub fn initial_positions(count: usize, links: &[(usize, usize)]) -> Vec<(f32, f32)> {
    // Espiral de partida de d3: determinista y sin nodos encima de otros
    let golden = std::f32::consts::PI * (3.0 - 5.0_f32.sqrt());
    let (mut x, mut y): (Vec<f32>, Vec<f32>) = (0..count)
        .map(|i| {
            let (r, a) = (10.0 * (0.5 + i as f32).sqrt(), i as f32 * golden);
            (r * a.cos(), r * a.sin())
        })
        .unzip();
    let mut vx = vec![0.0_f32; count];
    let mut vy = vec![0.0_f32; count];
    let mut degree = vec![0.0_f32; count];
    for &(s, t) in links {
        degree[s] += 1.0;
        degree[t] += 1.0;
    }

    let mut alpha = 1.0_f32;
    for _ in 0..TICKS {
        alpha -= alpha * ALPHA_DECAY;
        for &(s, t) in links {
            let dx = x[t] + vx[t] - x[s] - vx[s];
            let dy = y[t] + vy[t] - y[s] - vy[s];
            let dist = (dx * dx + dy * dy).sqrt().max(1e-3);
            let pull = (dist - LINK_DISTANCE) / dist * alpha / degree[s].min(degree[t]);
            let bias = degree[s] / (degree[s] + degree[t]);
            vx[t] -= dx * pull * bias;
            vy[t] -= dy * pull * bias;
            vx[s] += dx * pull * (1.0 - bias);
            vy[s] += dy * pull * (1.0 - bias);
        }
        // Todos contra todos, en paralelo: más simple que un árbol y suficiente para decenas de miles
        let push: Vec<(f32, f32)> = (0..count)
            .into_par_iter()
            .map(|i| {
                let (px, py) = (x[i], y[i]);
                let (mut fx, mut fy) = ([0.0_f32; 8], [0.0_f32; 8]);
                let (xs, ys) = (x.chunks_exact(8), y.chunks_exact(8));
                let rest = xs.remainder().iter().zip(ys.remainder());
                let mut add = |lane: usize, ox: f32, oy: f32| {
                    let (dx, dy) = (ox - px, oy - py);
                    let w = CHARGE * alpha / (dx * dx + dy * dy).max(1.0);
                    fx[lane] += dx * w;
                    fy[lane] += dy * w;
                };
                for (cx, cy) in xs.zip(ys) {
                    for lane in 0..8 {
                        add(lane, cx[lane], cy[lane]);
                    }
                }
                for (&ox, &oy) in rest {
                    add(0, ox, oy);
                }
                (fx.iter().sum(), fy.iter().sum())
            })
            .collect();
        for i in 0..count {
            vx[i] = (vx[i] + push[i].0) * VELOCITY_KEEP;
            vy[i] = (vy[i] + push[i].1) * VELOCITY_KEEP;
            x[i] += vx[i];
            y[i] += vy[i];
        }
        let (mx, my) = (x.iter().sum::<f32>() / count as f32, y.iter().sum::<f32>() / count as f32);
        x.iter_mut().for_each(|v| *v -= mx);
        y.iter_mut().for_each(|v| *v -= my);
    }
    x.into_iter().zip(y).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn distance(a: (f32, f32), b: (f32, f32)) -> f32 {
        (a.0 - b.0).hypot(a.1 - b.1)
    }

    #[test]
    fn linked_nodes_end_closer_than_unlinked_groups() {
        // Dos estrellas separadas: 0 con 1..=5 y 6 con 7..=11
        let links: Vec<_> = (1..=5).map(|i| (0, i)).chain((7..=11).map(|i| (6, i))).collect();
        let p = initial_positions(12, &links);
        assert!(p.iter().all(|(x, y)| x.is_finite() && y.is_finite()));
        assert!(distance(p[0], p[1]) < distance(p[0], p[6]));
    }

    #[test]
    fn is_deterministic_and_accepts_empty_graphs() {
        assert!(initial_positions(0, &[]).is_empty());
        assert_eq!(initial_positions(3, &[(0, 1), (1, 2)]), initial_positions(3, &[(0, 1), (1, 2)]));
    }
}
```

2. `src-tauri/src/domain/graph/graph.rs`, en `GraphNode`:

   ```rust
   /// Posición de partida en el grafo global; solo la tienen los nodos con enlaces
   #[serde(default, skip_serializing_if = "Option::is_none")]
   pub x: Option<i32>,
   #[serde(default, skip_serializing_if = "Option::is_none")]
   pub y: Option<i32>,
   ```

   Son enteros a propósito: `GraphNode` deriva `Eq`, que `f32` no permite, y ocupan menos en el JSON.

3. En `get_vault_graph` (`navigation/engine.rs:1581`), al final y **solo en modo global** (sin `focus_path`):
   - Ordena `nodes` por `id` (vienen de un `HashSet`): así el grafo sale igual cada vez que se abre.
   - Junta los nodos que aparecen en algún enlace, asígnales un índice, llama a `initial_positions` y guarda `x`/`y` redondeados.
   - Con más de 10.000 nodos enlazados no calcules nada (el coste crece con el cuadrado: 20.000 tardan 3,5 s). Déjalo en una constante con su motivo; en ese caso todo funciona como hoy.

4. `src/entities/vault-item/model/types.ts`: `x?: number; y?: number;` en `GraphNode`.

5. `src/features/graph-viewer/ui/GraphViewer.svelte`, `syncGraphData`. **Trampa:** hoy hace `Object.assign(node, n)` en cada filtro; con `x`/`y` en los datos, cada filtro devolvería los nodos a su posición inicial. Úsalas solo al crear el nodo:

   ```ts
   const nodes = visible.nodes.map(({ x, y, ...data }) => {
     let node = nodeCache.get(data.id);
     if (!node) {
       hasNew = true;
       // En 3D faltaría la z: allí las calcula la simulación
       const start = is3DMode || x == null ? {} : { x, y };
       nodeCache.set(data.id, (node = start));
     }
     return Object.assign(node, data);
   });
   ```

6. En la misma función, `warmupTicks`: si el modo es global, 2D y algún nodo trae `x`, usa `1` en vez de `35`. Tiene que ser 1 y no 0: ese paso coloca en el anillo los nodos sueltos (`orphanRing`), que no traen posición. El resto de casos, igual.

## No hacer

- No quites la simulación de JavaScript: hace falta para arrastrar nodos y acabar de acomodarlos.
- No muevas a Rust los filtros, los colores ni las carpetas del grafo.
- No pongas el algoritmo en `domain`: usa `rayon`, que no está permitido ahí.

## Comprobar

`cargo test` (incluidas las pruebas del grafo en `navigation_tests.rs`), `bun run check`, `bun test src/features/graph-viewer`. E2E: `graph-viewer` y `bun run test:e2e:perf` con `graph-render`, antes y después: anota los dos resultados en esta tarea.
## Resultados

Contenedor de 4 núcleos, pantalla virtual sin tarjeta gráfica, bóveda de `graph-render.test.ts` (8.300 nodos). Tres medidas por caso, con binarios optimizados.

Apertura en frío (con una nota abierta, al pasar de «Local» a «Global»):

| | Antes | Después |
|---|---|---|
| Mayor bloqueo antes del primer dibujo | 65–75 ms | 0–64 ms |
| Mayor bloqueo después (pasos de simulación) | 794–829 ms | 89–91 ms |
| Primer dibujo del grafo completo | ~900 ms | 307–343 ms |

`graph-render.test.ts`:

| | Antes | Después |
|---|---|---|
| En pantalla | 754–1259 ms | 537–890 ms |
| Acomodándose: mediana / p95 por cuadro | 36–45 / 51–73 ms | 40 / 53–58 ms |
| Alejando: mediana / p95 | 10–12 / 13–21 ms | 8–9 / 10–11 ms |

Notas:

- `graph-render.test.ts` no mide la apertura en frío: sin ninguna nota abierta, el modo «Local» ya carga todos los nodos y el paso a «Global» los reutiliza. La tabla de apertura en frío sale de una prueba temporal que no se ha subido.
- Con el binario de depuración (`tauri dev`, e2e) el cálculo va sin optimizar y el grafo tarda de 10 a 18 s en aparecer, sin bloquear la ventana. En la aplicación compilada no ocurre.
- En el código de `graph_layout.rs`, `chunks_exact(8)` se cambió por `as_chunks::<8>()`: el clippy de la versión actual de Rust lo exige.
