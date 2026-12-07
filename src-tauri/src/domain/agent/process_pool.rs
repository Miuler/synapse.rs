//! Política de ciclo de vida y límite de procesos ACP por agente (`syna-wip5`).

use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackedSession {
    pub session_id: String,
    pub agent_id: String,
    pub visible: bool,
    pub busy: bool,
    pub last_used_ms: i64,
}

/// Administra los límites de procesos por agente y decide qué sesiones ocultas
/// e inactivas liberar cuando se supera el cupo.
#[derive(Debug, Default)]
pub struct ProcessPoolPolicy {
    limits: HashMap<String, usize>,
    sessions: HashMap<String, TrackedSession>,
}

impl ProcessPoolPolicy {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_limit(&mut self, agent_id: impl Into<String>, limit: usize) {
        self.limits.insert(agent_id.into(), limit.max(1));
    }

    pub fn limit_for(&self, agent_id: &str) -> Option<usize> {
        self.limits.get(agent_id).copied()
    }

    pub fn register(&mut self, session: TrackedSession) {
        self.sessions.insert(session.session_id.clone(), session);
    }

    pub fn unregister(&mut self, session_id: &str) {
        self.sessions.remove(session_id);
    }

    pub fn set_visibility(&mut self, session_id: &str, visible: bool, now_ms: i64) {
        if let Some(s) = self.sessions.get_mut(session_id) {
            s.visible = visible;
            s.last_used_ms = now_ms;
        }
    }

    /// Devuelve los `session_id` de sesiones ocultas e inactivas más antiguas que deben
    /// liberarse para respetar el límite configurado de `agent_id`.
    pub fn eviction_candidates(&self, agent_id: &str) -> Vec<String> {
        let Some(limit) = self.limits.get(agent_id).copied() else {
            return vec![];
        };
        let active: Vec<&TrackedSession> = self
            .sessions
            .values()
            .filter(|s| s.agent_id == agent_id)
            .collect();
        if active.len() <= limit {
            return vec![];
        }
        let excess = active.len() - limit;
        let mut hidden_idle: Vec<&TrackedSession> = active
            .into_iter()
            .filter(|s| !s.visible && !s.busy)
            .collect();
        hidden_idle.sort_by_key(|s| s.last_used_ms);
        hidden_idle
            .into_iter()
            .take(excess)
            .map(|s| s.session_id.clone())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selecciona_sesiones_ocultas_inactivas_mas_antiguas() {
        let mut pool = ProcessPoolPolicy::new();
        pool.set_limit("claude", 2);
        pool.register(TrackedSession {
            session_id: "s1".into(),
            agent_id: "claude".into(),
            visible: false,
            busy: false,
            last_used_ms: 100,
        });
        pool.register(TrackedSession {
            session_id: "s2".into(),
            agent_id: "claude".into(),
            visible: false,
            busy: true,
            last_used_ms: 50,
        });
        pool.register(TrackedSession {
            session_id: "s3".into(),
            agent_id: "claude".into(),
            visible: true,
            busy: false,
            last_used_ms: 200,
        });

        assert_eq!(pool.eviction_candidates("claude"), vec!["s1".to_string()]);
    }
}
