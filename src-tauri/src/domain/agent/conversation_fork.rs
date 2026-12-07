//! Construcción de contexto heredado para `/fork` y `/btw` (asides) en Rust (`syna-61su`).

use super::ChatItem;

/// Extrae los ítems heredables desde el último `/compact` (si existe) para bifurcar una conversación.
pub fn build_inherited_items(items: &[ChatItem]) -> Vec<ChatItem> {
    let start = items
        .iter()
        .rposition(|item| matches!(item, ChatItem::Compact { .. }))
        .map(|idx| idx + 1)
        .unwrap_or(0);
    items[start..]
        .iter()
        .filter(|item| {
            matches!(
                item,
                ChatItem::User { .. } | ChatItem::Agent { .. } | ChatItem::Context { .. }
            )
        })
        .cloned()
        .collect()
}

/// Construye el prompt inicial de una pregunta aparte (`/btw`) resumiendo el contexto heredado.
pub fn build_aside_prompt(inherited: &[ChatItem], question: &str) -> String {
    if inherited.is_empty() {
        return question.to_string();
    }
    let mut out = String::from("<conversation_context>\n");
    for item in inherited {
        match item {
            ChatItem::User { text, .. } => {
                out.push_str("User: ");
                out.push_str(text.trim());
                out.push('\n');
            }
            ChatItem::Agent { text, .. } => {
                out.push_str("Assistant: ");
                out.push_str(text.trim());
                out.push('\n');
            }
            ChatItem::Context { text, .. } => {
                out.push_str("Context: ");
                out.push_str(text.trim());
                out.push('\n');
            }
            _ => {}
        }
    }
    out.push_str("</conversation_context>\n\n");
    out.push_str(question);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hereda_solo_desde_ultimo_compact() {
        let items = vec![
            ChatItem::User {
                id: 1,
                text: "viejo".into(),
                attachments: vec![],
                from: None,
                mentions: None,
            },
            ChatItem::Compact { id: 2 },
            ChatItem::User {
                id: 3,
                text: "nuevo".into(),
                attachments: vec![],
                from: None,
                mentions: None,
            },
            ChatItem::Thought {
                id: 4,
                text: "interno".into(),
                duration_ms: Some(1000),
            },
            ChatItem::Agent {
                id: 5,
                text: "respuesta".into(),
            },
        ];

        let inherited = build_inherited_items(&items);
        assert_eq!(inherited.len(), 2);
        let prompt = build_aside_prompt(&inherited, "duda rapida");
        assert!(!prompt.contains("viejo"));
        assert!(prompt.contains("User: nuevo"));
        assert!(prompt.contains("Assistant: respuesta"));
        assert!(prompt.ends_with("duda rapida"));
    }
}
