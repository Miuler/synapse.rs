use app_lib::infrastructure::entrypoint::mcp::server::McpStdioServer;
use app_lib::infrastructure::entrypoint::mcp::tool_handler::McpToolHandler;
use app_lib::infrastructure::repository::file::note_repository_impl::NoteRepositoryImpl;
use app_lib::infrastructure::repository::git::version_control_impl::VersionControlImpl;
use app_lib::infrastructure::repository::tantivy::full_text_index_impl::FullTextIndexImpl;
use serde_json::json;
use std::fs;
use std::sync::Arc;
use tempfile::tempdir;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};

struct TestStdioClient {
    rt: tokio::runtime::Runtime,
    writer: Option<DuplexStream>,
    reader: BufReader<DuplexStream>,
    server_task: Option<tokio::task::JoinHandle<Result<(), String>>>,
}

impl TestStdioClient {
    fn new<R, I, G>(server: McpStdioServer<R, I, G>) -> Self
    where
        R: app_lib::domain::note::note_repository::NoteRepository + 'static,
        I: app_lib::domain::search::full_text_index::FullTextIndex + ?Sized + 'static,
        G: app_lib::domain::version::version_control::VersionControl + 'static,
    {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("Debe construir runtime Tokio para test MCP");
        let (client_tx, server_rx) = tokio::io::duplex(256 * 1024);
        let (server_tx, client_rx) = tokio::io::duplex(256 * 1024);
        let server_task = rt.spawn(async move { server.serve_io(server_rx, server_tx).await });
        Self {
            rt,
            writer: Some(client_tx),
            reader: BufReader::new(client_rx),
            server_task: Some(server_task),
        }
    }

    fn connect_and_initialize<R, I, G>(server: McpStdioServer<R, I, G>) -> Self
    where
        R: app_lib::domain::note::note_repository::NoteRepository + 'static,
        I: app_lib::domain::search::full_text_index::FullTextIndex + ?Sized + 'static,
        G: app_lib::domain::version::version_control::VersionControl + 'static,
    {
        let mut client = Self::new(server);
        let init_req = json!({
            "jsonrpc": "2.0",
            "id": 0,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": { "name": "test-client", "version": "1.0" }
            }
        })
        .to_string();
        let init_resp = client.send_raw(&init_req);
        let init_val: serde_json::Value = serde_json::from_str(&init_resp).unwrap();
        assert_eq!(
            init_val["result"]["serverInfo"]["name"],
            "synapse-mcp-server"
        );
        let initialized = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        })
        .to_string();
        client.send_notification(&initialized);
        client
    }

    fn send_notification(&mut self, msg: &str) {
        let writer = self.writer.as_mut().expect("writer activo");
        self.rt.block_on(async {
            writer.write_all(msg.as_bytes()).await.unwrap();
            writer.write_all(b"\n").await.unwrap();
            writer.flush().await.unwrap();
        });
    }

    fn send_raw(&mut self, msg: &str) -> String {
        let writer = self.writer.as_mut().expect("writer activo");
        let reader = &mut self.reader;
        self.rt.block_on(async {
            writer.write_all(msg.as_bytes()).await.unwrap();
            writer.write_all(b"\n").await.unwrap();
            writer.flush().await.unwrap();
            let mut line = String::new();
            let n = reader.read_line(&mut line).await.unwrap();
            assert!(n > 0, "El servidor MCP cerró stdio inesperadamente");
            line.trim_end_matches(&['\r', '\n'][..]).to_string()
        })
    }

    fn finish(mut self) -> Result<(), String> {
        drop(self.writer.take());
        if let Some(handle) = self.server_task.take() {
            self.rt
                .block_on(handle)
                .map_err(|e| e.to_string())?
        } else {
            Ok(())
        }
    }
}

/// Las pruebas no escriben en la configuración real del usuario (`~/.config/synapsers`, donde está
/// el registro de puertos del MCP): usan una carpeta temporal propia para todo el binario.
fn isolate_config() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let dir = std::env::temp_dir().join(format!("synapse-mcp-tests-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        // SAFETY: se fija una sola vez, antes de que las pruebas lean la variable
        unsafe { std::env::set_var("SYNAPSE_CONFIG_DIR", &dir) };
    });
}

