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
                let ((xs, x_rest), (ys, y_rest)) = (x.as_chunks::<8>(), y.as_chunks::<8>());
                let mut add = |lane: usize, ox: f32, oy: f32| {
                    let (dx, dy) = (ox - px, oy - py);
                    let w = CHARGE * alpha / (dx * dx + dy * dy).max(1.0);
                    fx[lane] += dx * w;
                    fy[lane] += dy * w;
                };
                for (cx, cy) in xs.iter().zip(ys) {
                    for lane in 0..8 {
                        add(lane, cx[lane], cy[lane]);
                    }
                }
                for (&ox, &oy) in x_rest.iter().zip(y_rest) {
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
