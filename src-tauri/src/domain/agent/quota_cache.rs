//! Caché con TTL para cuotas de agentes y formateo de reportes de uso (`syna-vkx0`).

use super::AgentQuota;
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const DEFAULT_QUOTA_MINUTES: u64 = 3;
pub const MAX_QUOTA_MINUTES: u64 = 60;
pub const QUOTA_CLICK_AGE_SECS: u64 = 10;

#[derive(Debug, Clone)]
struct CachedQuota {
    quota: AgentQuota,
    fetched_at: Instant,
}

#[derive(Debug)]
pub struct QuotaCache {
    quota_minutes: u64,
    entries: HashMap<String, CachedQuota>,
}

impl Default for QuotaCache {
    fn default() -> Self {
        Self::new(DEFAULT_QUOTA_MINUTES)
    }
}

impl QuotaCache {
    pub fn new(minutes: u64) -> Self {
        Self {
            quota_minutes: Self::clamp_minutes(minutes),
            entries: HashMap::new(),
        }
    }

    pub fn clamp_minutes(minutes: u64) -> u64 {
        minutes.clamp(1, MAX_QUOTA_MINUTES)
    }

    pub fn quota_minutes(&self) -> u64 {
        self.quota_minutes
    }

    pub fn set_quota_minutes(&mut self, minutes: u64) {
        self.quota_minutes = Self::clamp_minutes(minutes);
    }

    pub fn put(&mut self, agent_id: impl Into<String>, quota: AgentQuota) {
        self.entries.insert(
            agent_id.into(),
            CachedQuota {
                quota,
                fetched_at: Instant::now(),
            },
        );
    }

    /// Devuelve la cuota en caché si todavía es válida según `manual_click` (10s) o `quota_minutes`.
    pub fn get_fresh(&self, agent_id: &str, manual_click: bool) -> Option<&AgentQuota> {
        let entry = self.entries.get(agent_id)?;
        let max_age = if manual_click {
            Duration::from_secs(QUOTA_CLICK_AGE_SECS)
        } else {
            Duration::from_secs(self.quota_minutes * 60)
        };
        (entry.fetched_at.elapsed() < max_age).then_some(&entry.quota)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_y_cache_con_ttl() {
        let mut cache = QuotaCache::new(999);
        assert_eq!(cache.quota_minutes(), MAX_QUOTA_MINUTES);
        cache.set_quota_minutes(0);
        assert_eq!(cache.quota_minutes(), 1);

        let quota = AgentQuota {
            fetched_at: 1_700_000_000_000,
            groups: vec![],
        };
        cache.put("antigravity", quota.clone());
        assert_eq!(cache.get_fresh("antigravity", false), Some(&quota));
        assert_eq!(cache.get_fresh("antigravity", true), Some(&quota));
        assert_eq!(cache.get_fresh("otro", false), None);
    }
}