#[test]
fn test_mcp_server_initialize_tools_and_read_write_cycle() {
    isolate_config();
    let temp = tempdir().unwrap();
    let vault_path = temp.path().to_path_buf();

    // Crear notas de prueba
    let note1_path = vault_path.join("arquitectura.md");
    fs::write(
        &note1_path,
        "---\ntitle: Arquitectura Synapse\ntags: [rust, tauri, onion]\n---\n# Arquitectura\nDetalles del backend. Ver [[agentes]].",
    )
    .unwrap();

    let note2_path = vault_path.join("agentes.md");
    fs::write(&note2_path, "# Agentes\nProtocolo MCP implementado.").unwrap();

    let note_repo = NoteRepositoryImpl::new();

    // Índice Tantivy en memoria / carpeta de prueba
    let fts_dir = vault_path.join(".synapse").join("index");
    let full_text_index = FullTextIndexImpl::open_or_create(&fts_dir)
        .ok()
        .map(Arc::new);
    let git_service = Some(Arc::new(VersionControlImpl));

    let tool_handler = McpToolHandler::new(vault_path.clone(), note_repo, full_text_index, git_service, std::sync::Arc::new(app_lib::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl), std::sync::Arc::new(app_lib::infrastructure::repository::file::pdf_document_repository_impl::PdfDocumentRepositoryImpl));
    let server = McpStdioServer::new(tool_handler);
    let mut client = TestStdioClient::new(server);

    // 1. Test initialize + notifications/initialized
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": { "name": "test-client", "version": "1.0" }
        }
    })
    .to_string();

    let resp_init = client.send_raw(&init_req);
    let init_val: serde_json::Value = serde_json::from_str(&resp_init).unwrap();
    assert_eq!(
        init_val["result"]["serverInfo"]["name"],
        "synapse-mcp-server"
    );
    client.send_notification(
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        })
        .to_string(),
    );

    // 2. Test tools/list con todas las herramientas enriquecidas
    let list_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/list",
        "params": {}
    })
    .to_string();

    let resp_tools = client.send_raw(&list_req);
    let tools_val: serde_json::Value = serde_json::from_str(&resp_tools).unwrap();
    let tools = tools_val["result"]["tools"].as_array().unwrap();
    assert!(tools.iter().any(|t| t["name"] == "search_notes"));
    assert!(tools.iter().any(|t| t["name"] == "full_text_search"));
    assert!(tools.iter().any(|t| t["name"] == "read_note"));
    assert!(tools.iter().any(|t| t["name"] == "write_note"));
    assert!(
        tools
            .iter()
            .any(|t| t["name"] == "get_backlinks_and_relations")
    );
    assert!(tools.iter().any(|t| t["name"] == "get_vault_git_status"));
    assert!(tools.iter().any(|t| t["name"] == "list_vault_tree"));

    // Validar anotaciones normativas según especificación oficial MCP
    let write_tool = tools.iter().find(|t| t["name"] == "write_note").unwrap();
    assert_eq!(write_tool["annotations"]["readOnlyHint"], false);
    assert_eq!(write_tool["annotations"]["destructiveHint"], true);
    assert_eq!(write_tool["annotations"]["idempotentHint"], true);
    assert_eq!(write_tool["annotations"]["openWorldHint"], false);

    let patch_tool = tools.iter().find(|t| t["name"] == "patch_note").unwrap();
    assert_eq!(patch_tool["annotations"]["readOnlyHint"], false);
    assert_eq!(patch_tool["annotations"]["destructiveHint"], true);
    assert_eq!(patch_tool["annotations"]["idempotentHint"], false);
    assert_eq!(patch_tool["annotations"]["openWorldHint"], false);

    let append_tool = tools
        .iter()
        .find(|t| t["name"] == "append_to_note")
        .unwrap();
    assert_eq!(append_tool["annotations"]["readOnlyHint"], false);
    assert_eq!(append_tool["annotations"]["destructiveHint"], false);
    assert_eq!(append_tool["annotations"]["idempotentHint"], false);
    assert_eq!(append_tool["annotations"]["openWorldHint"], false);

    let move_tool = tools.iter().find(|t| t["name"] == "move_notes").unwrap();
    assert_eq!(move_tool["annotations"]["readOnlyHint"], false);
    assert_eq!(move_tool["annotations"]["destructiveHint"], true);
    assert_eq!(move_tool["annotations"]["idempotentHint"], false);
    assert_eq!(move_tool["annotations"]["openWorldHint"], false);

    let delete_tool = tools.iter().find(|t| t["name"] == "delete_note").unwrap();
    assert_eq!(delete_tool["annotations"]["readOnlyHint"], false);
    assert_eq!(delete_tool["annotations"]["destructiveHint"], true);
    assert_eq!(delete_tool["annotations"]["idempotentHint"], false);
    assert_eq!(delete_tool["annotations"]["openWorldHint"], false);

    let read_tool = tools.iter().find(|t| t["name"] == "read_note").unwrap();
    assert_eq!(read_tool["annotations"]["readOnlyHint"], true);
    assert_eq!(read_tool["annotations"]["destructiveHint"], false);
    assert_eq!(read_tool["annotations"]["idempotentHint"], true);
    assert_eq!(read_tool["annotations"]["openWorldHint"], false);

    // 3. Test tools/call search_notes
    let search_req = json!({
        "jsonrpc": "2.0",
        "id": 3,
        "method": "tools/call",
        "params": {
            "name": "search_notes",
            "arguments": {
                "query": "arquitectura"
            }
        }
    })
    .to_string();

    let resp_search = client.send_raw(&search_req);
    let search_val: serde_json::Value = serde_json::from_str(&resp_search).unwrap();
    let text = search_val["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("arquitectura.md"));
    assert!(text.contains("Arquitectura Synapse"));

    // 4. Test tools/call get_backlinks_and_relations para 'agentes.md'
    let backlinks_req = json!({
        "jsonrpc": "2.0",
        "id": 4,
        "method": "tools/call",
        "params": {
            "name": "get_backlinks_and_relations",
            "arguments": {
                "relative_path": "agentes.md"
            }
        }
    })
    .to_string();

    let resp_bl = client.send_raw(&backlinks_req);
    let bl_val: serde_json::Value = serde_json::from_str(&resp_bl).unwrap();
    let bl_text = bl_val["result"]["content"][0]["text"].as_str().unwrap();
    assert!(bl_text.contains("arquitectura.md")); // arquitectura.md tiene un enlace hacia [[agentes]]

    // 5. Test tools/call write_note
    let write_req = json!({
        "jsonrpc": "2.0",
        "id": 5,
        "method": "tools/call",
        "params": {
            "name": "write_note",
            "arguments": {
                "relative_path": "notas/nuevo.md",
                "title": "Nuevo Documento",
                "content": "# Nuevo\nContenido creado por agente.",
                "tags": ["ia", "mcp"]
            }
        }
    })
    .to_string();

    let resp_write = client.send_raw(&write_req);
    let write_val: serde_json::Value = serde_json::from_str(&resp_write).unwrap();
    assert!(!write_val["result"]["isError"].as_bool().unwrap_or(false));

    // Crear segunda nota en la misma carpeta 'notas/' y una subcarpeta 'notas/sub'
    let write_req_2 = json!({
        "jsonrpc": "2.0",
        "id": 6,
        "method": "tools/call",
        "params": {
            "name": "write_note",
            "arguments": {
                "relative_path": "notas/hermana.md",
                "title": "Nota Hermana",
                "content": "# Hermana\nOtra nota en la misma carpeta.",
                "tags": ["hermana"]
            }
        }
    })
    .to_string();
    let _ = client.send_raw(&write_req_2);
    std::fs::create_dir_all(vault_path.join("notas/subcarpeta")).unwrap();

    // 6. Test list_folder_contents sobre 'notas'
    let folder_req = json!({
        "jsonrpc": "2.0",
        "id": 7,
        "method": "tools/call",
        "params": {
            "name": "list_folder_contents",
            "arguments": {
                "folder_path": "notas",
                "include_notes": true,
                "include_folders": true
            }
        }
    })
    .to_string();
    let resp_folder = client.send_raw(&folder_req);
    let folder_val: serde_json::Value = serde_json::from_str(&resp_folder).unwrap();
    let folder_text = folder_val["result"]["content"][0]["text"].as_str().unwrap();
    assert!(folder_text.contains("notas/nuevo.md"));
    assert!(folder_text.contains("notas/hermana.md"));
    assert!(folder_text.contains("notas/subcarpeta"));

    // 7. Test list_sibling_notes a partir de 'notas/nuevo.md'
    let siblings_req = json!({
        "jsonrpc": "2.0",
        "id": 8,
        "method": "tools/call",
        "params": {
            "name": "list_sibling_notes",
            "arguments": {
                "relative_path": "notas/nuevo.md",
                "include_self": false,
                "include_folders": false
            }
        }
    })
    .to_string();
    let resp_siblings = client.send_raw(&siblings_req);
    let siblings_val: serde_json::Value = serde_json::from_str(&resp_siblings).unwrap();
    let siblings_text = siblings_val["result"]["content"][0]["text"]
        .as_str()
        .unwrap();
    let parsed_siblings: serde_json::Value = serde_json::from_str(siblings_text).unwrap();
    assert_eq!(parsed_siblings["notes_count"], 1);
    assert_eq!(
        parsed_siblings["notes"][0]["relative_path"],
        "notas/hermana.md"
    );
    assert_eq!(parsed_siblings["notes"][0]["title"], "Nota Hermana");

    // 8. Test move_notes moviendo lista de notas a una subcarpeta destino
    let move_req = json!({
        "jsonrpc": "2.0",
        "id": 9,
        "method": "tools/call",
        "params": {
            "name": "move_notes",
            "arguments": {
                "notes": ["notas/nuevo.md", "notas/hermana.md"],
                "target_folder": "archivo/2026",
                "create_target_folder": true
            }
        }
    })
    .to_string();
    let resp_move = client.send_raw(&move_req);
    let move_val: serde_json::Value = serde_json::from_str(&resp_move).unwrap();
    let move_text = move_val["result"]["content"][0]["text"].as_str().unwrap();
    let parsed_move: serde_json::Value = serde_json::from_str(move_text).unwrap();
    assert_eq!(parsed_move["moved_count"], 2);
    assert_eq!(parsed_move["errors_count"], 0);
    assert!(vault_path.join("archivo/2026/nuevo.md").exists());
    assert!(vault_path.join("archivo/2026/hermana.md").exists());
    assert!(!vault_path.join("notas/nuevo.md").exists());

    // 9. Test delete_note (incluyendo verificación de expected_hash y eliminación física)
    let del_occ_mismatch_req = json!({
        "jsonrpc": "2.0",
        "id": 10,
        "method": "tools/call",
        "params": {
            "name": "delete_note",
            "arguments": {
                "relative_path": "archivo/2026/nuevo.md",
                "expected_hash": "sha256:hashincorrecto12345"
            }
        }
    })
    .to_string();
    let resp_del_fail = client.send_raw(&del_occ_mismatch_req);
    let del_fail_val: serde_json::Value = serde_json::from_str(&resp_del_fail).unwrap();
    assert!(del_fail_val["result"]["isError"].as_bool().unwrap_or(false));
    assert!(vault_path.join("archivo/2026/nuevo.md").exists());

    let del_req = json!({
        "jsonrpc": "2.0",
        "id": 11,
        "method": "tools/call",
        "params": {
            "name": "delete_note",
            "arguments": {
                "relative_path": "archivo/2026/nuevo.md"
            }
        }
    })
    .to_string();
    let resp_del = client.send_raw(&del_req);
    let del_val: serde_json::Value = serde_json::from_str(&resp_del).unwrap();
    assert!(!del_val["result"]["isError"].as_bool().unwrap_or(false));
    assert!(!vault_path.join("archivo/2026/nuevo.md").exists());

    // 10. Test resources/list y prompts/list sobre el mismo transporte stdio
    let res_list_req = json!({
        "jsonrpc": "2.0",
        "id": 12,
        "method": "resources/list",
        "params": {}
    })
    .to_string();
    let res_list_val: serde_json::Value =
        serde_json::from_str(&client.send_raw(&res_list_req)).unwrap();
    assert!(res_list_val["result"]["resources"].is_array());

    let prompts_list_req = json!({
        "jsonrpc": "2.0",
        "id": 13,
        "method": "prompts/list",
        "params": {}
    })
    .to_string();
    let prompts_list_val: serde_json::Value =
        serde_json::from_str(&client.send_raw(&prompts_list_req)).unwrap();
    assert!(prompts_list_val["result"]["prompts"].is_array());

    client
        .finish()
        .expect("El servidor stdio debe cerrar limpiamente en EOF");

    // 11. Test MCP 2026-07-28 server/discover sobre stdio sin initialize previo (EOF limpio)
    let discover_handler = McpToolHandler::new(
        vault_path,
        NoteRepositoryImpl::new(),
        None::<Arc<dyn app_lib::domain::search::full_text_index::FullTextIndex>>,
        None::<Arc<VersionControlImpl>>,
        std::sync::Arc::new(app_lib::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl),
        std::sync::Arc::new(app_lib::infrastructure::repository::file::pdf_document_repository_impl::PdfDocumentRepositoryImpl),
    );
    let mut discover_client = TestStdioClient::new(McpStdioServer::new(discover_handler));
    let discover_req = json!({
        "jsonrpc": "2.0",
        "id": 14,
        "method": "server/discover",
        "params": {
            "_meta": {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {}
            }
        }
    })
    .to_string();
    let discover_val: serde_json::Value =
        serde_json::from_str(&discover_client.send_raw(&discover_req)).unwrap();
    assert_eq!(
        discover_val["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
        "synapse-mcp-server"
    );
    let versions = discover_val["result"]["supportedVersions"]
        .as_array()
        .expect("supportedVersions debe ser un arreglo");
    assert!(versions.iter().any(|v| v == "2026-07-28"));
    discover_client
        .finish()
        .expect("EOF tras server/discover debe finalizar sin error");
}

struct DummyMcpProvider {
    vault: std::path::PathBuf,
}

impl app_lib::infrastructure::entrypoint::mcp::server::McpContextProvider for DummyMcpProvider {
    fn get_context(
        &self,
    ) -> (
        Option<std::path::PathBuf>,
        Option<std::sync::Arc<dyn app_lib::domain::search::full_text_index::FullTextIndex>>,
    ) {
        (Some(self.vault.clone()), None)
    }
}

#[test]
fn test_mcp_background_runtime_lifecycle_and_http() {
    isolate_config();
    use app_lib::infrastructure::entrypoint::mcp::server::McpBackgroundRuntime;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::sync::Arc;
    use tempfile::tempdir;

    let temp_dir = tempdir().unwrap();
    let vault_path = temp_dir.path().to_path_buf();
    let provider = Arc::new(DummyMcpProvider { vault: vault_path });
    let runtime = McpBackgroundRuntime::new(provider);

    // 1. Estado inicial
    let initial_status = runtime.get_status();
    assert!(!initial_status.running);

    // 2. Start
    let started_status = runtime.start().expect("Debe iniciar runtime MCP");
    assert!(started_status.running);
    let port = started_status.port;

    // 3. Probar GET /health
    {
        let mut stream = TcpStream::connect(format!("127.0.0.1:{}", port))
            .expect("Debe conectar a servidor HTTP");
        stream
            .write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        assert!(response.contains("200 OK"));
        assert!(response.contains("synapse-mcp-server"));
    }

    // 4. Probar POST /mcp con JSON-RPC initialize
    {
        let body = serde_json::json!({
            "jsonrpc": "2.0",
            "id": 42,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": { "name": "test-http-client", "version": "1.0" }
            }
        })
        .to_string();

        let req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: {}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );

        let mut stream = TcpStream::connect(format!("127.0.0.1:{}", port))
            .expect("Debe conectar a servidor HTTP");
        stream.write_all(req.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        assert!(response.contains("200 OK"));
        assert!(response.contains("protocolVersion"));
        assert!(response.contains("synapse-mcp-server"));
    }

    // 5. Toggle (apagar)
    let toggled_status = runtime.toggle().expect("Debe alternar runtime");
    assert!(!toggled_status.running);
    assert_eq!(toggled_status.requests_handled, 2);
}

