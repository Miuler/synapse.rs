//! Tareas periódicas de la aplicación (traer las tareas de un tablero, y lo que venga después).
//!
//! El dominio solo decide *cuándo* toca cada una y cómo queda tras ejecutarse; quién la ejecuta
//! (el frontend, para el «Traer» de un tablero) lo resuelve la infraestructura. Los tiempos son
//! milisegundos Unix para que la lógica se pruebe sin reloj.

use serde::{Deserialize, Serialize};

/// Tras un fallo se espera más, hasta este tope.
pub const MAX_BACKOFF_MS: u64 = 60 * 60 * 1000;
/// Si quien la ejecuta no responde en este tiempo, se da por fallida.
pub const RUN_TIMEOUT_MS: u64 = 5 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Idle,
    Running,
    Error,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Job {
    pub id: String,
    /// Qué es: `board_pull`, …; el frontend decide icono y cómo abrirla.
    pub kind: String,
    pub label: String,
    /// Detalle legible: el proveedor, por ejemplo.
    pub detail: String,
    /// Lo que la tarea toca (la ruta del tablero).
    pub target: String,
    pub interval_ms: u64,
    pub paused: bool,
    pub status: JobStatus,
    pub last_run: Option<u64>,
    pub next_run: u64,
    pub last_summary: Option<String>,
    pub last_error: Option<String>,
    pub failures: u32,
    #[serde(skip)]
    pub started_at: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct JobSpec {
    pub id: String,
    pub kind: String,
    pub label: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub target: String,
    pub interval_ms: u64,
}

#[derive(Debug, Default)]
pub struct Scheduler {
    jobs: Vec<Job>,
}

impl Scheduler {
    pub fn jobs(&self) -> &[Job] {
        &self.jobs
    }

    /// Alta o cambio: si ya estaba, conserva su historial y, si el intervalo cambió, rehace la próxima.
    pub fn register(&mut self, spec: JobSpec, now: u64) {
        let interval_ms = spec.interval_ms.max(60_000);
        if let Some(job) = self.jobs.iter_mut().find(|j| j.id == spec.id) {
            if job.interval_ms != interval_ms && job.status != JobStatus::Running {
                job.next_run = job.last_run.unwrap_or(now) + interval_ms;
            }
            job.kind = spec.kind;
            job.label = spec.label;
            job.detail = spec.detail;
            job.target = spec.target;
            job.interval_ms = interval_ms;
            return;
        }
        self.jobs.push(Job {
            id: spec.id,
            kind: spec.kind,
            label: spec.label,
            detail: spec.detail,
            target: spec.target,
            interval_ms,
            paused: false,
            status: JobStatus::Idle,
            last_run: None,
            next_run: now + interval_ms,
            last_summary: None,
            last_error: None,
            failures: 0,
            started_at: None,
        });
    }

    pub fn unregister(&mut self, id: &str) -> bool {
        let before = self.jobs.len();
        self.jobs.retain(|j| j.id != id);
        before != self.jobs.len()
    }

    pub fn set_paused(&mut self, id: &str, paused: bool, now: u64) -> bool {
        let Some(job) = self.jobs.iter_mut().find(|j| j.id == id) else { return false };
        job.paused = paused;
        if !paused && job.next_run < now {
            job.next_run = now;
        }
        true
    }

    /// Las que toca lanzar ahora; quedan «en curso» hasta que llegue su resultado.
    /// Con `force` se lanza esa aunque no le toque (ni esté pausada).
    pub fn take_due(&mut self, now: u64, force: Option<&str>) -> Vec<Job> {
        let mut due = Vec::new();
        for job in &mut self.jobs {
            if job.status == JobStatus::Running {
                continue;
            }
            let forced = force == Some(job.id.as_str());
            if forced || (!job.paused && job.next_run <= now) {
                job.status = JobStatus::Running;
                job.started_at = Some(now);
                due.push(job.clone());
            }
        }
        due
    }

    /// Las que llevan demasiado en curso sin respuesta pasan a error. Devuelve si cambió algo.
    pub fn expire(&mut self, now: u64) -> bool {
        let stale: Vec<String> = self
            .jobs
            .iter()
            .filter(|j| j.status == JobStatus::Running && j.started_at.is_some_and(|s| now.saturating_sub(s) >= RUN_TIMEOUT_MS))
            .map(|j| j.id.clone())
            .collect();
        for id in &stale {
            self.finish(id, Err("timeout".into()), now);
        }
        !stale.is_empty()
    }

    /// Resultado de una ejecución. Tras un fallo se espera el doble cada vez, hasta una hora.
    pub fn finish(&mut self, id: &str, result: Result<String, String>, now: u64) -> Option<Job> {
        let job = self.jobs.iter_mut().find(|j| j.id == id)?;
        job.started_at = None;
        job.last_run = Some(now);
        match result {
            Ok(summary) => {
                job.status = JobStatus::Idle;
                job.failures = 0;
                job.last_error = None;
                job.last_summary = Some(summary);
                job.next_run = now + job.interval_ms;
            }
            Err(error) => {
                job.status = JobStatus::Error;
                job.failures = job.failures.saturating_add(1);
                job.last_error = Some(error);
                let factor = 1u64 << job.failures.min(10);
                job.next_run = now + job.interval_ms.saturating_mul(factor).min(MAX_BACKOFF_MS.max(job.interval_ms));
            }
        }
        Some(job.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60_000;

    fn spec(id: &str, interval_ms: u64) -> JobSpec {
        JobSpec { id: id.into(), kind: "board_pull".into(), label: id.into(), detail: String::new(), target: String::new(), interval_ms }
    }

    #[test]
    fn toca_al_cumplirse_el_intervalo_y_no_se_lanza_dos_veces() {
        let mut s = Scheduler::default();
        s.register(spec("a", 10 * MIN), 0);
        assert!(s.take_due(9 * MIN, None).is_empty());
        assert_eq!(s.take_due(10 * MIN, None).len(), 1);
        assert!(s.take_due(20 * MIN, None).is_empty(), "sigue en curso");
        s.finish("a", Ok("ok".into()), 11 * MIN);
        assert_eq!(s.jobs()[0].next_run, 21 * MIN);
    }

    #[test]
    fn tras_fallar_espera_mas_hasta_una_hora() {
        let mut s = Scheduler::default();
        s.register(spec("a", 10 * MIN), 0);
        s.take_due(10 * MIN, None);
        s.finish("a", Err("x".into()), 10 * MIN);
        assert_eq!(s.jobs()[0].next_run, 30 * MIN);
        for _ in 0..5 {
            s.take_due(u64::MAX / 2, Some("a"));
            s.finish("a", Err("x".into()), 100 * MIN);
        }
        assert_eq!(s.jobs()[0].next_run, 160 * MIN);
        s.take_due(0, Some("a"));
        s.finish("a", Ok("ok".into()), 200 * MIN);
        assert_eq!(s.jobs()[0].failures, 0);
        assert_eq!(s.jobs()[0].next_run, 210 * MIN);
    }

    #[test]
    fn pausada_no_toca_salvo_que_se_fuerce() {
        let mut s = Scheduler::default();
        s.register(spec("a", 10 * MIN), 0);
        s.set_paused("a", true, 0);
        assert!(s.take_due(60 * MIN, None).is_empty());
        assert_eq!(s.take_due(60 * MIN, Some("a")).len(), 1);
    }

    #[test]
    fn sin_respuesta_caduca_en_error() {
        let mut s = Scheduler::default();
        s.register(spec("a", 10 * MIN), 0);
        s.take_due(10 * MIN, None);
        assert!(!s.expire(12 * MIN));
        assert!(s.expire(15 * MIN));
        assert_eq!(s.jobs()[0].status, JobStatus::Error);
    }

    #[test]
    fn volver_a_registrar_conserva_el_historial() {
        let mut s = Scheduler::default();
        s.register(spec("a", 10 * MIN), 0);
        s.take_due(10 * MIN, None);
        s.finish("a", Ok("3 nuevas".into()), 10 * MIN);
        s.register(spec("a", 5 * MIN), 12 * MIN);
        assert_eq!(s.jobs()[0].last_summary.as_deref(), Some("3 nuevas"));
        assert_eq!(s.jobs()[0].next_run, 15 * MIN);
        assert!(s.unregister("a"));
        assert!(s.jobs().is_empty());
    }
}
