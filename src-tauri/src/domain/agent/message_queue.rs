//! Cola FIFO de mensajes pendientes por conversación ACP (`syna-fuxw`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedMessage {
    pub id: u64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mentions: Option<Vec<Value>>,
}

/// Cola de mensajes por conversación, segura para despacho secuencial de turnos.
#[derive(Debug, Default)]
pub struct ConversationQueueStore {
    next_id: u64,
    queues: HashMap<String, VecDeque<QueuedMessage>>,
}

impl ConversationQueueStore {
    pub fn new() -> Self {
        Self {
            next_id: 1,
            queues: HashMap::new(),
        }
    }

    pub fn enqueue(
        &mut self,
        conversation_id: &str,
        text: String,
        prompt: Option<String>,
        mentions: Option<Vec<Value>>,
    ) -> QueuedMessage {
        let id = self.next_id;
        self.next_id += 1;
        let msg = QueuedMessage {
            id,
            text,
            prompt,
            mentions,
        };
        self.queues
            .entry(conversation_id.to_string())
            .or_default()
            .push_back(msg.clone());
        msg
    }

    pub fn unqueue(&mut self, conversation_id: &str, id: u64) -> Option<QueuedMessage> {
        let q = self.queues.get_mut(conversation_id)?;
        let pos = q.iter().position(|m| m.id == id)?;
        let removed = q.remove(pos);
        if q.is_empty() {
            self.queues.remove(conversation_id);
        }
        removed
    }

    pub fn pop_next(&mut self, conversation_id: &str) -> Option<QueuedMessage> {
        let q = self.queues.get_mut(conversation_id)?;
        let next = q.pop_front();
        if q.is_empty() {
            self.queues.remove(conversation_id);
        }
        next
    }

    pub fn take_all(&mut self, conversation_id: &str) -> Vec<QueuedMessage> {
        self.queues
            .remove(conversation_id)
            .map(|q| q.into_iter().collect())
            .unwrap_or_default()
    }

    pub fn list(&self, conversation_id: &str) -> Vec<QueuedMessage> {
        self.queues
            .get(conversation_id)
            .map(|q| q.iter().cloned().collect())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fifo_enqueue_pop_y_unqueue() {
        let mut store = ConversationQueueStore::new();
        let m1 = store.enqueue("c1", "primero".into(), None, None);
        let m2 = store.enqueue("c1", "segundo".into(), Some("prompt".into()), None);
        let m3 = store.enqueue("c1", "tercero".into(), None, None);

        assert_eq!(store.list("c1").len(), 3);
        assert_eq!(store.unqueue("c1", m2.id), Some(m2));
        assert_eq!(store.pop_next("c1"), Some(m1));
        assert_eq!(store.pop_next("c1"), Some(m3));
        assert_eq!(store.pop_next("c1"), None);
    }

    #[test]
    fn take_all_vacia_la_cola() {
        let mut store = ConversationQueueStore::new();
        store.enqueue("c1", "a".into(), None, None);
        store.enqueue("c1", "b".into(), None, None);
        let all = store.take_all("c1");
        assert_eq!(all.len(), 2);
        assert!(store.list("c1").is_empty());
    }
}