#[test]
fn test_mcp_workspace_reopen_auto_activation() {
    isolate_config();
    use app_lib::domain::mcp::mcp_repository::McpConfigRepository;
    use app_lib::infrastructure::entrypoint::mcp::server::McpBackgroundRuntime;
    use app_lib::infrastructure::repository::file::mcp_repository_impl::McpConfigRepositoryImpl;
    use std::sync::Arc;
    use tempfile::tempdir;

    let temp_dir = tempdir().unwrap();
    let vault_path = temp_dir.path().to_path_buf();
    let provider = Arc::new(DummyMcpProvider {
        vault: vault_path.clone(),
    });
    let runtime = McpBackgroundRuntime::new(provider);
    let mcp_repo = McpConfigRepositoryImpl::new();

    // 1. Inicialmente no está activo ni habilitado
    assert!(!runtime.get_status().running);
    assert!(!mcp_repo.is_vault_enabled(&vault_path));

    // 2. Usuario activa MCP en este workspace
    let started = runtime.start().expect("Debe arrancar servidor");
    assert!(started.running);
    assert!(mcp_repo.is_vault_enabled(&vault_path));
    let cfg = mcp_repo
        .read_vault_config(&vault_path)
        .expect("Config debe existir");
    assert!(cfg.enabled);

    // 3. Usuario cierra la aplicación (simulando WindowEvent::Destroyed -> runtime.stop())
    let stopped = runtime.stop().expect("Debe detener runtime");
    assert!(!stopped.running);

    // 4. VERIFICACIÓN CRÍTICA: La preferencia del vault DEBE seguir siendo enabled = true
    let cfg_after_close = mcp_repo
        .read_vault_config(&vault_path)
        .expect("Config debe preservarse");
    assert!(
        cfg_after_close.enabled,
        "La configuración del vault debe mantener enabled: true"
    );
    assert!(mcp_repo.is_vault_enabled(&vault_path));

    // 5. Usuario vuelve a abrir el workspace -> activate_vault invoca sync_for_vault
    runtime.sync_for_vault(&vault_path);
    assert!(
        runtime.get_status().running,
        "El servidor MCP debe reactivarse automáticamente al reabrir el workspace"
    );

    // 6. Si el usuario decide apagarlo voluntariamente (toggle o disable)
    let toggled_off = runtime.toggle().expect("Debe desactivar voluntariamente");
    assert!(!toggled_off.running);
    assert!(!mcp_repo.is_vault_enabled(&vault_path));

    // 7. Simular cierre y reapertura de nuevo
    let _ = runtime.stop();
    runtime.sync_for_vault(&vault_path);
    assert!(
        !runtime.get_status().running,
        "No debe reactivarse si el usuario lo dejó apagado"
    );
}

