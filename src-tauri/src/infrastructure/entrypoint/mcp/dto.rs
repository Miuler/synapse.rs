//! Tipos de herramientas y estado del servidor MCP. Los tipos de protocolo y mensajes JSON-RPC
//! viven en `rmcp::model`.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct McpToolAnnotations {
    #[serde(rename = "readOnlyHint", skip_serializing_if = "Option::is_none")]
    pub read_only_hint: Option<bool>,
    #[serde(rename = "destructiveHint", skip_serializing_if = "Option::is_none")]
    pub destructive_hint: Option<bool>,
    #[serde(rename = "idempotentHint", skip_serializing_if = "Option::is_none")]
    pub idempotent_hint: Option<bool>,
    #[serde(rename = "openWorldHint", skip_serializing_if = "Option::is_none")]
    pub open_world_hint: Option<bool>,
}

impl McpToolAnnotations {
    /// Herramienta de solo lectura dentro de la bóveda local cerrada.
    pub fn read_only() -> Self {
        Self {
            read_only_hint: Some(true),
            destructive_hint: Some(false),
            idempotent_hint: Some(true),
            open_world_hint: Some(false),
        }
    }

    /// Herramienta que modifica la bóveda local cerrada.
    pub fn write(destructive: bool, idempotent: bool) -> Self {
        Self {
            read_only_hint: Some(false),
            destructive_hint: Some(destructive),
            idempotent_hint: Some(idempotent),
            open_world_hint: Some(false),
        }
    }
}

impl From<McpToolAnnotations> for rmcp::model::ToolAnnotations {
    fn from(a: McpToolAnnotations) -> Self {
        rmcp::model::ToolAnnotations::from_raw(
            None,
            a.read_only_hint,
            a.destructive_hint,
            a.idempotent_hint,
            a.open_world_hint,
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpTool {
    pub name: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annotations: Option<McpToolAnnotations>,
    #[serde(rename = "inputSchema")]
    pub input_schema: Value,
}

impl From<McpTool> for rmcp::model::Tool {
    fn from(tool: McpTool) -> Self {
        let schema = match tool.input_schema {
            Value::Object(map) => Arc::new(map),
            _ => Arc::new(rmcp::model::JsonObject::new()),
        };
        let mut rmcp_tool = rmcp::model::Tool::new(tool.name, tool.description, schema);
        if let Some(annotations) = tool.annotations {
            rmcp_tool = rmcp_tool.with_annotations(annotations.into());
        }
        rmcp_tool
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpToolsListResult {
    pub tools: Vec<McpTool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpContentItem {
    #[serde(rename = "type")]
    pub content_type: String, // "text" o "image"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Imagen en base64 (solo `type: "image"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(rename = "mimeType", default, skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
}

impl McpContentItem {
    pub fn text(text: impl Into<String>) -> Self {
        Self {
            content_type: "text".to_string(),
            text: Some(text.into()),
            data: None,
            mime_type: None,
        }
    }

    pub fn image(data_base64: String, mime_type: String) -> Self {
        Self {
            content_type: "image".to_string(),
            text: None,
            data: Some(data_base64),
            mime_type: Some(mime_type),
        }
    }
}

impl From<McpContentItem> for rmcp::model::ContentBlock {
    fn from(item: McpContentItem) -> Self {
        match (item.content_type.as_str(), item.data, item.mime_type) {
            ("image", Some(data), Some(mime_type)) => {
                rmcp::model::ContentBlock::image(data, mime_type)
            }
            _ => rmcp::model::ContentBlock::text(item.text.unwrap_or_default()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpCallToolResult {
    pub content: Vec<McpContentItem>,
    #[serde(rename = "isError", default)]
    pub is_error: bool,
}

impl McpCallToolResult {
    pub fn text(text: impl Into<String>) -> Self {
        Self {
            content: vec![McpContentItem::text(text)],
            is_error: false,
        }
    }

    pub fn error(message: impl Into<String>) -> Self {
        Self {
            content: vec![McpContentItem::text(message)],
            is_error: true,
        }
    }
}

impl From<McpCallToolResult> for rmcp::model::CallToolResult {
    fn from(res: McpCallToolResult) -> Self {
        let content = res.content.into_iter().map(Into::into).collect();
        if res.is_error {
            rmcp::model::CallToolResult::error(content)
        } else {
            rmcp::model::CallToolResult::success(content)
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpRuntimeStatus {
    pub running: bool,
    pub port: u16,
    pub endpoint: String,
    pub active_vault: Option<String>,
    pub requests_handled: usize,
    pub last_error: Option<String>,
}
