//! Modelo de dominio para los ítems de conversación ACP (`ChatItem`) y su agrupación.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Elemento de una conversación con un agente, compatible con el formato JSON de transcripciones.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChatItem {
    #[serde(rename_all = "camelCase")]
    User {
        id: u64,
        text: String,
        #[serde(default)]
        attachments: Vec<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mentions: Option<Vec<Value>>,
    },
    #[serde(rename_all = "camelCase")]
    Agent { id: u64, text: String },
    #[serde(rename_all = "camelCase")]
    Thought {
        id: u64,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        duration_ms: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Tool {
        id: u64,
        tool_call_id: String,
        title: String,
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        status: Option<String>,
        #[serde(default)]
        locations: Vec<Value>,
        #[serde(default)]
        content: Vec<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        raw_input: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        raw_output: Option<Value>,
    },
    #[serde(rename_all = "camelCase")]
    Permission {
        id: u64,
        request: Value,
        #[serde(default)]
        answered: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Elicitation {
        id: u64,
        request: Value,
        #[serde(default)]
        answered: Option<Value>,
    },
    #[serde(rename_all = "camelCase")]
    Error { id: u64, text: String },
    #[serde(rename_all = "camelCase")]
    Compact { id: u64 },
    #[serde(rename_all = "camelCase")]
    Fork {
        id: u64,
        handle: String,
        title: String,
    },
    #[serde(rename_all = "camelCase")]
    Context { id: u64, text: String },
    #[serde(rename_all = "camelCase")]
    Info { id: u64, text: String },
}

impl ChatItem {
    pub fn id(&self) -> u64 {
        match self {
            Self::User { id, .. }
            | Self::Agent { id, .. }
            | Self::Thought { id, .. }
            | Self::Tool { id, .. }
            | Self::Permission { id, .. }
            | Self::Elicitation { id, .. }
            | Self::Error { id, .. }
            | Self::Compact { id }
            | Self::Fork { id, .. }
            | Self::Context { id, .. }
            | Self::Info { id, .. } => *id,
        }
    }
}

/// Acumulador de ítems de una conversación en curso.
/// Agrupa chunks consecutivos de `thought`/`agent`, registra la duración de pensamiento
/// y actualiza llamadas a herramientas por `tool_call_id`.
#[derive(Debug, Default, Clone)]
pub struct ChatItemBuffer {
    items: Vec<ChatItem>,
    next_id: u64,
}

impl ChatItemBuffer {
    pub fn new() -> Self {
        Self {
            items: Vec::new(),
            next_id: 1,
        }
    }

    pub fn from_items(items: Vec<ChatItem>) -> Self {
        let next_id = items.iter().map(ChatItem::id).max().unwrap_or(0) + 1;
        Self { items, next_id }
    }

    pub fn items(&self) -> &[ChatItem] {
        &self.items
    }

    pub fn into_items(self) -> Vec<ChatItem> {
        self.items
    }

    fn alloc_id(&mut self) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    /// Añade un chunk de texto (`"thought"` o `"message"`/`"agent"`), agrupándolo con el último
    /// ítem si es del mismo tipo.
    pub fn push_stream_chunk(&mut self, kind: &str, text: &str) {
        if kind == "user" || text.is_empty() {
            return;
        }
        if kind == "thought" {
            if let Some(ChatItem::Thought {
                text: existing, ..
            }) = self.items.last_mut()
            {
                existing.push_str(text);
                return;
            }
            let id = self.alloc_id();
            self.items.push(ChatItem::Thought {
                id,
                text: text.to_string(),
                duration_ms: None,
            });
        } else {
            if let Some(ChatItem::Agent { text: existing, .. }) = self.items.last_mut() {
                existing.push_str(text);
                return;
            }
            let id = self.alloc_id();
            self.items.push(ChatItem::Agent {
                id,
                text: text.to_string(),
            });
        }
    }

    /// Registra la duración del último bloque `Thought` si está al final de la lista.
    pub fn finish_thought(&mut self, duration_ms: u64) {
        if let Some(ChatItem::Thought {
            duration_ms: slot, ..
        }) = self.items.last_mut()
        {
            *slot = Some(duration_ms);
        }
    }

    /// Inserta o actualiza un ítem `Tool` buscando por `tool_call_id`.
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_tool_call(
        &mut self,
        tool_call_id: String,
        title: Option<String>,
        kind: Option<String>,
        status: Option<String>,
        locations: Vec<Value>,
        content: Vec<Value>,
        raw_input: Option<Value>,
        raw_output: Option<Value>,
    ) {
        if let Some(ChatItem::Tool {
            title: existing_title,
            kind: existing_kind,
            status: existing_status,
            locations: existing_locations,
            content: existing_content,
            raw_input: existing_raw_input,
            raw_output: existing_raw_output,
            ..
        }) = self
            .items
            .iter_mut()
            .rev()
            .find(|item| matches!(item, ChatItem::Tool { tool_call_id: tid, .. } if *tid == tool_call_id))
        {
            if let Some(t) = title {
                *existing_title = t;
            }
            if kind.is_some() {
                *existing_kind = kind;
            }
            if status.is_some() {
                *existing_status = status;
            }
            if !locations.is_empty() {
                *existing_locations = locations;
            }
            if !content.is_empty() {
                *existing_content = content;
            }
            if raw_input.is_some() {
                *existing_raw_input = raw_input;
            }
            if raw_output.is_some() {
                *existing_raw_output = raw_output;
            }
            return;
        }

        let id = self.alloc_id();
        self.items.push(ChatItem::Tool {
            id,
            tool_call_id,
            title: title.unwrap_or_default(),
            kind,
            status,
            locations,
            content,
            raw_input,
            raw_output,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn agrupa_chunks_de_thought_y_agent_y_guarda_duracion() {
        let mut buf = ChatItemBuffer::new();
        buf.push_stream_chunk("thought", "Paso 1. ");
        buf.push_stream_chunk("thought", "Paso 2.");
        buf.finish_thought(3200);
        buf.push_stream_chunk("message", "Hola ");
        buf.push_stream_chunk("message", "mundo");

        assert_eq!(buf.items().len(), 2);
        assert_eq!(
            buf.items()[0],
            ChatItem::Thought {
                id: 1,
                text: "Paso 1. Paso 2.".into(),
                duration_ms: Some(3200),
            }
        );
        assert_eq!(
            buf.items()[1],
            ChatItem::Agent {
                id: 2,
                text: "Hola mundo".into(),
            }
        );
    }

    #[test]
    fn upsert_tool_call_actualiza_existente() {
        let mut buf = ChatItemBuffer::new();
        buf.upsert_tool_call(
            "tc-1".into(),
            Some("read_file".into()),
            Some("read".into()),
            Some("in_progress".into()),
            vec![],
            vec![],
            Some(json!({"path": "a.md"})),
            None,
        );
        buf.upsert_tool_call(
            "tc-1".into(),
            None,
            None,
            Some("completed".into()),
            vec![],
            vec![json!({"type": "text", "text": "ok"})],
            None,
            Some(json!({"ok": true})),
        );

        assert_eq!(buf.items().len(), 1);
        match &buf.items()[0] {
            ChatItem::Tool {
                title,
                status,
                content,
                raw_input,
                raw_output,
                ..
            } => {
                assert_eq!(title, "read_file");
                assert_eq!(status.as_deref(), Some("completed"));
                assert_eq!(content.len(), 1);
                assert!(raw_input.is_some());
                assert!(raw_output.is_some());
            }
            other => panic!("esperaba Tool, obtuve {other:?}"),
        }
    }

    #[test]
    fn serializa_en_camel_case_compatible_con_frontend() {
        let item = ChatItem::Thought {
            id: 7,
            text: "razonando".into(),
            duration_ms: Some(4500),
        };
        let v = serde_json::to_value(&item).unwrap();
        assert_eq!(
            v,
            json!({
                "type": "thought",
                "id": 7,
                "text": "razonando",
                "durationMs": 4500
            })
        );
        let back: ChatItem = serde_json::from_value(v).unwrap();
        assert_eq!(back, item);
    }
}