#[test]
fn test_mcp_evolved_tools_suite() {
    isolate_config();
    use app_lib::domain::note::note::Note;
    use app_lib::domain::note::note_path::NoteRelativePath;
    use app_lib::domain::note::note_repository::NoteRepository;
    use app_lib::infrastructure::entrypoint::mcp::server::McpStdioServer;
    use app_lib::infrastructure::entrypoint::mcp::tool_handler::McpToolHandler;
    use app_lib::infrastructure::repository::file::note_repository_impl::NoteRepositoryImpl;
    use app_lib::infrastructure::repository::git::version_control_impl::VersionControlImpl;
    use serde_json::json;
    use std::sync::Arc;
    use tempfile::tempdir;

    let temp_dir = tempdir().unwrap();
    let vault_path = temp_dir.path().to_path_buf();
    let repo = NoteRepositoryImpl::new();
    let git = Arc::new(VersionControlImpl::new());

    // Crear nota de prueba con múltiples secciones, frontmatter y bloques especiales
    let initial_content = r#"---
title: Arquitectura Synapse
tags: [rust, mcp, acp]
aliases: [Synapse Arch]
---

# Introducción
Este es el párrafo inicial de arquitectura.

## Componentes
- Frontend: Svelte 5 Runes
- Backend: Rust Tauri v2

```mermaid
graph TD
A[Cliente ACP] --> B[Servidor MCP]
```

## Tareas
- [ ] Implementar patch_note
- [x] Diseñar especificación
"#;

    let rel_path = NoteRelativePath::new("arquitectura.md").unwrap();
    let note = Note::with_encoding(
        rel_path.clone(),
        "".to_string(),
        "Arquitectura Synapse".to_string(),
        initial_content.to_string(),
        "UTF-8".to_string(),
    );
    repo.save_note(&vault_path, &note).unwrap();

    let tool_handler = McpToolHandler::new(
        vault_path.clone(),
        NoteRepositoryImpl::new(),
        None::<Arc<dyn app_lib::domain::search::full_text_index::FullTextIndex>>,
        Some(git),
        std::sync::Arc::new(app_lib::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl),
        std::sync::Arc::new(app_lib::infrastructure::repository::file::pdf_document_repository_impl::PdfDocumentRepositoryImpl),
    );
    let mut client = TestStdioClient::connect_and_initialize(McpStdioServer::new(tool_handler));

    // 1. Probar read_note en mode='metadata_only'
    let req_meta = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "read_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "mode": "metadata_only"
            }
        }
    })
    .to_string();
    let resp_meta = client.send_raw(&req_meta);
    let val_meta: serde_json::Value = serde_json::from_str(&resp_meta).unwrap();
    let meta_obj: serde_json::Value =
        serde_json::from_str(val_meta["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert!(
        meta_obj["content_hash"]
            .as_str()
            .unwrap()
            .starts_with("sha256:")
    );
    assert_eq!(meta_obj["detected_blocks"]["mermaid_count"], 1);
    assert_eq!(meta_obj["toc"].as_array().unwrap().len(), 3);
    let expected_hash = meta_obj["content_hash"].as_str().unwrap().to_string();

    // 2. Probar search_in_note
    let req_search_in = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {
            "name": "search_in_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "query": "Svelte 5"
            }
        }
    })
    .to_string();
    let resp_search_in = client.send_raw(&req_search_in);
    let val_search_in: serde_json::Value = serde_json::from_str(&resp_search_in).unwrap();
    let search_in_obj: serde_json::Value = serde_json::from_str(
        val_search_in["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(search_in_obj["total_matches"], 1);
    assert!(
        !search_in_obj["matches"][0]["context"]
            .as_array()
            .unwrap()
            .is_empty()
    );

    // 3. Probar patch_note con dry_run y luego aplicación real con expected_hash
    let req_patch_dry = json!({
        "jsonrpc": "2.0",
        "id": 3,
        "method": "tools/call",
        "params": {
            "name": "patch_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "old_text": "Backend: Rust Tauri v2",
                "new_text": "Backend: Rust Tauri v2 con Onion Architecture",
                "expected_hash": expected_hash,
                "dry_run": true
            }
        }
    })
    .to_string();
    let resp_patch_dry = client.send_raw(&req_patch_dry);
    let val_patch_dry: serde_json::Value = serde_json::from_str(&resp_patch_dry).unwrap();
    let patch_dry_obj: serde_json::Value = serde_json::from_str(
        val_patch_dry["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert!(
        patch_dry_obj["unified_diff"]
            .as_str()
            .unwrap()
            .contains("+- Backend: Rust Tauri v2 con Onion Architecture")
    );

    // Aplicar patch real
    let req_patch_real = json!({
        "jsonrpc": "2.0",
        "id": 4,
        "method": "tools/call",
        "params": {
            "name": "patch_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "old_text": "Backend: Rust Tauri v2",
                "new_text": "Backend: Rust Tauri v2 con Onion Architecture",
                "expected_hash": expected_hash
            }
        }
    })
    .to_string();
    let resp_patch_real = client.send_raw(&req_patch_real);
    let val_patch_real: serde_json::Value = serde_json::from_str(&resp_patch_real).unwrap();
    let patch_real_obj: serde_json::Value = serde_json::from_str(
        val_patch_real["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(patch_real_obj["status"], "success");

    // Verificar en disco
    let updated_read = repo.read_note(&vault_path, &rel_path).unwrap();
    assert!(
        updated_read
            .content
            .contains("Backend: Rust Tauri v2 con Onion Architecture")
    );

    // 4. Probar OCC failure en patch_note (hash anterior ya no es válido)
    let req_patch_occ_fail = json!({
        "jsonrpc": "2.0",
        "id": 5,
        "method": "tools/call",
        "params": {
            "name": "patch_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "old_text": "Frontend: Svelte 5 Runes",
                "new_text": "Frontend: Svelte 5 Runes + FSD",
                "expected_hash": expected_hash
            }
        }
    })
    .to_string();
    let resp_patch_occ_fail = client.send_raw(&req_patch_occ_fail);
    assert!(
        resp_patch_occ_fail.contains("Conflicto OCC") || resp_patch_occ_fail.contains("isError")
    );

    // 5. Probar append_to_note dentro de sección Tareas
    let req_append = json!({
        "jsonrpc": "2.0",
        "id": 6,
        "method": "tools/call",
        "params": {
            "name": "append_to_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "content": "- [ ] Tarea agregada automáticamente por agente MCP",
                "section_heading": "## Tareas"
            }
        }
    })
    .to_string();
    let resp_append = client.send_raw(&req_append);
    let val_append: serde_json::Value = serde_json::from_str(&resp_append).unwrap();
    assert_ne!(val_append["result"]["isError"], serde_json::json!(true));
    let after_append = repo.read_note(&vault_path, &rel_path).unwrap();
    assert!(
        after_append
            .content
            .contains("- [ ] Tarea agregada automáticamente por agente MCP")
    );

    // 6. Probar update_note_metadata atómico
    let req_meta_up = json!({
        "jsonrpc": "2.0",
        "id": 7,
        "method": "tools/call",
        "params": {
            "name": "update_note_metadata",
            "arguments": {
                "relative_path": "arquitectura.md",
                "add_tags": ["linux/cachyos", "onion-architecture", "tested"],
                "remove_tags": ["acp"]
            }
        }
    })
    .to_string();
    let resp_meta_up = client.send_raw(&req_meta_up);
    let val_meta_up: serde_json::Value = serde_json::from_str(&resp_meta_up).unwrap();
    assert_ne!(val_meta_up["result"]["isError"], serde_json::json!(true));
    let after_meta = repo.read_note(&vault_path, &rel_path).unwrap();
    let tags = after_meta.frontmatter.unwrap().tags;
    assert!(tags.iter().any(|i| i == "onion-architecture"));
    assert!(tags.iter().any(|i| i == "tested"));
    assert!(!tags.iter().any(|i| i == "acp"));

    // 7. Probar extract_note_diagrams
    let req_diagrams = json!({
        "jsonrpc": "2.0",
        "id": 8,
        "method": "tools/call",
        "params": {
            "name": "extract_note_diagrams",
            "arguments": {
                "relative_path": "arquitectura.md"
            }
        }
    })
    .to_string();
    let resp_diagrams = client.send_raw(&req_diagrams);
    let val_diag: serde_json::Value = serde_json::from_str(&resp_diagrams).unwrap();
    let diag_obj: serde_json::Value =
        serde_json::from_str(val_diag["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(diag_obj["total_diagrams"], 1);
    assert_eq!(diag_obj["diagrams"][0]["type"], "mermaid");
    assert!(
        diag_obj["diagrams"][0]["code"]
            .as_str()
            .unwrap()
            .contains("graph TD")
    );

    // 8. Probar búsqueda con sub-tag jerárquico ('cachyos' coincide con 'linux/cachyos') y snippet
    let req_tag_hier = json!({
        "jsonrpc": "2.0",
        "id": 9,
        "method": "tools/call",
        "params": {
            "name": "search_notes",
            "arguments": {
                "tags": ["cachyos"]
            }
        }
    })
    .to_string();
    let resp_tag_hier = client.send_raw(&req_tag_hier);
    let val_tag_hier: serde_json::Value = serde_json::from_str(&resp_tag_hier).unwrap();
    let notes_tag_hier: serde_json::Value = serde_json::from_str(
        val_tag_hier["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(notes_tag_hier.as_array().unwrap().len(), 1);
    assert_eq!(notes_tag_hier[0]["title"], "Arquitectura Synapse");
    assert!(
        notes_tag_hier[0]["snippet"]
            .as_str()
            .unwrap()
            .contains("Este es el párrafo inicial de arquitectura")
    );
    assert!(notes_tag_hier[0]["total_lines"].as_u64().unwrap() > 0);

    // 9. Probar patch_note con tolerancia de saltos de línea CRLF/LF y trailing whitespace
    let req_fuzzy_patch = json!({
        "jsonrpc": "2.0",
        "id": 10,
        "method": "tools/call",
        "params": {
            "name": "patch_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "old_text": "Este es el párrafo inicial de arquitectura.   \r\n",
                "new_text": "Este es el párrafo inicial de arquitectura cebolla optimizada.\n",
                "start_line": 8
            }
        }
    })
    .to_string();
    let resp_fuzzy_patch = client.send_raw(&req_fuzzy_patch);
    let val_fuzzy_patch: serde_json::Value = serde_json::from_str(&resp_fuzzy_patch).unwrap();
    assert_ne!(val_fuzzy_patch["result"]["isError"], serde_json::json!(true));
    let after_fuzzy = repo.read_note(&vault_path, &rel_path).unwrap();
    assert!(
        after_fuzzy
            .content
            .contains("Este es el párrafo inicial de arquitectura cebolla optimizada.")
    );

    // 10. Probar read_note con outline_only: true
    let req_outline = json!({
        "jsonrpc": "2.0",
        "id": 11,
        "method": "tools/call",
        "params": {
            "name": "read_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "outline_only": true
            }
        }
    })
    .to_string();
    let resp_outline = client.send_raw(&req_outline);
    let val_outline: serde_json::Value = serde_json::from_str(&resp_outline).unwrap();
    let obj_outline: serde_json::Value = serde_json::from_str(
        val_outline["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert!(obj_outline.get("content").is_none());
    assert!(obj_outline["toc"].as_array().unwrap().len() >= 2);

    // 11. Probar read_note con section shorthand
    let req_section = json!({
        "jsonrpc": "2.0",
        "id": 12,
        "method": "tools/call",
        "params": {
            "name": "read_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "section": "Tareas"
            }
        }
    })
    .to_string();
    let resp_section = client.send_raw(&req_section);
    let val_section: serde_json::Value = serde_json::from_str(&resp_section).unwrap();
    let obj_section: serde_json::Value = serde_json::from_str(
        val_section["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert!(
        obj_section["content"]
            .as_str()
            .unwrap()
            .contains("- [ ] Tarea agregada automáticamente")
    );

    // 12. Probar read_note con include_toc: false e include_index: false
    fs::write(
        vault_path.join("index.md"),
        "<!-- synapse:okf-index -->\n# Indice raiz\n- [[arquitectura]]\n",
    )
    .unwrap();
    let req_with_defaults = json!({
        "jsonrpc": "2.0",
        "id": 13,
        "method": "tools/call",
        "params": {
            "name": "read_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "mode": "chunk",
                "start_line": 1,
                "line_count": 5
            }
        }
    })
    .to_string();
    let resp_defaults: serde_json::Value =
        serde_json::from_str(&client.send_raw(&req_with_defaults)).unwrap();
    let content_items_defaults = resp_defaults["result"]["content"].as_array().unwrap();
    assert_eq!(content_items_defaults.len(), 1); // nota sin OKF index en lectura parcial
    let obj_defaults: serde_json::Value =
        serde_json::from_str(content_items_defaults[0]["text"].as_str().unwrap()).unwrap();
    assert!(obj_defaults.get("toc").is_some());

    let req_compact = json!({
        "jsonrpc": "2.0",
        "id": 14,
        "method": "tools/call",
        "params": {
            "name": "read_note",
            "arguments": {
                "relative_path": "arquitectura.md",
                "mode": "chunk",
                "start_line": 1,
                "line_count": 5,
                "include_toc": false,
                "include_index": false
            }
        }
    })
    .to_string();
    let resp_compact: serde_json::Value =
        serde_json::from_str(&client.send_raw(&req_compact)).unwrap();
    let content_items_compact = resp_compact["result"]["content"].as_array().unwrap();
    assert_eq!(content_items_compact.len(), 1); // sin OKF index
    let obj_compact: serde_json::Value =
        serde_json::from_str(content_items_compact[0]["text"].as_str().unwrap()).unwrap();
    assert!(obj_compact.get("toc").is_none());

    // 13. Verificar que todas las herramientas MCP tienen descripciones <= 1024 caracteres
    // (clientes como OpenAI/Codex descartan herramientas que exceden ese límite)
    let req_list = json!({
        "jsonrpc": "2.0",
        "id": 15,
        "method": "tools/list",
        "params": {}
    })
    .to_string();
    let resp_list: serde_json::Value =
        serde_json::from_str(&client.send_raw(&req_list)).unwrap();
    let tools = resp_list["result"]["tools"].as_array().unwrap();
    assert!(tools.iter().any(|t| t["name"] == "full_text_search"));
    for tool in tools {
        let name = tool["name"].as_str().unwrap();
        let desc = tool["description"].as_str().unwrap();
        assert!(
            desc.chars().count() <= 1024,
            "MCP tool '{name}' description exceeds 1024 chars ({} chars)",
            desc.chars().count()
        );
    }

    client.finish().unwrap();
}

/// Proveedor con una ventana simulada que atiende los pedidos de otras instancias.
struct PeerMcpProvider {
    vault: std::path::PathBuf,
}

struct EchoConversationHubImpl;

impl app_lib::application::service::conversation_hub::ConversationHub for EchoConversationHubImpl {
    fn list(&self, _caller: Option<&str>) -> Result<serde_json::Value, String> {
        Ok(serde_json::json!([]))
    }
    fn send(
        &self,
        _c: Option<&str>,
        _to: &str,
        _m: &str,
        _r: bool,
    ) -> Result<serde_json::Value, String> {
        Ok(serde_json::json!({}))
    }
    fn peer(&self, request: serde_json::Value) -> Result<serde_json::Value, String> {
        Ok(serde_json::json!({"echo": request}))
    }
}

impl app_lib::infrastructure::entrypoint::mcp::server::McpContextProvider for PeerMcpProvider {
    fn get_context(
        &self,
    ) -> (
        Option<std::path::PathBuf>,
        Option<std::sync::Arc<dyn app_lib::domain::search::full_text_index::FullTextIndex>>,
    ) {
        (Some(self.vault.clone()), None)
    }
    fn conversation_hub(
        &self,
    ) -> Option<std::sync::Arc<dyn app_lib::application::service::conversation_hub::ConversationHub>>
    {
        Some(std::sync::Arc::new(EchoConversationHubImpl))
    }
}

#[test]
fn el_canal_entre_instancias_exige_el_token() {
    isolate_config();
    use app_lib::infrastructure::entrypoint::mcp::port_registry::instance_token;
    use app_lib::infrastructure::entrypoint::mcp::server::McpBackgroundRuntime;
    use app_lib::infrastructure::entrypoint::mcp::stdio_http_bridge::post_with;
    use std::time::Duration;

    let temp_dir = tempdir().unwrap();
    let runtime = McpBackgroundRuntime::new(std::sync::Arc::new(PeerMcpProvider {
        vault: temp_dir.path().to_path_buf(),
    }));
    let port = runtime.start().expect("Debe iniciar runtime MCP").port;
    let url = format!("http://127.0.0.1:{port}/peer");
    let body = serde_json::json!({"action": "list"}).to_string();

    // Sin token (o con otro) se rechaza
    let denied = post_with(
        &url,
        &body,
        &[("X-Synapse-Token", "otro")],
        Duration::from_secs(5),
    );
    assert!(denied.unwrap_err().contains("403"));

    // Con el token de la instancia, lo atiende la ventana
    let ok = post_with(
        &url,
        &body,
        &[("X-Synapse-Token", instance_token())],
        Duration::from_secs(5),
    )
    .unwrap();
    let reply: serde_json::Value = serde_json::from_str(&ok).unwrap();
    assert_eq!(reply["result"]["echo"]["action"], "list");
    let _ = runtime.stop();
}

#[test]
fn test_stdio_http_bridge_conecta_con_rmcp_http_server() {
    isolate_config();
    use app_lib::infrastructure::entrypoint::mcp::server::McpBackgroundRuntime;
    use app_lib::infrastructure::entrypoint::mcp::stdio_http_bridge;

    let temp_dir = tempdir().unwrap();
    let vault_path = temp_dir.path().to_path_buf();
    fs::write(vault_path.join("bienvenida.md"), "# Bienvenida\nHola puente.").unwrap();

    let runtime = McpBackgroundRuntime::new(Arc::new(DummyMcpProvider { vault: vault_path }));
    let port = runtime.start().expect("Debe iniciar runtime MCP").port;
    let url = format!("http://127.0.0.1:{port}/mcp");

    let discover = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "server/discover",
        "params": {
            "_meta": {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {}
            }
        }
    });
    let init = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": { "name": "bridge-test", "version": "1.0" }
        }
    });
    let initialized = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
    let list_tools = json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": {}});
    let call_tree = json!({
        "jsonrpc": "2.0",
        "id": 4,
        "method": "tools/call",
        "params": { "name": "list_vault_tree", "arguments": {} }
    });

    let input = format!("{discover}\n{init}\n{initialized}\n{list_tools}\n{call_tree}\n");
    let mut output = Vec::new();
    stdio_http_bridge::run(&url, input.as_bytes(), &mut output)
        .expect("El puente stdio→HTTP debe completar todas las peticiones");

    let out_str = String::from_utf8(output).unwrap();
    let lines: Vec<serde_json::Value> = out_str
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 4, "La notificación no debe emitir línea: {out_str}");
    assert!(
        lines[0]["result"]["supportedVersions"]
            .as_array()
            .is_some_and(|v| v.iter().any(|ver| ver == "2026-07-28"))
    );
    assert_eq!(lines[1]["result"]["serverInfo"]["name"], "synapse-mcp-server");
    assert!(lines[2]["result"]["tools"].as_array().unwrap().iter().any(|t| t["name"] == "read_note"));
    assert!(lines[3]["result"]["content"][0]["text"].as_str().unwrap().contains("bienvenida.md"));

    let _ = runtime.stop();
}

